"""Treatment playbook and cohort handoffs.

Treatments are business-authored and stored as data: offer text, channel and
cost live in models.Strategy (the original playbook table); kind, eligibility
rules, review policy, status and version live in TreatmentMeta. The scoring
cache is refreshed after every change, so the engine, the builder and the
legacy strategy sheet all see the same playbook immediately.

Handoffs simulate what the bank's collections system does every cycle: send a
new set of delinquent accounts. Without them a fixed demo population runs dry
and later waves have nobody left to decide.
"""
from __future__ import annotations

import json
import random
from datetime import datetime, timezone

from sqlalchemy import func
from sqlalchemy.orm import Session

from .. import models
from ..scoring import (
    BUILTIN_TREATMENTS, KINDS, RULE_FIELDS, describe_rules, nudge_score, segment_for, self_cure_score,
    set_treatments,
)
from .models import Campaign, Decision, Handoff, Nudge, TreatmentMeta, User
from .platform import audit
from . import router

UTC = timezone.utc
HUMAN_REVIEW_DEFAULT = {"S3", "S4", "S6"}
CHANNELS = ["SMS", "App push", "SMS + App", "Email", "Outbound call", "Letter", "Specialist team"]


class PlaybookError(Exception):
    """A governance rule refused the change."""


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


# ---------------------------------------------------------------------------
# Cache
# ---------------------------------------------------------------------------
def refresh_cache(db: Session) -> None:
    metas = {m.code: m for m in db.query(TreatmentMeta)}
    cache = {}
    for s in db.query(models.Strategy):
        m = metas.get(s.code)
        if m:
            cache[s.code] = {"kind": m.kind, "rules": json.loads(m.rules or "{}"), "active": m.status == "Active"}
        elif s.code in BUILTIN_TREATMENTS:
            cache[s.code] = dict(BUILTIN_TREATMENTS[s.code])
    set_treatments(cache)


def seed_meta(db: Session) -> None:
    """Describe the six original treatments in the same terms as new ones."""
    for code, spec in BUILTIN_TREATMENTS.items():
        if db.get(TreatmentMeta, code) or not db.get(models.Strategy, code):
            continue
        db.add(TreatmentMeta(code=code, kind=spec["kind"], rules=json.dumps(spec["rules"]),
                             human_review=code in HUMAN_REVIEW_DEFAULT, builtin=True,
                             updated_at=now()))
    db.commit()
    refresh_cache(db)


def human_review_codes(db: Session) -> set[str]:
    return {m.code for m in db.query(TreatmentMeta).filter(TreatmentMeta.human_review.is_(True))}


def active_codes(db: Session) -> set[str]:
    return {m.code for m in db.query(TreatmentMeta).filter(TreatmentMeta.status == "Active")}


# ---------------------------------------------------------------------------
# Usage
# ---------------------------------------------------------------------------
def usage(db: Session, code: str) -> dict:
    strategies = [c for c in db.query(Campaign)
                  if code in json.loads(c.treatment_codes or "[]") or c.escalate_to == code]
    decisions = db.query(func.count(Decision.decision_id)).filter(Decision.treatment_code == code).scalar() or 0
    nudges = db.query(func.count(Nudge.nudge_id)).filter(Nudge.treatment_code == code).scalar() or 0
    return {
        "strategies": [{"campaign_id": c.campaign_id, "name": c.name, "status": c.status} for c in strategies],
        "live_strategies": sum(1 for c in strategies if c.status == "Live"),
        "decisions": decisions, "nudges": nudges,
        "deletable": not strategies and decisions == 0 and nudges == 0,
    }


def _name(db: Session, user_id: str | None) -> str | None:
    if not user_id or user_id == "system":
        return None
    u = db.get(User, user_id)
    return u.name if u else user_id


def _payload(s: models.Strategy, m: TreatmentMeta) -> dict:
    return {"name": s.name, "kind": m.kind, "channel": s.channel, "offer": s.offer, "timing": s.timing,
            "cost": s.cost_per_contact, "human_review": bool(m.human_review), "rules": json.loads(m.rules or "{}")}


def serialize(db: Session, s: models.Strategy, m: TreatmentMeta | None) -> dict:
    rules = json.loads(m.rules) if m else BUILTIN_TREATMENTS.get(s.code, {}).get("rules", {})
    n = s.hist_successes + s.hist_failures
    pending = None
    if m and m.pending_change:
        p = json.loads(m.pending_change)
        current = _payload(s, m)
        p["eligibility_rule"] = describe_rules(p.get("rules") or {})
        p["changed"] = [k for k in ("name", "kind", "channel", "offer", "timing", "cost", "human_review", "rules")
                        if p.get(k) != current[k]]
        pending = p
    return {
        "code": s.code, "name": s.name, "channel": s.channel, "offer": s.offer, "timing": s.timing,
        "eligibility_rule": describe_rules(rules), "rules": rules, "cost": s.cost_per_contact,
        "historical_rate": round(s.hist_successes / n, 4) if n else None, "historical_n": n,
        "kind": m.kind if m else BUILTIN_TREATMENTS.get(s.code, {}).get("kind"),
        "status": m.status if m else "Active", "human_review": bool(m and m.human_review),
        "version": m.version if m else 1, "builtin": bool(m and m.builtin),
        "updated_by": _name(db, m.updated_by) if m else None, "updated_at": m.updated_at if m else None,
        "created_by": _name(db, m.created_by) if m else None,
        "review": m.review if m else None, "pending_change": pending,
        "submitted_by": _name(db, m.submitted_by) if m else None,
        "submitted_by_id": m.submitted_by if m else None, "submitted_at": m.submitted_at if m else None,
        "reviewed_by": _name(db, m.reviewed_by) if m else None, "reviewed_at": m.reviewed_at if m else None,
        "review_note": m.review_note if m else None,
        "approved_by": _name(db, m.approved_by) if m else None,
        "usage": usage(db, s.code),
    }


def list_treatments(db: Session) -> list[dict]:
    metas = {m.code: m for m in db.query(TreatmentMeta)}
    rows = sorted(db.query(models.Strategy), key=lambda s: (len(s.code), s.code))
    return [serialize(db, s, metas.get(s.code)) for s in rows]


# ---------------------------------------------------------------------------
# CRUD
# ---------------------------------------------------------------------------
def _clean_rules(rules: dict) -> dict:
    out = {}
    for k in RULE_FIELDS:
        v = rules.get(k)
        # Not `v in (None, "", False)`: 0 == False, and "no missed payments" is a real rule.
        if v is None or v is False or v == "":
            continue
        out[k] = True if k.startswith("requires_") else float(v) if k in ("min_balance", "min_payment_history", "min_tenure_years") else int(v)
    if "min_payment_history" in out and not 0 <= out["min_payment_history"] <= 1:
        raise PlaybookError("On-time history must be between 0% and 100%.")
    if out.get("min_dpd") is not None and out.get("max_dpd") is not None and out["min_dpd"] > out["max_dpd"]:
        raise PlaybookError("Minimum days past due cannot be above the maximum.")
    return out


def _validate(payload: dict) -> None:
    if len((payload.get("name") or "").strip()) < 3:
        raise PlaybookError("A treatment needs a name of at least 3 characters.")
    if payload.get("kind") not in KINDS:
        raise PlaybookError(f"Kind must be one of: {', '.join(KINDS)}.")
    if not (payload.get("channel") or "").strip():
        raise PlaybookError("Choose a channel.")
    if (payload.get("cost") or 0) < 0:
        raise PlaybookError("Cost per contact cannot be negative.")
    if not (payload.get("offer") or "").strip():
        raise PlaybookError("Describe the offer or message the customer receives.")


def _next_code(db: Session) -> str:
    nums = [int(s.code[1:]) for s in db.query(models.Strategy) if s.code[1:].isdigit()]
    return f"S{max(nums + [0]) + 1}"


def _get(db: Session, code: str) -> tuple[models.Strategy, TreatmentMeta]:
    s = db.get(models.Strategy, code)
    m = db.get(TreatmentMeta, code)
    if not s or not m:
        raise PlaybookError("Treatment not found.")
    return s, m


def _done(db: Session, s: models.Strategy, m: TreatmentMeta, **extra) -> dict:
    db.commit()
    refresh_cache(db)
    return {**serialize(db, s, m), **extra}


def _submit(m: TreatmentMeta, review: str, actor: str) -> None:
    m.review, m.submitted_by, m.submitted_at = review, actor, now()
    m.reviewed_by = m.reviewed_at = m.review_note = None


def create(db: Session, payload: dict, actor: str, submit: bool = True) -> dict:
    """A new treatment starts as a draft, or goes straight to an Executive when
    submitted. Strategies cannot choose it until it is approved."""
    _validate(payload)
    rules = _clean_rules(payload.get("rules") or {})
    code = _next_code(db)
    s = models.Strategy(code=code, name=payload["name"].strip(), channel=payload["channel"].strip(),
                        offer=payload["offer"].strip(), timing=(payload.get("timing") or "Day 1").strip(),
                        eligibility_rule=describe_rules(rules), cost_per_contact=float(payload.get("cost") or 0),
                        hist_successes=0, hist_failures=0)
    m = TreatmentMeta(code=code, kind=payload["kind"], rules=json.dumps(rules), status="Draft",
                      human_review=bool(payload.get("human_review")), created_by=actor, updated_by=actor,
                      updated_at=now())
    if submit:
        m.status = "In review"
        _submit(m, "new", actor)
    db.add(s)
    db.add(m)
    audit(db, actor, "CREATE", "treatment", code,
          f"{'Submitted new' if submit else 'Drafted'} treatment {code} {s.name}" + (" for approval" if submit else ""))
    return _done(db, s, m)


MATERIAL = ("kind", "channel", "rules", "human_review")


def _apply(db: Session, s: models.Strategy, m: TreatmentMeta, payload: dict, actor: str,
           bump: bool = True) -> list[str]:
    rules = _clean_rules(payload.get("rules") or {})
    before = {"kind": m.kind, "channel": s.channel, "rules": json.loads(m.rules), "human_review": m.human_review}
    after = {"kind": payload["kind"], "channel": payload["channel"].strip(), "rules": rules,
             "human_review": bool(payload.get("human_review"))}
    material = [k for k in MATERIAL if before[k] != after[k]]
    s.name, s.channel, s.offer = payload["name"].strip(), after["channel"], payload["offer"].strip()
    s.timing = (payload.get("timing") or s.timing).strip()
    s.cost_per_contact = float(payload.get("cost") or 0)
    s.eligibility_rule = describe_rules(rules)
    m.kind, m.rules, m.human_review = after["kind"], json.dumps(rules), after["human_review"]
    if material and bump:
        m.version += 1
    m.updated_by, m.updated_at = actor, now()
    return material


def update(db: Session, code: str, payload: dict, actor: str, submit: bool = True) -> dict:
    """Edit a draft directly. A change to an approved treatment is proposed, and
    the treatment keeps working unchanged until an Executive approves it."""
    s, m = _get(db, code)
    _validate(payload)
    clean = {**payload, "rules": _clean_rules(payload.get("rules") or {})}
    if m.status in ("Draft", "In review"):
        _apply(db, s, m, clean, actor, bump=False)
        if submit and m.status == "Draft":
            m.status = "In review"
            _submit(m, "new", actor)
        audit(db, actor, "UPDATE", "treatment", code,
              f"Edited {m.status.lower()} treatment {code}" + (" and submitted it for approval" if submit and m.review == "new" else ""))
        return _done(db, s, m)
    if m.status == "Retired":
        raise PlaybookError("Ask for the treatment to be reactivated before changing it.")
    m.pending_change = json.dumps({k: clean[k] for k in ("name", "kind", "channel", "offer", "timing", "cost",
                                                         "human_review", "rules")})
    _submit(m, "change", actor)
    out = serialize(db, s, m)
    if not out["pending_change"]["changed"]:
        db.rollback()
        raise PlaybookError("Nothing has changed.")
    audit(db, actor, "UPDATE", "treatment", code,
          f"Proposed a change to treatment {code} ({', '.join(out['pending_change']['changed'])}) for approval")
    return _done(db, s, m)


def submit(db: Session, code: str, actor: str) -> dict:
    s, m = _get(db, code)
    if m.status != "Draft":
        raise PlaybookError("Only a draft can be submitted.")
    m.status = "In review"
    _submit(m, "new", actor)
    audit(db, actor, "UPDATE", "treatment", code, f"Submitted treatment {code} for approval")
    return _done(db, s, m)


def withdraw(db: Session, code: str, actor: str) -> dict:
    s, m = _get(db, code)
    if not m.review:
        raise PlaybookError("Nothing is waiting for approval.")
    if m.submitted_by and m.submitted_by != actor:
        raise PlaybookError("Only the person who submitted it can withdraw it.")
    what = {"new": "submission", "change": "proposed change", "reactivate": "reactivation request"}[m.review]
    if m.review == "new":
        m.status = "Draft"
    m.review = m.pending_change = None
    audit(db, actor, "UPDATE", "treatment", code, f"Withdrew the {what} for treatment {code}")
    return _done(db, s, m)


def request_reactivation(db: Session, code: str, actor: str) -> dict:
    s, m = _get(db, code)
    if m.status != "Retired":
        raise PlaybookError("Only a retired treatment can be reactivated.")
    if m.review:
        raise PlaybookError("A request is already waiting for approval.")
    _submit(m, "reactivate", actor)
    audit(db, actor, "UPDATE", "treatment", code, f"Asked for treatment {code} to be reactivated")
    return _done(db, s, m)


def retire(db: Session, code: str, actor: str) -> dict:
    """Stopping a treatment takes effect at once: no approval needed to be safer."""
    s, m = _get(db, code)
    if m.status != "Active":
        raise PlaybookError("Only an active treatment can be retired.")
    if db.query(TreatmentMeta).filter(TreatmentMeta.status == "Active").count() <= 1:
        raise PlaybookError("At least one treatment must stay active.")
    dropped = m.review == "change"
    m.status, m.updated_by, m.updated_at = "Retired", actor, now()
    m.review = m.pending_change = None
    audit(db, actor, "UPDATE", "treatment", code,
          f"Retired treatment {code}" + (" and dropped its proposed change" if dropped else ""))
    return _done(db, s, m)


def review(db: Session, code: str, decision: str, note: str, actor: str) -> dict:
    """An Executive approves or declines what is waiting. Nobody approves their own."""
    s, m = _get(db, code)
    if not m.review:
        raise PlaybookError("Nothing is waiting for approval.")
    if actor in (m.submitted_by, m.created_by if m.review == "new" else None):
        raise PlaybookError("You can't approve a treatment you submitted.")
    note = (note or "").strip()
    if decision == "decline" and not note:
        raise PlaybookError("Give a reason for declining.")
    what = {"new": "new treatment", "change": "change to treatment", "reactivate": "reactivation of treatment"}[m.review]
    extra: dict = {}
    if decision == "approve":
        if m.review == "new":
            m.status, m.approved_by = "Active", actor
        elif m.review == "change":
            material = _apply(db, s, m, json.loads(m.pending_change), m.submitted_by or actor)
            extra = {"material_change": bool(material)}
        else:
            m.status, m.approved_by = "Active", actor
    elif decision == "decline":
        if m.review == "new":
            m.status = "Draft"
    else:
        raise PlaybookError("Decision must be approve or decline.")
    m.review = m.pending_change = None
    m.reviewed_by, m.reviewed_at, m.review_note = actor, now(), note or None
    verb = "Approved" if decision == "approve" else "Declined"
    audit(db, actor, "APPROVE" if decision == "approve" else "REJECT", "treatment", code,
          f"{verb} {what} {code}" + (f": {note}" if note else ""))
    return _done(db, s, m, **extra)


def delete(db: Session, code: str, actor: str) -> dict:
    s, m = _get(db, code)
    if m.status not in ("Draft", "In review") or m.approved_by or m.builtin:
        raise PlaybookError(f"{code} has been approved for use. Retire it instead, so its history is kept.")
    u = usage(db, code)
    if not u["deletable"]:
        raise PlaybookError(f"{code} is referenced by strategies or decisions. Retire it instead.")
    db.delete(m)
    db.delete(s)
    audit(db, actor, "DELETE", "treatment", code, f"Deleted draft treatment {code} {s.name}")
    db.commit()
    refresh_cache(db)
    return {"deleted": code}


# ---------------------------------------------------------------------------
# Handoffs
# ---------------------------------------------------------------------------
HANDOFF_SIZES = {"C1": 120, "C2": 160, "C3": 90, "C4": 50}


def ingest_handoff(db: Session, actor: str = "system", trigger: str = "manual",
                   sizes: dict[str, int] | None = None, seed: int | None = None) -> dict:
    """Generate the next cycle's delinquent accounts, cohort by cohort, with the
    same behavioural mix as the original handoff."""
    from ..seed import COHORTS, FIRST, LAST, _draw, bank_risk, draw_product, fill_account  # same generator as the initial data
    from ..cards import assign_account_numbers
    sizes = sizes or HANDOFF_SIZES
    n_prev = db.query(func.count(Handoff.handoff_id)).scalar() or 0
    rng = random.Random(seed if seed is not None else 7_000 + n_prev)
    prng = random.Random((seed if seed is not None else 7_000 + n_prev) + 1)   # products, kept apart
    rrng = random.Random((seed if seed is not None else 7_000 + n_prev) + 2)   # the bank's risk score
    counts: dict[str, int] = {}
    arrived: list = []
    for co in COHORTS:
        n = sizes.get(co["cohort_id"], 0)
        if not n:
            continue
        targets: list[str] = []
        for seg, share in co["mix"].items():
            targets += [seg] * int(round(share * n))
        while len(targets) < n:
            targets.append("Sure Thing")
        rng.shuffle(targets)
        for target in targets[:n]:
            for _ in range(60):
                f = _draw(target, rng)
                rng.choice((2_000, 3_000, 5_000, 8_000, 12_000, 15_000))  # the credit-limit draw before the bank's ranges, kept so every behavioural profile stays as it was
                cand = models.Customer(
                    cohort_id=co["cohort_id"], name=f"{rng.choice(FIRST)} {rng.choice(LAST)}",
                    days_past_due=rng.randint(*co["dpd"]), client_risk_band=co["client_risk_band"],
                    client_risk_score=round(rng.uniform(*co["risk"]), 1), **f)
                if segment_for(cand) == target:
                    break
            cand.product = draw_product(prng)
            fill_account(cand, prng)
            cand.client_risk_score, cand.client_risk_band = bank_risk(cand, rrng)
            cand.nudge_score = nudge_score(cand)
            cand.self_cure_score = self_cure_score(cand)
            cand.segment = segment_for(cand)
            arrived.append(cand)
            counts[co["cohort_id"]] = counts.get(co["cohort_id"], 0) + 1
    assign_account_numbers(db, arrived)
    db.add_all(arrived)
    total = sum(counts.values())
    db.flush()
    at = datetime.now(timezone.utc)
    for cand in arrived:   # every account goes through the Propensity Router as it arrives
        router.record(db, cand, origin="handoff", at=at, simulate=True)
    db.add(Handoff(at=now(), by=actor, counts=json.dumps(counts), total=total, trigger=trigger))
    audit(db, actor, "CREATE", "handoff", str(n_prev + 1),
          f"Received cohort handoff #{n_prev + 1}: {total} new accounts ({trigger})", counts)
    db.commit()
    return {"handoff": n_prev + 1, "total": total, "counts": counts, "trigger": trigger}


def handoffs(db: Session) -> list[dict]:
    return [{"handoff_id": h.handoff_id, "at": h.at, "by": _name(db, h.by) or "Collections system", "total": h.total,
             "counts": json.loads(h.counts), "trigger": h.trigger}
            for h in db.query(Handoff).order_by(Handoff.handoff_id.desc())]

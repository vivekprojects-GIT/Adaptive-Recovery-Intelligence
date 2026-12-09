"""Console seed: people, permissions, strategies and five weeks of history.

History is produced by running the real engine week by week with the clock
set back, so every dashboard reads genuine decisions. Two things are injected
around the engine, because they come from outside CARE:

  * BAU contacts - the bank's existing dialler and letters keep running
    alongside CARE. Compliance has to count them.
  * Three manual messages typed by a strategist - the realistic source of
    content breaches, since CARE's own templates are pre-approved.
"""
from __future__ import annotations

import json
import random
from datetime import datetime, timedelta, timezone

import numpy as np
from sqlalchemy import text
from sqlalchemy.orm import Session

from .. import cards, models
from ..seed import COHORTS
from . import agencies, compliance, engine, governance, insights, playbook, recovery, router
from .models import (
    AlertRule, Campaign, ContactRecord, Decision, EngagementEvent, ExternalCustomer, FeatureSnapshot, Handoff, Insight,
    Nudge, Outcome,
    PlatformConfig, RecoveryAccount, RolePermission, User, Agency,
)
from .platform import CONFIG_DEFAULTS, audit, customer_ref
from .rbac import DATA_PERMISSIONS, DEFAULT_GRANTS, PERMISSION_KEYS

UTC = timezone.utc

USERS = [
    ("u-maya", "Morgan Ellsworth", "morgan.ellsworth@firm.co", "strategist", "Active", 0.03),
    ("u-james", "Jordan Whitcomb", "j.whitcomb@firm.co", "leader", "Active", 0.25),
    ("u-ravi", "Ryan Holcomb", "ryan.h@firm.co", "strategist", "Active", 0.6),
    ("u-aisha", "Ashley Donnelly", "a.donnelly@firm.co", "strategist", "Inactive", 9),
    ("u-tom", "Trevor Bramwell", "t.bramwell@firm.co", "strategist", "Pending", None),
    ("u-priya", "Patricia Vaughn", "p.vaughn@firm.co", "admin", "Active", 0.01),
]

# Staff renamed to American names (Oct 2026): user id -> (old name, new name, new email).
STAFF_RENAMED = {
    "u-maya": ("Maya Patel", "Morgan Ellsworth", "morgan.ellsworth@firm.co"),
    "u-james": ("James Thornton", "Jordan Whitcomb", "j.whitcomb@firm.co"),
    "u-ravi": ("Ravi Kumar", "Ryan Holcomb", "ryan.h@firm.co"),
    "u-aisha": ("Aisha Osei", "Ashley Donnelly", "a.donnelly@firm.co"),
    "u-tom": ("Tom Eriksson", "Trevor Bramwell", "t.bramwell@firm.co"),
    "u-priya": ("Priya Nair", "Patricia Vaughn", "p.vaughn@firm.co"),
}

# name, owner, status, launch weeks ago, waves, fields
CAMPAIGNS = [
    ("STR-021", "Payment Plan Offer", "u-maya", "Live", 5, 5, dict(
        description="Instalment offers for medium-risk 30 DPD customers who can be helped. "
                    "Plans need a person to approve each offer.",
        target_cohorts=["C2"], treatment_codes=["S3", "S1", "S2"],
        tone="Supportive", cadence_days=3, max_touches=3, escalate_to=None,
        wave_size=18, recovery_target=0.35)),
    ("STR-014", "Early Engagement Cascade", "u-maya", "Live", 5, 5, dict(
        description="Tiered digital reminders before any escalation. Works across early buckets.",
        target_cohorts=["C1", "C2"], treatment_codes=["S1", "S2", "S4"],
        tone="Supportive", cadence_days=3, max_touches=3, escalate_to=None, wave_size=18,
        recovery_target=0.32)),
    ("STR-009", "Low Balance Quick Win", "u-ravi", "Live", 5, 5, dict(
        description="Fast one-touch SMS for balances under $2.5k. High close rate, minimal cost.",
        target_cohorts=["C1"], max_balance=2500,
        treatment_codes=["S1", "S2"], tone="Neutral", cadence_days=2, max_touches=2, escalate_to=None,
        wave_size=24, recovery_target=0.25)),
    ("STR-018", "High-Risk Escalation Path", "u-maya", "Live", 4, 4, dict(
        description="Structured outreach for 60 DPD: plan offer, agent call, or hardship review.",
        target_cohorts=["C3"],
        treatment_codes=["S3", "S5", "S6"], tone="Neutral", cadence_days=4, max_touches=2,
        escalate_to=None, wave_size=18, recovery_target=0.3)),
    ("STR-031", "Multi-Channel Blitz", "u-ravi", "Live", 3, 3, dict(
        description="Daily touches across SMS, app and calls with early escalation.",
        target_cohorts=["C2", "C3"], treatment_codes=["S1", "S5", "S2"],
        tone="Direct", cadence_days=1, max_touches=4, escalate_after_days=5, escalate_to="S5",
        wave_size=20, recovery_target=0.33)),
    ("STR-022", "Settlement Fast-Track", "u-aisha", "Paused", 5, 2, dict(
        description="Deferral or call for very high-risk accounts. Paused pending review.",
        target_cohorts=["C4"],
        treatment_codes=["S4", "S5", "S6"], tone="Neutral", cadence_days=4, max_touches=2,
        escalate_to=None, wave_size=12, recovery_target=0.25)),
    ("STR-027", "First-Time Delinquent Nurture", "u-ravi", "In review", None, 0, dict(
        description="Empathetic multi-touch sequence for first-time missed payments. Avoids escalation.",
        target_cohorts=["C1"], treatment_codes=["S2", "S1"],
        tone="Supportive", cadence_days=4, max_touches=2, escalate_to=None, wave_size=20,
        recovery_target=0.3, steps_completed=6)),
    ("STR-025", "Low-Risk Nurture Flow", "u-maya", "Draft", None, 0, dict(
        description="Gentle app-first nudges for low-risk early arrears.",
        target_cohorts=["C1"], treatment_codes=["S2"],
        tone="Supportive", cadence_days=5, max_touches=2, escalate_to=None, wave_size=20,
        recovery_target=0.28, steps_completed=2)),
]

ALERTS = [
    ("Strategy recovery rate below target", "campaign_rate_vs_target", "lt", -0.05, "campaign",
     "Critical", "Strategy owner, Jordan Whitcomb"),
    ("No lift over control", "campaign_uplift", "lt", 0.0, "campaign", "High", "Strategy owner"),
    ("Escalation rate above ceiling", "escalation_rate", "gt", 0.08, "portfolio", "High", "Jordan Whitcomb"),
    ("Open critical compliance violations", "critical_violations", "gt", 0, "portfolio", "Critical",
     "Compliance, Jordan Whitcomb"),
    ("Review queue backlog", "pending_review", "gt", 10, "portfolio", "Medium", "Strategy analysts"),
    ("API p95 latency", "latency_p95_ms", "gt", 800, "portfolio", "Medium", "Patricia Vaughn"),
]


def _iso(dt: datetime) -> str:
    return dt.isoformat(timespec="seconds")


def _spread_risk(db: Session) -> None:
    """Databases built before the bank's risk score was modelled gave every
    account in a cohort the cohort's band. Rate the generated accounts from their
    own record instead (app/seed.py bank_risk), once: a cohort with more than one
    band is left alone. Accounts Nova sent keep the band Nova gave."""
    from ..seed import bank_risk
    nova = {cid for (cid,) in db.query(ExternalCustomer.customer_id)}
    rng = random.Random(3_042)
    for co in db.query(models.Cohort):
        rows = (db.query(models.Customer).filter(models.Customer.cohort_id == co.cohort_id,
                                                 models.Customer.is_persona.is_(False))
                .order_by(models.Customer.customer_id).all())
        rows = [c for c in rows if c.customer_id not in nova]
        if len({c.client_risk_band for c in rows}) != 1:
            continue
        for c in rows:
            c.client_risk_score, c.client_risk_band = bank_risk(c, rng)


def ensure_console(db: Session) -> None:
    """Bring an existing database up to the current schema and reference data,
    and load the treatment playbook into the scoring cache. Safe on every start;
    without it, treatments added in the console would be unknown after a restart."""
    # Additive only: new nullable columns. New tables (feature_snapshots,
    # eligibility_evals) are created by create_all at startup.
    added_columns = [("strategies", "parent_id", "VARCHAR(12)"),
                     ("customers", "route", "VARCHAR(12)"),
                     ("customers", "product", "VARCHAR(20) DEFAULT 'Consumer Credit Card'"),
                     ("customers", "route_validation", "BOOLEAN DEFAULT 0"),
                     ("decisions", "validation", "BOOLEAN DEFAULT 0"),
                     ("decisions", "origin", "VARCHAR(12) DEFAULT 'wave'"),
                     ("decisions", "blocked_arms", "TEXT DEFAULT '[]'"),
                     ("decisions", "contract_version", "VARCHAR(10)"),
                     ("decisions", "request_id", "VARCHAR(64)"),
                     ("decisions", "context_as_of", "VARCHAR(32)"),
                     ("decisions", "feature_snapshot_id", "INTEGER"),
                     ("outcomes", "reward_policy", "VARCHAR(40)"),
                     ("payment_records", "nova_cure_flag", "BOOLEAN"),
                     ("customers", "account_number", "VARCHAR(64)"),
                     ("customers", "delinquent_amount", "FLOAT"),
                     ("recovery_accounts", "account_number", "VARCHAR(64)"),
                     ("strategies", "target_query", "TEXT"),
                     ("strategies", "min_delinquencies", "INTEGER"),
                     ("strategies", "max_delinquencies", "INTEGER"),
                     ("treatment_meta", "review", "VARCHAR(12)"),
                     ("treatment_meta", "pending_change", "TEXT"),
                     ("treatment_meta", "submitted_by", "VARCHAR(20)"),
                     ("treatment_meta", "submitted_at", "VARCHAR(32)"),
                     ("treatment_meta", "reviewed_by", "VARCHAR(20)"),
                     ("treatment_meta", "reviewed_at", "VARCHAR(32)"),
                     ("treatment_meta", "review_note", "TEXT"),
                     ("treatment_meta", "approved_by", "VARCHAR(20)")]
    try:
        for table, column, ddl in added_columns:
            cols = {r[1] for r in db.execute(text(f"PRAGMA table_info({table})"))}
            if cols and column not in cols:
                db.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}"))
        db.commit()
    except Exception:  # not SQLite: migrations are handled by the deployment
        db.rollback()
    _backfill_snapshots(db)
    router.route_unrouted(db)   # customers loaded before the Propensity Router existed
    for rp in db.query(RolePermission).filter(RolePermission.role == "admin",
                                              RolePermission.permission.in_(DATA_PERMISSIONS),
                                              RolePermission.granted.is_(True)):
        rp.granted = False   # admin manages people and access, never customer data
    # Card businesses renamed to the bank's four (Kumar, Oct 2026).
    for old, new in (("Retail card", "Consumer Credit Card"), ("Corporate card", "Small Business Card"),
                     ("Personal loan", "Consumer Credit Card"), ("Auto loan", "Consumer Credit Card"),
                     ("Small-business loan", "Small Business Card")):
        db.query(models.Customer).filter(models.Customer.product == old).update(
            {models.Customer.product: new}, synchronize_session=False)
    # S2 renamed from "In-app nudge" (Dec 2026). Past decisions keep the name they were made under.
    db.query(models.Strategy).filter(models.Strategy.code == "S2", models.Strategy.name == "In-app nudge").update(
        {models.Strategy.name: "In-app notification"}, synchronize_session=False)
    _bank_workbook(db)
    for uid, (old, new, email) in STAFF_RENAMED.items():
        u = db.get(User, uid)
        if u is not None and u.name == old:
            u.name, u.email = new, email
    # Three roles only (Rajesh, Oct 2026): the read-only Viewer role is gone.
    for u in db.query(User).filter(User.role == "viewer"):
        u.role = "strategist"
    db.query(RolePermission).filter(RolePermission.role == "viewer").delete(synchronize_session=False)
    _spread_risk(db)
    # The cohorts are shown by plain names, not C1 to C4 (Rajesh, Oct 2026).
    for co in COHORTS:
        row = db.get(models.Cohort, co["cohort_id"])
        if row is not None and row.name != co["name"]:
            row.name = co["name"]
    have = {(r.role, r.permission) for r in db.query(RolePermission)}
    for role, grants in DEFAULT_GRANTS.items():
        for p in PERMISSION_KEYS:
            if (role, p) not in have:
                db.add(RolePermission(role=role, permission=p, granted=p in grants))
    rows = {r.key: r for r in db.query(PlatformConfig)}
    for key, default, label, group, kind, help_ in CONFIG_DEFAULTS:
        if key not in rows:
            db.add(PlatformConfig(key=key, value=default, label=label, group=group, kind=kind, help=help_))
        elif rows[key].help != help_ or rows[key].label != label:
            # Labels and help text follow the code; values stay as configured.
            rows[key].help, rows[key].label = help_, label
    # The arrangement rule must stay off until the business confirms it. A
    # database that picked up the earlier default (on) and was never changed
    # by a person is set back to off.
    r = rows.get("arrangement_blocks_new_offers")
    if r is not None and r.value == "true" and r.updated_by is None:
        r.value = "false"
    # No channel gateway is connected, so shadow mode cannot be off.
    if "shadow_mode" in rows and rows["shadow_mode"].value != "true":
        rows["shadow_mode"].value = "true"
    db.commit()
    playbook.seed_meta(db)
    agencies.seed_panel(db, datetime.now(UTC))
    recovery.seed(db, datetime.now(UTC))
    db.commit()
    governance.encrypt_existing(db)   # rows stored before encryption at rest was switched on


def _bank_workbook(db: Session) -> None:
    """Bring a database loaded before the bank's workbook in line with it: the
    workbook's spelling of Co-Brand Card, account IDs and delinquent amounts on
    every collections account, and the bank's recovery statuses."""
    for table in (models.Customer, RecoveryAccount):
        db.query(table).filter(table.product == "Co-brand Card").update(
            {table.product: "Co-Brand Card"}, synchronize_session=False)
    for a in db.query(Agency).filter(Agency.products.like('%Co-brand Card%')):
        a.products = a.products.replace("Co-brand Card", "Co-Brand Card")
    missing = db.query(models.Customer).filter(models.Customer.account_number.is_(None)).order_by(
        models.Customer.customer_id).all()
    cards.assign_account_numbers(db, missing)
    for c in db.query(models.Customer).filter(models.Customer.delinquent_amount.is_(None)):
        c.delinquent_amount = cards.delinquent_amount(c.product, c.balance, c.days_past_due,
                                                      0.85 + 0.3 * (c.customer_id * 7_919 % 100) / 100)
    recovery.adopt_workbook(db)
    db.commit()


def _backfill_snapshots(db: Session) -> None:
    """Decisions made before FeatureSnapshot existed get one, marked legacy:
    their frozen JSON is all there is - the raw request, as-of time and
    per-rule results were not kept then, and are not invented now. Outcomes
    from before reward_policy existed were all scored by the binary policy."""
    missing = db.query(Decision).filter(Decision.feature_snapshot_id.is_(None)).all()
    for d in missing:
        snap = json.loads(d.snapshot or "{}")
        fs = FeatureSnapshot(
            decision_id=d.decision_id, account_ref=snap.get("account_id"), party_ref=None, contract_version="legacy",
            request_id=None, as_of_ts=None, received_at=d.decided_at, feature_set_version="legacy-backfill",
            raw_payload="{}", features=d.snapshot or "{}", guard_context="{}", assumed="[]", ignored_fields="[]",
            aliases_used="[]", lineage_only="[]", staleness="{}",
            source_lineage=json.dumps({"source": snap.get("source", "Console wave"),
                                       "note": "Backfilled from decisions.snapshot. The raw request, as-of time and "
                                               "per-rule results were not recorded before RecoveryContext v1."}))
        db.add(fs)
        db.flush()
        d.feature_snapshot_id = fs.snapshot_id
    db.query(Outcome).filter(Outcome.reward_policy.is_(None), Outcome.reward.isnot(None)).update(
        {Outcome.reward_policy: "binary-paid-in-window/1"}, synchronize_session=False)
    db.commit()


def seed_console(db: Session, force: bool = False) -> dict:
    if db.query(User).count() and not force:
        ensure_console(db)
        return {"status": "already seeded"}
    now = datetime.now(UTC).replace(minute=0, second=0, microsecond=0)
    rng = random.Random(2026)

    for uid, name, email, role, status, days_ago in USERS:
        db.add(User(user_id=uid, name=name, email=email, role=role, status=status,
                    last_login=_iso(now - timedelta(days=days_ago)) if days_ago is not None else None,
                    created_at=_iso(now - timedelta(days=120))))
    for role, grants in DEFAULT_GRANTS.items():
        for p in PERMISSION_KEYS:
            db.add(RolePermission(role=role, permission=p, granted=p in grants))
    for key, default, label, group, kind, help_ in CONFIG_DEFAULTS:
        db.add(PlatformConfig(key=key, value=default, label=label, group=group, kind=kind, help=help_,
                              updated_by="u-priya", updated_at=_iso(now - timedelta(days=40))))
    for name, metric, comp, thr, scope, sev, notify in ALERTS:
        db.add(AlertRule(name=name, metric=metric, comparator=comp, threshold=thr, scope=scope,
                         severity=sev, notify=notify, enabled=True, created_by="u-priya",
                         updated_at=_iso(now - timedelta(days=30))))
    # The accounts already loaded arrived as the first handoff.
    arrived = {co["cohort_id"]: db.query(models.Customer).filter(models.Customer.cohort_id == co["cohort_id"]).count()
               for co in COHORTS}
    db.add(Handoff(at=_iso(now - timedelta(weeks=6)), by="system", trigger="initial",
                   counts=json.dumps(arrived), total=sum(arrived.values())))
    db.commit()
    # Every account goes through the Propensity Router as it arrives.
    router.route_unrouted(db, at=now - timedelta(weeks=6))
    # Review policy and eligibility rules come from the playbook, so it must be
    # described before the first wave runs.
    playbook.seed_meta(db)

    # ---- strategies ---------------------------------------------------------
    camps: dict[str, Campaign] = {}
    for i, (cid, name, owner, status, weeks, waves, f) in enumerate(CAMPAIGNS):
        f = dict(f)   # popped below: keep the module's definitions intact for the next reseed
        created = now - timedelta(weeks=(weeks or 1) + 1, days=rng.randint(0, 3))
        c = Campaign(campaign_id=cid, name=name, owner_id=owner, created_by=owner, status="Draft",
                     source="manual", seed=101 + i, created_at=_iso(created), updated_at=_iso(created),
                     description=f.pop("description"),
                     target_cohorts=json.dumps(f.pop("target_cohorts")),
                     treatment_codes=json.dumps(f.pop("treatment_codes")),
                     risk_bands="[]", steps_completed=f.pop("steps_completed", 6), **f)
        db.add(c)
        camps[cid] = c
        if cid == "STR-025":   # drafted from one of CARE's suggestions
            c.source = "suggested"
            audit(db, owner, "CREATE", "strategy", cid, f"Drafted {cid} {name} from an CARE suggestion", at=_iso(created))
        audit(db, owner, "CREATE", "strategy", cid, f"Created strategy {cid} {name}", at=_iso(created))
        if status in ("Live", "Paused", "In review"):
            c.submitted_at = _iso(created + timedelta(days=1))
            audit(db, owner, "UPDATE", "strategy", cid, f"Submitted {cid} for approval", at=c.submitted_at)
        if status in ("Live", "Paused"):
            c.approved_by, c.approved_at = "u-james", _iso(created + timedelta(days=2))
            c.launched_at = _iso(now - timedelta(weeks=weeks))
            audit(db, "u-james", "APPROVE", "strategy", cid, f"Approved {cid} (v1)", at=c.approved_at)
            audit(db, owner, "UPDATE", "strategy", cid, f"Launched {cid}", at=c.launched_at)
            c.status = "Live"
        else:
            c.status = status
    db.commit()

    # ---- five weeks of history, week by week across strategies ---------------
    for wk in range(5, 0, -1):
        for cid, _, owner, status, weeks, waves, _f in CAMPAIGNS:
            c = camps[cid]
            if not weeks or wk > weeks:
                continue
            if status == "Paused" and c.waves_run >= waves:
                continue
            at = now - timedelta(weeks=wk, days=-1, hours=rng.randint(0, 8))
            engine.run_wave(db, c, at=at, actor="system", realise=True)
            audit(db, "system", "UPDATE", "strategy", cid, f"Wave {c.waves_run} decided for {cid}",
                  at=_iso(at))
    camps["STR-022"].status = "Paused"
    audit(db, "u-aisha", "UPDATE", "strategy", "STR-022", "Paused strategy STR-022",
          at=_iso(now - timedelta(weeks=3)))
    db.commit()

    _bau_contacts(db, rng, now)
    _manual_nudges(db, camps, now)
    db.commit()

    # This cycle's handoff, so the live strategies have new customers to decide in the wave below.
    playbook.ingest_handoff(db, actor="system", trigger="auto", seed=8_101)
    # Small business card accounts arrive late and wait for a person: their balances are over the review threshold.
    _corporate_accounts(db, now - timedelta(days=1))
    db.commit()

    # A live wave in review: forbearance decisions waiting for a person.
    for cid in ("STR-021", "STR-018"):
        engine.run_wave(db, camps[cid], at=now - timedelta(hours=20), realise=False)
    db.commit()

    # Late-stage accounts placed with the agency panel, and CARE's latest proposals waiting for approval.
    agencies.seed_history(db, now)
    db.commit()
    # Charged-off accounts for the Recovery side (placeholders until the bank's workbook is loaded).
    recovery.seed(db, now)
    db.commit()

    found = compliance.scan(db, until=now)
    _insights(db, now)
    _audit_extras(db, now)
    db.commit()
    return {"status": "seeded", "decisions": db.query(Decision).count(),
            "nudges": db.query(Nudge).count(), "violations": found}


# Fictional small-business card holders with balances over the review threshold.
CORPORATE_ACCOUNTS = [
    # name, balance, credit limit, cohort, days past due, client risk score
    ("Kestrel Freight Co.", 30000.0, 50000.0, "C2", 31, 52.0),
    ("Alder & Finch Architects", 24500.0, 40000.0, "C2", 33, 48.0),
    ("Bluewater Marine Services", 38200.0, 45000.0, "C3", 61, 71.0),
    ("Copperline Engineering Ltd", 46800.0, 60000.0, "C2", 30, 55.0),
    ("Northgate Catering Group", 41300.0, 55000.0, "C3", 62, 74.0),
]


def _corporate_accounts(db: Session, at: datetime) -> None:
    """Add the small business card accounts, route them, and decide the ones the
    router sends to a live strategy. Their balances are over the review
    threshold, so every treated decision waits for a person."""
    from . import nova   # nova imports this module's neighbours; import late
    db.add(Handoff(at=_iso(at), by="system", trigger="manual",
                   counts=json.dumps({"C2": 3, "C3": 2}), total=len(CORPORATE_ACCOUNTS)))
    for name, balance, limit, cohort, dpd, risk in CORPORATE_ACCOUNTS:
        band = {"C2": "Medium", "C3": "High"}[cohort]
        c = models.Customer(cohort_id=cohort, name=name, product="Small Business Card", balance=balance,
                            credit_limit=limit, utilization=round(balance / limit, 3), tenure_years=9,
                            sms_responsive=True, app_user=True, hardship_flag=True, missed_payments=1,
                            payment_history=0.93, days_past_due=dpd, client_risk_band=band,
                            client_risk_score=risk,
                            delinquent_amount=cards.delinquent_amount("Small Business Card", balance, dpd),
                            persona_note="Small business card. Short-term cash-flow squeeze.")
        cards.assign_account_numbers(db, [c])
        db.add(c)
        db.flush()
        router.record(db, c, origin="handoff", at=at, simulate=True)
        if c.route != "strategy":
            continue
        camp, _ = nova.route(db, c)
        if camp is not None:
            engine.decide_now(db, camp, c, origin="wave", at=at)


def _bau_contacts(db: Session, rng: random.Random, now: datetime) -> None:
    """The bank's existing dialler and letters, running alongside CARE."""
    decisions = db.query(Decision).all()
    optouts = {e.customer_id: datetime.fromisoformat(e.at)
               for e in db.query(EngagementEvent).filter(EngagementEvent.event == "OptOut")}
    for d in decisions:
        start = datetime.fromisoformat(d.decided_at)
        heavy = d.campaign_id == "STR-031"
        n = rng.choices([0, 1, 2, 3], weights=[55, 25, 12, 8])[0] + (rng.randint(3, 6) if heavy else 0)
        for _ in range(n):
            at = start + timedelta(days=rng.randint(0, 6), hours=rng.randint(0, 10))
            hour = 21 if rng.random() < 0.012 else rng.randint(9, 19)
            at = at.replace(hour=hour)
            if at > now:
                continue
            channel = "Outbound call" if heavy else rng.choice(["Outbound call", "Outbound call", "Letter"])
            db.add(ContactRecord(customer_id=d.customer_id, channel=channel, source="BAU", at=_iso(at),
                                 local_hour=hour))
    for cid, at in optouts.items():
        if rng.random() < 0.55:
            lag = at + timedelta(days=rng.randint(1, 3), hours=rng.randint(1, 6))
            if lag < now:
                db.add(ContactRecord(customer_id=cid, channel="SMS", source="BAU", at=_iso(lag),
                                     local_hour=min(max(lag.hour, 9), 19)))


def _manual_nudges(db: Session, camps: dict, now: datetime) -> None:
    """Strategist-typed messages: the realistic source of content breaches."""
    texts = [
        ("STR-031", "This is a final warning about your overdue balance. Pay today."),
        ("STR-031", "Your account is overdue. Please call us back today."),
        ("STR-021", "Hi, your plan offer is ready. Ref 4532015112830366. Reply STOP to opt out."),
    ]
    seq = engine.Seq(db)
    used: set[int] = set()
    for i, (cid, message) in enumerate(texts):
        at = now - timedelta(days=2 + i * 3)
        # A strategist would message someone the guard allows; pick such a customer.
        d = next((x for x in db.query(Decision).filter(Decision.campaign_id == cid, Decision.group == "Treatment")
                  .order_by(Decision.decided_at.desc())
                  if x.customer_id not in used and engine.guard(db, x.customer_id, "SMS", at)[0]), None)
        if not d:
            continue
        used.add(d.customer_id)
        c = db.get(models.Customer, d.customer_id)
        rng = np.random.default_rng(900 + i)
        engine.execute(db, camps[cid], d, c, at, rng, seq, touch=9, manual_text=message, code="S1")
        audit(db, "u-ravi" if cid == "STR-031" else "u-maya", "CREATE", "nudge", d.decision_id,
              f"Sent manual nudge to {customer_ref(db, d.customer_id)}", at=_iso(at))


def _insights(db: Session, now: datetime) -> None:
    n = 1
    for area in insights.problem_areas(db)[:4]:
        for idea in insights.ideas_for(db, area)[:1]:
            camp = db.get(Campaign, area["campaign_id"]) if area.get("campaign_id") else None
            to = camp.owner_id if camp else "u-maya"
            db.add(Insight(insight_id=f"IN-{n:03d}", campaign_id=area.get("campaign_id"),
                           from_user="u-james", to_user=to, title=idea["title"], body=idea["body"],
                           evidence=idea["evidence"], priority=idea["priority"],
                           status="New" if n % 2 else "In review",
                           proposed_change=json.dumps(idea["change"]),
                           created_at=_iso(now - timedelta(hours=2 + n * 7))))
            audit(db, "u-james", "CREATE", "insight", f"IN-{n:03d}",
                  f"Sent '{idea['title']}' to {to}", at=_iso(now - timedelta(hours=2 + n * 7)))
            n += 1


def _audit_extras(db: Session, now: datetime) -> None:
    audit(db, "u-priya", "UPDATE", "user", "u-tom", "Updated role: Trevor Bramwell -> Strategy Analyst",
          at=_iso(now - timedelta(hours=26)))
    audit(db, "u-james", "EXPORT", "report", "portfolio", "Exported portfolio report",
          at=_iso(now - timedelta(hours=9)))
    audit(db, "u-priya", "UPDATE", "config", "contact_cap_7d", "Set contact cap to 7 per 7 days",
          at=_iso(now - timedelta(days=40)))

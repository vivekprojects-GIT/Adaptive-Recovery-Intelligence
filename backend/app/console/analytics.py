"""Read models for every dashboard. All figures are computed from the decision
log - decisions, nudges, engagement, outcomes - never stored separately.

One rule runs through all of it: a strategy's result is reported against its
own randomised control group. A raw recovery rate includes customers who would
have paid anyway; the uplift over control is what the strategy caused.
"""
from __future__ import annotations

import json
import math
from collections import defaultdict
from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session

from .. import models
from .engine import arrears, current_standing, jl, learning_step
from .models import (
    Campaign, ContactRecord, Decision, EngagementEvent, Nudge, Outcome, Routing, User,
)
from .platform import cfg_float
from . import router

UTC = timezone.utc


def _dt(ts: str) -> datetime:
    return datetime.fromisoformat(ts)


def _wilson(k: int, n: int, z: float = 1.96) -> tuple[float, float]:
    if n == 0:
        return 0.0, 0.0
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return max(0.0, c - h), min(1.0, c + h)


def _mde(p: float, n: int) -> float | None:
    if n <= 0:
        return None
    return (1.96 + 0.84) * math.sqrt(2 * p * (1 - p) / n)


def treatment_costs(db: Session) -> dict[str, float]:
    return {s.code: s.cost_per_contact for s in db.query(models.Strategy)}


# ---------------------------------------------------------------------------
# Rows
# ---------------------------------------------------------------------------
def _rows(db: Session, campaign_ids: list[str] | None = None, since: str | None = None,
          until: str | None = None):
    q = (db.query(Decision, Outcome)
         .outerjoin(Outcome, Outcome.decision_id == Decision.decision_id))
    if campaign_ids is not None:
        q = q.filter(Decision.campaign_id.in_(campaign_ids))
    if since:
        q = q.filter(Decision.decided_at >= since)
    if until:
        q = q.filter(Decision.decided_at < until)
    return q.all()


def stats_from_rows(db: Session, rows, nudges: list[Nudge] | None = None) -> dict:
    costs = treatment_costs(db)
    # The Propensity Router's validation share is outside the groups a strategy is
    # for: it scores the router, so it is kept out of the strategy's own result.
    # A second try is decided only for customers the first try missed, so it has
    # no matching control group: the comparison is first tries against control.
    # Its payments still count in what was recovered.
    treated = [(d, o) for d, o in rows if d.group == "Treatment" and not d.validation and d.origin != "next_try"
               and o is not None and o.reward is not None]
    control = [(d, o) for d, o in rows if d.group == "Control" and not d.validation and o is not None]
    t_paid = sum(1 for _, o in treated if o.paid)
    c_paid = sum(1 for _, o in control if o.paid)
    t_rate = t_paid / len(treated) if treated else None
    c_rate = c_paid / len(control) if control else None
    uplift = (t_rate - c_rate) if t_rate is not None and c_rate is not None else None
    ci = None
    if uplift is not None:
        # Agresti-Caffo: add one success and one failure to each group before
        # computing the interval. The plain normal interval collapses when a
        # small control group happens to have 0% or 100% paying, and would
        # call a 10-person comparison "significant".
        n1, n2 = len(treated) + 2, len(control) + 2
        p1, p2 = (t_paid + 1) / n1, (c_paid + 1) / n2
        se = math.sqrt(p1 * (1 - p1) / n1 + p2 * (1 - p2) / n2)
        ci = ((p1 - p2) - 1.96 * se, (p1 - p2) + 1.96 * se)
    mde = _mde(c_rate if c_rate else 0.3, min(len(treated), len(control))) if control else None
    delivered = [n for n in (nudges or []) if n.status in ("Delivered", "Opened", "Clicked")]
    cost = sum(costs.get(n.treatment_code, 0) for n in delivered)
    # Cost per recovery compares like with like: what the first contacts cost, over
    # the first contacts that paid (performance.comparison computes it the same way).
    first_ids = {d.decision_id for d, _ in treated}
    first_cost = sum(costs.get(n.treatment_code, 0) for n in delivered if n.decision_id in first_ids)
    all_paid = [o for _, o in rows if o is not None and o.paid]
    escalated = sum(1 for _, o in treated if o.escalated)
    days = [o.days_to_pay for o in all_paid if o.days_to_pay]
    return {
        "decisions": len(rows),
        "treated": len(treated), "treated_paid": t_paid,
        "control": len(control), "control_paid": c_paid,
        "recovery_rate": round(t_rate, 4) if t_rate is not None else None,
        "control_rate": round(c_rate, 4) if c_rate is not None else None,
        "uplift": round(uplift, 4) if uplift is not None else None,
        "uplift_ci": [round(ci[0], 4), round(ci[1], 4)] if ci else None,
        "significant": bool(ci and (ci[0] > 0 or ci[1] < 0)),
        "mde": round(mde, 4) if mde else None,
        "underpowered": bool(mde and uplift is not None and abs(uplift) < mde),
        "recovered": round(sum(o.amount for o in all_paid), 2),
        # The parts of `recovered`: first contacts and control (the groups compared),
        # and the rest (second tries and the router's validation share).
        "recovered_treated": round(sum(o.amount for _, o in treated if o.paid), 2),
        "recovered_control": round(sum(o.amount for _, o in control if o.paid), 2),
        "contact_cost": round(cost, 2),
        "contacts": len(delivered),
        "cost_per_recovery": round(first_cost / t_paid, 2) if t_paid else None,
        "escalation_rate": round(escalated / len(treated), 4) if treated else None,
        "avg_resolution_days": round(sum(days) / len(days), 1) if days else None,
        "pending_review": sum(1 for d, _ in rows if d.review_status == "pending"),
    }


def campaign_stats(db: Session, camp: Campaign, since: str | None = None) -> dict:
    rows = _rows(db, [camp.campaign_id], since)
    q = db.query(Nudge).filter(Nudge.campaign_id == camp.campaign_id)
    if since:
        q = q.filter(Nudge.scheduled_at >= since)
    return stats_from_rows(db, rows, q.all())


def weekly(db: Session, campaign_ids: list[str] | None = None, weeks: int = 6) -> list[dict]:
    end = datetime.now(UTC)
    start = end - timedelta(weeks=weeks)
    rows = _rows(db, campaign_ids, start.isoformat(timespec="seconds"))
    nq = db.query(Nudge).filter(Nudge.scheduled_at >= start.isoformat(timespec="seconds"))
    if campaign_ids is not None:
        nq = nq.filter(Nudge.campaign_id.in_(campaign_ids))
    buckets: dict[str, list] = defaultdict(list)
    nb: dict[str, list] = defaultdict(list)
    week_start = lambda d: (d - timedelta(days=d.weekday())).date().isoformat()  # noqa: E731
    for d, o in rows:
        buckets[week_start(_dt(d.decided_at))].append((d, o))
    for n in nq:
        nb[week_start(_dt(n.scheduled_at))].append(n)
    out = []
    for wk in sorted(buckets):
        s = stats_from_rows(db, buckets[wk], nb.get(wk, []))
        out.append({"week": wk, **{k: s[k] for k in (
            "recovery_rate", "control_rate", "uplift", "recovered", "treated", "control",
            "escalation_rate", "cost_per_recovery", "contacts")}})
    return out


# ---------------------------------------------------------------------------
# Portfolio KPIs
# ---------------------------------------------------------------------------
def kpis(db: Session) -> dict:
    now = datetime.now(UTC)
    last = (now - timedelta(days=14)).isoformat(timespec="seconds")
    prior = (now - timedelta(days=28)).isoformat(timespec="seconds")
    month = (now - timedelta(days=30)).isoformat(timespec="seconds")
    cur = stats_from_rows(db, _rows(db, None, last),
                          db.query(Nudge).filter(Nudge.scheduled_at >= last).all())
    prev = stats_from_rows(db, _rows(db, None, prior, last),
                           db.query(Nudge).filter(Nudge.scheduled_at >= prior,
                                                  Nudge.scheduled_at < last).all())
    allt = stats_from_rows(db, _rows(db, None, month),
                           db.query(Nudge).filter(Nudge.scheduled_at >= month).all())

    def delta(k):
        a, b = cur.get(k), prev.get(k)
        return round(a - b, 4) if a is not None and b is not None else None

    live = db.query(Campaign).filter(Campaign.status == "Live").count()
    live_prev = db.query(Campaign).filter(Campaign.status.in_(["Live", "Paused"]),
                                          Campaign.launched_at < last).count()
    return {
        "recovery_rate": {"value": allt["recovery_rate"], "delta": delta("recovery_rate"),
                          "target": cfg_float(db, "recovery_rate_target")},
        "uplift": {"value": allt["uplift"], "ci": allt["uplift_ci"], "mde": allt["mde"],
                   "control_rate": allt["control_rate"], "significant": allt["significant"],
                   "underpowered": allt["underpowered"]},
        "recovered": {"value": allt["recovered"], "delta": delta("recovered")},
        "cost_per_recovery": {"value": allt["cost_per_recovery"], "delta": delta("cost_per_recovery"),
                              "target": cfg_float(db, "cost_per_recovery_target")},
        "escalation_rate": {"value": allt["escalation_rate"], "delta": delta("escalation_rate"),
                            "target": cfg_float(db, "escalation_rate_target")},
        "active_strategies": {"value": live, "delta": live - live_prev},
        "avg_resolution_days": {"value": allt["avg_resolution_days"],
                                "delta": delta("avg_resolution_days")},
        "decisions_30d": allt["decisions"],
        "pending_review": allt["pending_review"],
    }


def segment_performance(db: Session) -> list[dict]:
    month = (datetime.now(UTC) - timedelta(days=30)).isoformat(timespec="seconds")
    rows = _rows(db, None, month)
    by: dict[str, list] = defaultdict(list)
    for d, o in rows:
        band = json.loads(d.snapshot or "{}").get("client_risk_band", "Unknown")
        by[band].append((d, o))
    order = ["Low", "Medium", "High", "Very high"]
    out = []
    for band in sorted(by, key=lambda b: order.index(b) if b in order else 9):
        s = stats_from_rows(db, by[band])
        out.append({"band": band, "accounts": len({d.customer_id for d, _ in by[band]}),
                    "recovery_rate": s["recovery_rate"], "control_rate": s["control_rate"],
                    "uplift": s["uplift"]})
    return out


def leaderboard(db: Session) -> list[dict]:
    users = {u.user_id: u.name for u in db.query(User)}
    out = []
    for c in db.query(Campaign).filter(Campaign.status.in_(["Live", "Paused"])):
        s = campaign_stats(db, c)
        recent = campaign_stats(db, c, (datetime.now(UTC) - timedelta(days=7)).isoformat(timespec="seconds"))
        out.append({"campaign_id": c.campaign_id, "name": c.name, "owner": users.get(c.owner_id),
                    "status": c.status, "accounts": s["decisions"], "recovery_rate": s["recovery_rate"],
                    "uplift": s["uplift"], "significant": s["significant"],
                    "underpowered": s["underpowered"], "last_week_rate": recent["recovery_rate"],
                    "cost_per_recovery": s["cost_per_recovery"], "target": c.recovery_target})
    return sorted(out, key=lambda r: -(r["uplift"] if r["uplift"] is not None else -1))


def team(db: Session) -> list[dict]:
    out = []
    for u in db.query(User).filter(User.role == "strategist"):
        camps = db.query(Campaign).filter(Campaign.owner_id == u.user_id).all()
        ids = [c.campaign_id for c in camps]
        s = stats_from_rows(db, _rows(db, ids), db.query(Nudge).filter(Nudge.campaign_id.in_(ids)).all()) \
            if ids else stats_from_rows(db, [])
        overrides = (db.query(Decision).filter(Decision.campaign_id.in_(ids), Decision.overridden.is_(True))
                     .count() if ids else 0)
        reviews = (db.query(Decision).filter(Decision.campaign_id.in_(ids),
                                             Decision.reviewed_by == u.user_id).count() if ids else 0)
        out.append({"user_id": u.user_id, "name": u.name, "status": u.status,
                    "strategies": len(camps), "live": sum(1 for c in camps if c.status == "Live"),
                    "drafts": sum(1 for c in camps if c.status in ("Draft", "In review")),
                    "accounts": s["decisions"], "recovery_rate": s["recovery_rate"],
                    "uplift": s["uplift"], "recovered": s["recovered"], "overrides": overrides,
                    "reviews": reviews, "cost_per_recovery": s["cost_per_recovery"]})
    return out


# ---------------------------------------------------------------------------
# Customers and journeys
# ---------------------------------------------------------------------------
def customer_state(db: Session, customer_ids: list[int] | None = None) -> dict[int, dict]:
    """Latest pipeline state per customer, derived from the log."""
    q = db.query(Decision).order_by(Decision.decided_at)
    if customer_ids is not None:
        q = q.filter(Decision.customer_id.in_(customer_ids))
    latest: dict[int, Decision] = {}
    for d in q:
        latest[d.customer_id] = d
    ids = [d.decision_id for d in latest.values()]
    outcomes = {o.decision_id: o for o in db.query(Outcome).filter(Outcome.decision_id.in_(ids))} if ids else {}
    nudges: dict[str, list[Nudge]] = defaultdict(list)
    if ids:
        for n in db.query(Nudge).filter(Nudge.decision_id.in_(ids)):
            nudges[n.decision_id].append(n)
    events: dict[int, set] = defaultdict(set)
    cust = list(latest)
    if cust:
        for e in db.query(EngagementEvent).filter(EngagementEvent.customer_id.in_(cust)):
            events[e.customer_id].add(e.event)
    last_contact: dict[int, str] = {}
    if cust:
        for r in db.query(ContactRecord).filter(ContactRecord.customer_id.in_(cust)):
            if r.at > last_contact.get(r.customer_id, ""):
                last_contact[r.customer_id] = r.at
    out = {}
    for cid, d in latest.items():
        o = outcomes.get(d.decision_id)
        ev = events.get(cid, set())
        snap = json.loads(d.snapshot or "{}")
        due = snap.get("arrears") or 0
        if d.group == "Control":
            status, progress = ("Resolved", 100) if o and o.paid else ("Holdout", 0)
        elif d.overridden and not d.treatment_code:
            status, progress = "Held by override", 0
        elif not d.treatment_code:
            status, progress = "Suppressed", 0  # every eligible treatment blocked by the contact rules
        elif d.review_status == "cancelled":
            status, progress = "Cancelled", 0
        elif d.review_status == "pending":
            status, progress = "Pending review", 5
        elif o is None:
            status, progress = "In window", 20
        elif o and o.paid:
            if d.treatment_code in ("S3", "S4"):
                status = "Accepted"
            else:
                status = "Resolved" if o.amount >= due else "Responding"
            progress = 100 if o.amount >= due else int(100 * o.amount / max(due, 1))
        elif o and o.escalated:
            status, progress = "Escalated", 15
        elif "Clicked" in ev or "FormCompleted" in ev or "Answered" in ev:
            status, progress = "Engaged", 45
        elif "Opened" in ev:
            status, progress = "Responding", 25
        elif any(n.status == "Held" for n in nudges[d.decision_id]):
            status, progress = "Suppressed", 0
        else:
            status, progress = "Unresponsive", 10
        out[cid] = {"decision_id": d.decision_id, "campaign_id": d.campaign_id, "group": d.group,
                    "treatment_code": d.treatment_code, "status": status, "progress": progress,
                    "last_contact": last_contact.get(cid), "decided_at": d.decided_at}
    return out


def unrouted_status(c) -> str:
    """Status for a customer no strategy has decided: where the router sent them."""
    if c.route and c.route != "strategy":
        return router.ROUTE_LABEL[c.route]
    return "Awaiting a strategy" if c.route == "strategy" else "Not routed yet"


ENGAGEMENT_LABEL = {"Opened": "Message opened", "Clicked": "Clicked payment link",
                    "FormCompleted": "Completed payment form", "Answered": "Call answered",
                    "OptOut": "Opted out of messages"}


def _flow(db: Session, c, d: Decision, camp: Campaign | None, treatments: dict[str, str],
          step: dict | None, standing: dict[str, dict]) -> dict:
    """One decision from start to finish: what was chosen and why, what was sent,
    what the customer did, the outcome, and what CARE learned from it."""
    ranking = jl(d.ranking, [])
    chosen = next((r for r in ranking if r.get("code") == d.treatment_code), None)
    runner = next((r for r in ranking if r.get("code") != d.treatment_code), None)
    nudges = db.query(Nudge).filter(Nudge.decision_id == d.decision_id).order_by(Nudge.scheduled_at).all()
    sent = [n for n in nudges if n.sent_at]
    engaged = ({e.event for e in db.query(EngagementEvent)
                .filter(EngagementEvent.nudge_id.in_([n.nudge_id for n in nudges]))} if nudges else set())
    o = db.query(Outcome).filter(Outcome.decision_id == d.decision_id).first()
    window = o.window_days if o else (camp.evaluation_days if camp else 7)

    if d.group == "Excluded" or (d.group == "Treatment" and not d.treatment_code):
        outcome = {"state": "none"}
    elif d.review_status == "pending":
        outcome = {"state": "pending_review"}
    elif d.review_status in ("cancelled", "rejected"):
        outcome = {"state": d.review_status}
    elif o is None:
        outcome = {"state": "in_window"}
    elif o.paid:
        outcome = {"state": "paid", "amount": round(o.amount, 2), "days_to_pay": o.days_to_pay,
                   "full": o.amount >= arrears(c)}
    elif o.reward is None:
        outcome = {"state": "not_delivered"}
    else:
        outcome = {"state": "not_paid"}
    outcome |= {"window_days": window, "observed_at": o.observed_at if o else None,
                "window_ends": (_dt(d.decided_at) + timedelta(days=window)).isoformat(timespec="seconds")}

    if step and camp:
        if camp.campaign_id not in standing:
            standing[camp.campaign_id] = current_standing(db, camp)
        learning = {"state": "learned", **step, "now": standing[camp.campaign_id].get(step["code"])}
    elif d.group == "Control":
        learning = {"state": "control", "reason": "Control customers measure the strategy against business as "
                                                  "usual. They never change the treatment scores."}
    elif outcome["state"] == "in_window":
        learning = {"state": "waiting", "reason": "Counts when the evaluation window closes."}
    elif outcome["state"] == "pending_review":
        learning = {"state": "waiting", "reason": "Waits for a person to approve the offer before anything is sent."}
    elif outcome["state"] == "not_delivered":
        learning = {"state": "not_learned", "reason": "The message never reached the customer, so the outcome "
                                                      "says nothing about the treatment."}
    elif outcome["state"] == "none":
        learning = {"state": "none", "reason": "No treatment was chosen, so there is nothing to learn from."}
    else:
        learning = {"state": "not_learned", "reason": "This outcome was not used for learning."}

    snap = jl(d.snapshot, {})
    group = snap.get("segment") or c.segment
    routing = {"fit_group": group, "fit_label": router.GROUP_LABEL.get(group, group),
               "nudge_score": snap.get("nudge_score", c.nudge_score),
               "self_cure_score": snap.get("self_cure_score", c.self_cure_score), "validation": bool(d.validation)}
    if d.validation and learning["state"] == "not_learned":
        learning["reason"] = ("In the Propensity Router's validation share: the outcome scores the router and is "
                              "never taught to Thompson sampling.")
    return {
        "decision_id": d.decision_id, "campaign_id": d.campaign_id, "routing": routing,
        "campaign_name": camp.name if camp else "", "version": camp.version if camp else None,
        "wave": d.wave, "origin": d.origin, "decided_at": d.decided_at, "group": d.group,
        "treatment_code": d.treatment_code, "treatment": treatments.get(d.treatment_code or ""),
        "explanation": d.explanation, "exclusion_reason": d.exclusion_reason, "review_status": d.review_status,
        "why": ({"allowed": len(ranking), "selection_probability": d.selection_probability,
                 "belief": chosen.get("belief"), "fit": chosen.get("fit"), "score": chosen.get("score"),
                 "runner_up": runner.get("name") if runner else None,
                 "runner_up_score": runner.get("score") if runner else None} if chosen else None),
        "contact": {"sent": len(sent), "held": sum(1 for n in nudges if n.status in ("Held", "Failed")),
                    "channels": sorted({n.channel for n in sent}),
                    "first_sent_at": sent[0].sent_at if sent else None},
        "engagement": [ENGAGEMENT_LABEL.get(e, e) for e in ("Opened", "Clicked", "FormCompleted", "Answered", "OptOut")
                       if e in engaged],
        "outcome": outcome, "learning": learning,
    }


def journey(db: Session, customer_id: int) -> dict:
    c = db.get(models.Customer, customer_id)
    if not c:
        return {}
    treatments = {s.code: s.name for s in db.query(models.Strategy)}
    camps = {k.campaign_id: k for k in db.query(Campaign)}
    events: list[dict] = []
    decisions = db.query(Decision).filter(Decision.customer_id == customer_id).order_by(Decision.decided_at).all()
    first = decisions[0].decided_at if decisions else None
    if first:
        events.append({"at": (_dt(first) - timedelta(hours=2)).isoformat(timespec="seconds"),
                       "kind": "system", "title": "Account entered recovery pipeline",
                       "detail": f"{c.days_past_due} days past due · balance ${c.balance:,.0f} · "
                                 f"client risk {c.client_risk_band.lower()} ({c.client_risk_score:.0f})",
                       "tag": "Handoff"})
    routings = db.query(Routing).filter(Routing.customer_id == customer_id).order_by(Routing.routing_id).all()
    for r in routings:
        events.append({"at": r.routed_at, "kind": "routing", "tag": "Validation" if r.validation else
                       router.ROUTE_LABEL.get(r.route, r.route),
                       "title": f"Propensity Router: {router.GROUP_LABEL.get(r.fit_group, r.fit_group)} → "
                                f"{router.ROUTE_LABEL.get(r.route, r.route)}",
                       "detail": f"{r.reason}. Nudge propensity {r.nudge_score:.0f}, self-cure {r.self_cure_score:.0f}."})
        if r.route != "strategy" and r.paid is not None and r.observed_at:
            events.append({"at": r.observed_at, "kind": "payment" if r.paid else "outcome",
                           "title": (f"Paid ${r.amount or 0:,.2f} without a strategy" if r.paid
                                     else "Window closed: no payment"),
                           "detail": f"Within {r.window_days} days of routing. Scores the router; no strategy "
                                     f"learns from it.", "tag": "Paid" if r.paid else "Not paid"})
    nudge_ids = []
    steps: dict[str, dict | None] = {}
    for d in decisions:
        k = camps.get(d.campaign_id)
        events.append({"at": d.decided_at, "kind": "decision",
                       "title": (f"Strategy assigned: {d.campaign_id}" if d.group != "Control"
                                 else f"Control holdout: {d.campaign_id}"),
                       "detail": (f"{k.name if k else ''} · " + (
                           f"{treatments.get(d.treatment_code, '')} selected ({d.decision_id})"
                           if d.group == "Treatment" else "business-as-usual comparison group")),
                       "tag": "Review pending" if d.review_status == "pending" else
                       ("Override" if d.overridden else d.group), "decision_id": d.decision_id})
        for n in db.query(Nudge).filter(Nudge.decision_id == d.decision_id).order_by(Nudge.scheduled_at):
            nudge_ids.append(n.nudge_id)
            events.append({"at": n.sent_at or n.scheduled_at, "kind": "nudge",
                           "title": f"{n.channel}: {treatments.get(n.treatment_code, n.treatment_code)}"
                                    + (" (escalation)" if n.is_escalation else
                                       (f" · touch {n.touch_number}" if n.touch_number > 1 else "")),
                           "detail": n.failure_reason if n.status in ("Held", "Failed") else n.content,
                           "tag": n.status, "nudge_id": n.nudge_id})
        o = db.query(Outcome).filter(Outcome.decision_id == d.decision_id).first()
        if o and o.paid:
            events.append({"at": o.observed_at, "kind": "payment",
                           "title": f"Payment received: ${o.amount:,.2f}",
                           "detail": f"{o.days_to_pay} days after decision · "
                                     + ("full arrears" if o.amount >= arrears(c) else "partial"),
                           "tag": "Paid"})
        elif o and d.group != "Excluded" and o.reward is not None:
            events.append({"at": o.observed_at, "kind": "outcome", "title": "Window closed: no payment",
                           "detail": f"No payment within {o.window_days} days of the decision.", "tag": "Not paid"})
        step = learning_step(db, k, o) if (o and k) else None
        steps[d.decision_id] = step
        if step:
            b, a = step["before"], step["after"]
            at = (_dt(o.observed_at) + timedelta(seconds=1)).isoformat(timespec="seconds")
            events.append({"at": at, "kind": "learning", "decision_id": d.decision_id, "tag": "Learned",
                           "title": f"Learning updated: {step['name']} in {d.campaign_id}",
                           "detail": f"Reward {step['reward']:.0f} ({'paid' if o.paid else 'no payment'} within "
                                     f"{o.window_days} days). Estimated payment rate {b['mean']:.1%} → "
                                     f"{a['mean']:.1%}; chance it is the best treatment {b['p_best']:.0%} → "
                                     f"{a['p_best']:.0%}."})
    if nudge_ids:
        for e in db.query(EngagementEvent).filter(EngagementEvent.nudge_id.in_(nudge_ids)):
            label = ENGAGEMENT_LABEL.get(e.event, e.event)
            events.append({"at": e.at, "kind": "engagement", "title": label,
                           "detail": f"via {e.nudge_id}", "tag": e.event, "nudge_id": e.nudge_id})
    for r in db.query(ContactRecord).filter(ContactRecord.customer_id == customer_id,
                                            ContactRecord.source == "BAU"):
        events.append({"at": r.at, "kind": "bau", "title": f"BAU {r.channel.lower()}",
                       "detail": "Bank's existing collections system (not CARE)", "tag": "BAU"})
    events.sort(key=lambda e: e["at"], reverse=True)

    state = customer_state(db, [customer_id]).get(customer_id)
    nxt = None
    if decisions and state and state["status"] in ("Unresponsive", "Responding", "Engaged"):
        d = decisions[-1]
        k = camps.get(d.campaign_id)
        if k and d.group == "Treatment" and d.origin != "next_try":
            when = _dt(d.decided_at) + timedelta(days=k.evaluation_days)
            nxt = {"action": (f"Second try: {treatments.get(k.escalate_to)}" if k.escalate_to
                              else "Second try: the engine picks a treatment not tried yet"),
                   "when": when.isoformat(timespec="seconds"),
                   "reason": f"If nothing is paid in {k.evaluation_days} days, {k.campaign_id}'s next wave "
                             f"gives this customer one more try with a different treatment."}
    nudges = db.query(Nudge).filter(Nudge.customer_id == customer_id).all()
    paid = db.query(Outcome).filter(Outcome.customer_id == customer_id, Outcome.paid.is_(True)).all()
    eng = db.query(EngagementEvent).filter(EngagementEvent.customer_id == customer_id).count()
    days_active = ((datetime.now(UTC) - _dt(first)).days if first else 0)
    standing: dict[str, dict] = {}   # each strategy's current beliefs, computed once
    return {
        "customer": {k: getattr(c, k) for k in (
            "customer_id", "name", "cohort_id", "balance", "credit_limit", "days_past_due",
            "client_risk_band", "client_risk_score", "segment", "nudge_score", "self_cure_score",
            "sms_responsive", "app_user", "hardship_flag", "missed_payments", "payment_history",
            "tenure_years", "utilization", "product", "account_number")} | {"arrears": arrears(c)},
        "events": events,
        "summary": {"days_active": days_active, "nudges_sent": sum(1 for n in nudges if n.sent_at),
                    "decisions": len(decisions), "engagement_events": eng,
                    "response_rate": round(eng / max(1, sum(1 for n in nudges if n.sent_at)), 2),
                    "amount_recovered": round(sum(o.amount for o in paid), 2),
                    "status": state["status"] if state else unrouted_status(c)},
        "next_action": nxt,
        "routing": router.routing_out(routings[-1]) if routings else None,
        "flows": [_flow(db, c, d, camps.get(d.campaign_id), treatments, steps.get(d.decision_id), standing)
                  for d in reversed(decisions)],
    }


# ---------------------------------------------------------------------------
# Strategy analytics: where each strategy stands, in plain words
# ---------------------------------------------------------------------------
RECENT_WAVES = 3


def _share(x: float | None) -> str:
    return f"{x * 100:.0f}%" if x is not None else "n/a"


def results_state(s: dict) -> dict:
    """A strategy's result against its own control group, as a verdict."""
    up = s["uplift"]
    if up is None:
        return {"state": "No results", "verdict": "No outcomes against a control group yet."}
    if s["significant"] and up > 0:
        return {"state": "Proven",
                "verdict": f"Beats its control group by {up * 100:+.1f} points, and the 95% range is above zero."}
    if s["significant"]:
        return {"state": "Worse than control",
                "verdict": f"Its customers pay {abs(up) * 100:.1f} points less than its control group. Review it."}
    tail = (f" At this size it can only reliably detect a difference of {s['mde'] * 100:.1f} points or more."
            if s["underpowered"] and s["mde"] else "")
    return {"state": "Not proven yet",
            "verdict": f"{up * 100:+.1f} points against its control group so far, but the 95% range still includes "
                       f"zero.{tail}"}


def learning_state(camp: Campaign, learning: dict, population: dict, beliefs: dict) -> dict:
    """Where Thompson sampling stands in one strategy, in plain words.

    'Best' is the chance a treatment has the highest payment rate on the
    customers it has been tried on. A treatment can be best and still reach
    few customers - only some may be eligible for it, or customer fit can send
    people elsewhere - and the verdict says which."""
    arms, waves = learning["arms"], learning["waves"]
    last = waves[-1]
    in_segment = population["routed"]   # customers the Propensity Router sends to strategies
    recent = [w for w in waves if w["wave"] > 0][-RECENT_WAVES:]
    treated = sum(w["treated"] for w in recent)
    per_arm = []
    for a in arms:
        post = last["posterior"][a["code"]]
        per_arm.append({
            "code": a["code"], "name": a["name"], "prior": a["prior"], "mean": post["mean"], "low": post["low"],
            "high": post["high"], "p_best": post["p_best"],
            "learned": beliefs.get(a["code"], {}).get("learned", 0),
            "recent_share": sum(w["counts"].get(a["code"], 0) for w in recent) / treated if treated else None,
            "eligible_share": population["arm_eligibility"].get(a["code"], 0) / in_segment if in_segment else None,
        })
    learned = sum(x["learned"] for x in per_arm)
    ranked = sorted(per_arm, key=lambda x: -x["p_best"])
    lead = ranked[0] if ranked else None
    runner = ranked[1] if len(ranked) > 1 else None
    if lead is None:
        state, verdict = "No treatments", "This strategy has no treatments to choose among."
    elif learned == 0:
        state, verdict = "Not started", "Nothing learned yet: no outcomes from treated customers."
    elif runner is None:
        state, verdict = "Single treatment", f"Only {lead['name']} is in this strategy, so there is nothing to choose between."
    else:
        p, share, elig = lead["p_best"], lead["recent_share"], lead["eligible_share"]
        # A clear favourite that reaches few customers needs a reason, or the
        # numbers look contradictory: few are eligible, or fit sends them elsewhere.
        reach = ""
        if p >= 0.6 and share is not None and share < 0.5:
            reach = (f" Only {_share(elig)} of this audience is eligible for {lead['name']}, so most customers get "
                     f"another treatment." if elig is not None and elig < 0.6 else
                     f" Customer fit sends many customers to other treatments: {lead['name']} got {_share(share)} "
                     f"of recent customers.")
        if p >= 0.8:
            state = "Settled"
            verdict = (f"Settled on {lead['name']}: {_share(p)} sure it is best"
                       + (f", and it got {_share(share)} of recent customers." if share is not None and not reach
                          else ".") + reach)
        elif p >= 0.6:
            state = "Leaning"
            verdict = (f"Leaning towards {lead['name']} ({_share(p)} sure it is best), and still testing "
                       f"{runner['name']} ({_share(runner['p_best'])})." + reach)
        else:
            state = "Exploring"
            verdict = (f"No clear winner yet: {lead['name']} {_share(p)}, {runner['name']} "
                       f"{_share(runner['p_best'])}. The engine keeps testing both.")
    return {"state": state, "verdict": verdict, "lead": lead, "runner": runner, "arms": per_arm,
            "learned": learned, "waves": len(waves) - 1, "recent_waves": len(recent)}

/** Outsourced collections: the agency panel, each agency's results, and the
 *  placements waiting for a person to approve them. */
import { Check, ScanSearch, Search, Undo2, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import { api } from "../../lib/api";
import { ago, dateOnly, money, num, pct } from "../../lib/format";
import { useApi, useSession } from "../../lib/session";
import {
  Button, Card, Empty, ErrorState, ExpandTr, Field, MetricInfo, Modal, Page, PageHeader, Progress, Select, Spinner, Stat, Table, Tabs, Th,
  inputCls, useAction,
} from "../../ui/ui";

interface Agency {
  agency_id: string; name: string; fee_rate: number; products: string[]; min_dpd: number; capacity: number;
  placement_days: number; status: string; contract_ref: string; audited_at: string | null; placements: number; open: number;
  recovered_in_full: number; returned: number; recalled: number; placed_amount: number; recovered: number; fees: number;
  net_recovered: number; liquidation_rate: number | null; net_liquidation_rate: number | null; paying_rate: number | null;
  avg_days_to_first_payment: number | null;
}
interface Panel {
  agencies: Agency[]; policy: string;
  totals: { placed_amount: number; recovered: number; fees: number; net_recovered: number; placements: number; open: number;
    pending: number; liquidation_rate: number | null; net_liquidation_rate: number | null };
}
interface Placement {
  placement_id: string; customer_id: number; customer_ref: string; customer_name: string | null; product: string;
  days_past_due: number | null; agency_id: string; agency: string; fee_rate: number; status: string; amount: number;
  recovered: number; fee: number; net: number; reason: string; proposed_by: string; proposed_by_id: string; proposed_at: string;
  reviewed_by: string | null; reviewed_at: string | null; review_note: string; placed_at: string | null; closed_at: string | null;
}

type Tab = "Proposed" | "Placed" | "Closed";
const CLOSED = new Set(["Recovered", "Returned", "Recalled", "Declined"]);
const inTab = (p: Placement, t: Tab) => (t === "Closed" ? CLOSED.has(p.status) : p.status === t);
const CLOSED_LABEL: Record<string, string> = { Recovered: "Recovered in full" };

export default function Agencies() {
  const { me, can, refresh: refreshSession } = useSession();
  const panel = useApi<Panel>("/agencies");
  const list = useApi<Placement[]>("/placements");
  const { run, busy } = useAction();
  const [tab, setTab] = useState<Tab>("Proposed");
  const [agency, setAgency] = useState("");
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [acting, setActing] = useState<{ p: Placement; kind: "decline" | "recall" } | null>(null);
  const [note, setNote] = useState("");
  const [policy, setPolicy] = useState(false);

  if (panel.error) return <ErrorState message={panel.error} onRetry={panel.reload} />;
  if (list.error) return <ErrorState message={list.error} onRetry={list.reload} />;
  if (!panel.data || !list.data) return <Spinner label="Loading agencies" />;
  const t = panel.data.totals;
  const term = q.trim().toLowerCase();
  const rows = list.data
    .filter((p) => inTab(p, tab) && (!agency || p.agency_id === agency)
      && (!term || `${p.placement_id} ${p.customer_name ?? ""} ${p.customer_ref}`.toLowerCase().includes(term)))
    .sort((a, b) => b.proposed_at.localeCompare(a.proposed_at) || a.placement_id.localeCompare(b.placement_id));
  const count = (s: Tab) => list.data!.filter((p) => inTab(p, s)).length;
  const approver = can("approve_placements");
  const mine = (p: Placement) => p.proposed_by_id === me?.user.user_id;
  const selectable = tab === "Proposed" && approver ? rows.filter((p) => !mine(p)) : [];
  const chosen = selectable.filter((p) => picked.includes(p.placement_id));
  const actions = approver && tab !== "Closed";
  const when = tab !== "Proposed";
  const cols = 5 + (when ? 1 : 0) + (selectable.length ? 1 : 0) + (actions ? 1 : 0);
  const refresh = () => { panel.reload(); list.reload(); refreshSession(); };
  const switchTab = (next: Tab) => { setTab(next); setPicked([]); };

  const review = (p: Placement, approve: boolean, why = "") =>
    run(`r-${p.placement_id}`, () => api.post(`/placements/${p.placement_id}/review`, { approve, note: why }),
      approve ? `${p.customer_ref} placed with ${p.agency}.` : `Placement of ${p.customer_ref} declined.`).then((r) => { if (r) refresh(); return r; });
  const recall = (p: Placement, why: string) =>
    run(`c-${p.placement_id}`, () => api.post(`/placements/${p.placement_id}/recall`, { note: why }),
      `${p.customer_ref} recalled from ${p.agency}.`).then((r) => { if (r) refresh(); return r; });
  const approveChosen = () =>
    run("bulk", async () => {
      for (const p of chosen) await api.post(`/placements/${p.placement_id}/review`, { approve: true, note: "" });
      return chosen.length;
    }, (n) => `${num(n)} placements approved.`).then((r) => { setPicked([]); if (r) refresh(); });

  return (
    <>
      <PageHeader title="Collection agencies"
        actions={<>
          <Button onClick={() => setPolicy(true)}>Placement policy</Button>
          {can("override_decisions") && (
            <Button variant="primary" icon={<ScanSearch className="h-3.5 w-3.5" />} loading={busy === "scan"}
              onClick={() => run("scan", () => api.post<{ proposed: number }>("/placements/scan"),
                (r) => r.proposed ? `CARE proposed ${r.proposed} accounts for placement.` : "No more accounts are eligible for placement.")
                .then((r) => { if (r) { refresh(); switchTab("Proposed"); } })}>
              Find accounts to place
            </Button>
          )}
        </>} />
      <Page>
        <Card>
          <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
            <Stat label="Balance placed" value={money(t.placed_amount, true)} sub={`${num(t.placements)} placements, ${num(t.open)} open`} />
            <Stat label="Recovered by agencies" value={money(t.recovered, true)} sub={`${pct(t.liquidation_rate)} of the balance placed`} />
            <Stat label="Agency fees" value={money(t.fees, true)} />
            <Stat label="Net recovered" value={money(t.net_recovered, true)} sub={`${pct(t.net_liquidation_rate)} net liquidation`} />
            <Stat label="Waiting for approval" value={num(t.pending)} sub={approver ? undefined : "Executive approval"} />
          </div>
        </Card>

        <Card title="Agency panel" flush>
          <Table>
            <thead><tr><Th>Agency</Th><Th w="170px">Open / capacity</Th><Th align="right">Balance placed</Th><Th align="right">Recovered</Th>
              <Th align="right"><span className="inline-flex items-center gap-1">Net liquidation <MetricInfo metric="net_liquidation" /></span></Th>
              <Th align="right">Paying</Th><Th align="right">Days to first payment</Th></tr></thead>
            <tbody>{panel.data.agencies.map((a) => (
              <ExpandTr key={a.agency_id} cols={7} cells={[
                <span key="a0" className="whitespace-nowrap"><span className="font-medium">{a.name}</span>
                  <span className="block text-2xs text-fg-3">{pct(a.fee_rate, 0)} fee · from {a.min_dpd} days past due</span></span>,
                <span key="a1" className="block">
                  <span className="num text-xs">{num(a.open)} / {num(a.capacity)}</span>
                  <Progress value={(a.open / Math.max(1, a.capacity)) * 100} tone={a.open >= a.capacity ? "warn" : "primary"} className="mt-1" />
                </span>,
                <span key="a2" className="num block text-right">{money(a.placed_amount)}</span>,
                <span key="a3" className="num block text-right">{money(a.recovered)}</span>,
                <span key="a4" className="num block text-right font-medium">{pct(a.net_liquidation_rate)}</span>,
                <span key="a5" className="num block text-right">{pct(a.paying_rate, 0)}</span>,
                <span key="a6" className="num block text-right">{a.avg_days_to_first_payment ?? "—"}</span>,
              ]} details={
                <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5 pt-1 text-xs sm:grid-cols-4">
                  {([
                    ["Card businesses", a.products.join(", ")],
                    ["Contract", a.contract_ref],
                    ["Last audit", a.audited_at ? dateOnly(a.audited_at) : "Not audited"],
                    ["Placement term", `${a.placement_days} days`],
                    ["Placements", num(a.placements)],
                    ["Recovered in full", num(a.recovered_in_full)],
                    ["Returned", num(a.returned)],
                    ["Recalled", num(a.recalled)],
                  ] as const).map(([k, v]) => (
                    <div key={k} className="min-w-0"><dt className="text-2xs text-fg-3">{k}</dt><dd className="truncate text-fg">{v}</dd></div>
                  ))}
                </dl>
              } />))}</tbody>
          </Table>
        </Card>

        <Card title="Placements" flush>
          <div className="px-4 pt-1">
            <Tabs<Tab> active={tab} onChange={switchTab} tabs={[
              { id: "Proposed", label: "Waiting for approval", count: count("Proposed") },
              { id: "Placed", label: "With an agency", count: count("Placed") },
              { id: "Closed", label: "Closed", count: count("Closed") },
            ]} />
          </div>
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
            <div className="relative w-60">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-3" />
              <input id="placement-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Placement, name or account" className={`${inputCls} pl-8`} />
            </div>
            <Select className="w-60" value={agency} onChange={setAgency}
              options={[{ value: "", label: "All agencies" }, ...panel.data.agencies.map((a) => ({ value: a.agency_id, label: a.name }))]} />
            {selectable.length > 0 && (
              <span className="ml-auto flex items-center gap-3">
                {chosen.length > 0 && <span className="text-xs text-fg-2">{num(chosen.length)} selected · {money(chosen.reduce((s, p) => s + p.amount, 0), true)}</span>}
                <Button variant="primary" icon={<Check className="h-3.5 w-3.5" />} disabled={!chosen.length} loading={busy === "bulk"} onClick={approveChosen}>
                  Approve selected</Button>
              </span>
            )}
          </div>
          <Table maxHeight="560px">
            <thead><tr>
              {selectable.length > 0 && (
                <Th w="56px"><input type="checkbox" aria-label="Select all placements you can approve"
                  checked={chosen.length === selectable.length} onChange={(e) => setPicked(e.target.checked ? selectable.map((p) => p.placement_id) : [])}
                  className="ml-5 h-4 w-4 align-middle accent-[hsl(var(--primary))]" /></Th>
              )}
              <Th>Account</Th><Th align="right">Days past due</Th><Th>Agency</Th><Th align="right">Balance</Th>
              <Th align="right">{tab === "Proposed" ? "Fee if recovered" : "Recovered"}</Th>
              {when && <Th>{tab === "Placed" ? "Placed" : "Outcome"}</Th>}
              {actions && <Th align="right" w="96px"> </Th>}
            </tr></thead>
            <tbody>
              {rows.map((p) => {
                const own = mine(p);
                const on = picked.includes(p.placement_id);
                const cells = [
                  <span key="c1" className="whitespace-nowrap">{can("view_customer_list")
                    ? <Link to={`/journeys/${p.customer_id}`} onClick={(e) => e.stopPropagation()} className="font-medium hover:underline">{p.customer_name}</Link>
                    : <span className="font-medium">{p.customer_name}</span>}
                    <span className="block text-2xs text-fg-3"><span className="font-mono">{p.customer_ref}</span> · {p.product}</span></span>,
                  <span key="c3" className="num block text-right">{p.days_past_due ?? "—"}</span>,
                  <span key="c4" className="whitespace-nowrap">{p.agency}<span className="block text-2xs text-fg-3">{pct(p.fee_rate, 0)} fee</span></span>,
                  <span key="c5" className="num block text-right">{money(p.amount)}</span>,
                  tab === "Proposed"
                    ? <span key="c6" className="num block text-right text-fg-2">{money(p.amount * p.fee_rate)}</span>
                    : <span key="c6" className="num block text-right">{p.recovered ? money(p.recovered) : "—"}
                        {p.fee > 0 && <span className="block text-2xs text-fg-3">{money(p.net)} net</span>}</span>,
                ];
                if (when) cells.push(
                  <span key="c7" className="whitespace-nowrap text-xs">
                    {tab === "Placed" && <>{p.placed_at ? dateOnly(p.placed_at) : "—"}<span className="block text-2xs text-fg-3">approved by {p.reviewed_by ?? "—"}</span></>}
                    {tab === "Closed" && <span className={p.status === "Recalled" || p.status === "Declined" ? "text-fg-3" : "text-fg-2"}>
                      {CLOSED_LABEL[p.status] ?? p.status}<span className="block text-2xs text-fg-3">{dateOnly(p.closed_at ?? p.reviewed_at)}</span></span>}
                  </span>,
                );
                if (selectable.length) cells.unshift(
                  <span key="c0" onClick={(e) => e.stopPropagation()} className="inline-flex">
                    <input type="checkbox" aria-label={`Select ${p.placement_id}`} disabled={own} checked={on && !own}
                      title={own ? "You proposed this placement; someone else approves it" : undefined}
                      onChange={() => setPicked((x) => (on ? x.filter((i) => i !== p.placement_id) : [...x, p.placement_id]))}
                      className="h-4 w-4 accent-[hsl(var(--primary))] disabled:opacity-40" />
                  </span>,
                );
                if (actions) cells.push(
                  <div key="c8" className="flex justify-end gap-1.5 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    {p.status === "Proposed" && <>
                      <Button size="sm" variant="primary" icon={<Check className="h-3.5 w-3.5" />} loading={busy === `r-${p.placement_id}`}
                        disabled={own} title={own ? "You proposed this placement; someone else approves it" : `Approve ${p.placement_id}`}
                        onClick={() => review(p, true)} />
                      <Button size="sm" icon={<X className="h-3.5 w-3.5" />} title={`Decline ${p.placement_id}`}
                        onClick={() => { setNote(""); setActing({ p, kind: "decline" }); }} />
                    </>}
                    {p.status === "Placed" && (
                      <Button size="sm" variant="ghost" icon={<Undo2 className="h-3.5 w-3.5" />}
                        onClick={() => { setNote(""); setActing({ p, kind: "recall" }); }}>Recall</Button>
                    )}
                  </div>,
                );
                return (
                  <ExpandTr key={p.placement_id} cols={cols} cells={cells}
                    details={<div className="max-w-3xl space-y-1 text-xs leading-5">
                      <p><span className="text-fg-3">Placement: </span><span className="font-mono">{p.placement_id}</span></p>
                      <p><span className="text-fg-3">Reason: </span>{p.reason}</p>
                      <p className="text-fg-3">
                        Proposed by {p.proposed_by} {ago(p.proposed_at)}
                        {p.reviewed_by && <>; {p.status === "Declined" ? "declined" : "approved"} by {p.reviewed_by} {dateOnly(p.reviewed_at)}</>}
                      </p>
                      {p.review_note && <p><span className="text-fg-3">Review note: </span>{p.review_note}</p>}
                    </div>} />
                );
              })}
              {!rows.length && <Empty cols={cols}>
                {term || agency ? "No placements match these filters." : tab === "Proposed" ? "No placements are waiting for approval." : "No placements here yet."}</Empty>}
            </tbody>
          </Table>
        </Card>
      </Page>

      <Modal open={policy} onClose={() => setPolicy(false)} title="Placement policy"
        footer={<Button onClick={() => setPolicy(false)}>Close</Button>}>
        <p className="text-[13px] leading-6 text-fg">{panel.data.policy}</p>
      </Modal>

      <Modal open={!!acting} onClose={() => setActing(null)}
        title={acting?.kind === "decline" ? `Decline placement ${acting?.p.placement_id}` : `Recall ${acting?.p.customer_ref} from ${acting?.p.agency}`}
        footer={<>
          <Button onClick={() => setActing(null)}>Cancel</Button>
          <Button variant={acting?.kind === "decline" ? "danger" : "primary"} disabled={note.trim().length < 5}
            loading={!!acting && (busy === `r-${acting.p.placement_id}` || busy === `c-${acting.p.placement_id}`)}
            onClick={async () => {
              if (!acting) return;
              const ok = acting.kind === "decline" ? await review(acting.p, false, note) : await recall(acting.p, note);
              if (ok) setActing(null);
            }}>{acting?.kind === "decline" ? "Decline placement" : "Recall account"}</Button>
        </>}>
        <Field label="Reason" hint="Recorded in the audit log." required>
          <textarea className={`${inputCls} h-24 py-2`} value={note} onChange={(e) => setNote(e.target.value)}
            placeholder={acting?.kind === "decline" ? "For example: customer called in with a payment offer" : "For example: dispute raised by the customer"} />
        </Field>
      </Modal>
    </>
  );
}

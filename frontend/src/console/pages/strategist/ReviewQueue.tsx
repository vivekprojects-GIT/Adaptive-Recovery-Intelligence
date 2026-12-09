import { Check, X } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { api, type DecisionRow } from "../../lib/api";
import { ago, money, pct } from "../../lib/format";
import { useApi, useSession } from "../../lib/session";
import { Banner, Button, Card, Empty, ErrorState, ExpandTr, Field, Modal, Page, PageHeader, Select, Spinner, Table, Th, inputCls, useAction } from "../../ui/ui";

interface Detail { snapshot: Record<string, number | string>; explanation: string }

const Facts = ({ items }: { items: [string, ReactNode][] }) => (
  <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-4">
    {items.map(([k, v]) => (
      <div key={k} className="min-w-0"><dt className="text-2xs text-fg-3">{k}</dt><dd className="truncate text-xs text-fg">{v}</dd></div>
    ))}
  </dl>
);

/** The decision's reasoning and account snapshot, loaded the first time its row is opened. */
function ReviewDetails({ d, detail, load }: { d: DecisionRow; detail: Detail | undefined; load: (id: string) => void }) {
  useEffect(() => { if (!detail) load(d.decision_id); }, [d.decision_id, detail, load]);
  const s = detail?.snapshot;
  return (
    <div className="space-y-2.5 pt-1">
      {detail ? <p className="text-xs leading-5 text-fg">{detail.explanation}</p> : <p className="text-xs text-fg-3">Loading…</p>}
      <Facts items={[
        ["Why it waits", d.review_reason ?? "—"],
        ["Selection probability", pct(d.selection_probability, 0)],
        ["Card business", d.product],
        ["Balance", s ? money(Number(s.balance)) : d.balance !== null ? money(d.balance) : "—"],
        ["Arrears", !s ? "…" : s.arrears == null ? "Not reported" : money(Number(s.arrears))],
        ["Days past due", s ? String(s.days_past_due) : "…"],
        ["Missed payments (12 months)", s ? String(s.missed_payments) : "…"],
        ["Hardship flag", s ? (s.hardship_flag ? "Yes" : "No") : "…"],
      ]} />
      <div className="flex flex-wrap gap-4 text-xs">
        <Link to={`/decisions/${d.decision_id}`} className="font-medium text-primary-500 hover:underline">Open decision audit</Link>
        <Link to={`/journeys/${d.customer_id}`} className="text-primary-500 hover:underline">Customer journey</Link>
      </div>
    </div>
  );
}

export default function ReviewQueue() {
  const { refresh } = useSession();
  const [params, setParams] = useSearchParams();
  const card = params.get("card") ?? "";
  const { data, error, loading, reload } = useApi<{ rows: DecisionRow[]; total: number; products: { product: string; decisions: number }[] }>(
    `/decisions?review=pending&page_size=100&product=${encodeURIComponent(card)}`, [card]);
  const setCard = (v: string) => { const n = new URLSearchParams(params); v ? n.set("card", v) : n.delete("card"); setParams(n); };
  const [reject, setReject] = useState<DecisionRow | null>(null);
  const [note, setNote] = useState("");
  const [detail, setDetail] = useState<Record<string, Detail>>({});
  const { run, busy } = useAction();
  const load = useCallback(async (id: string) => {
    const d = await api.get<Detail>(`/decisions/${id}`);
    setDetail((x) => ({ ...x, [id]: d }));
  }, []);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading && !data) return <Spinner />;

  const decide = (d: DecisionRow, approve: boolean, n = "") =>
    run(d.decision_id, () => api.post<{ status?: string; note?: string | null; cancelled?: string }>(`/decisions/${d.decision_id}/review`, { approve, note: n }),
      (r) => !approve ? `${d.decision_id} rejected. Nothing was sent.`
        : r.cancelled ? `${d.decision_id} was not sent: ${r.cancelled}`
        : r.status === "Held" ? `${d.decision_id} approved, but the send-time check held it: ${r.note}.`
        : `${d.decision_id} approved and recorded. Channel delivery is not connected, so no message was sent.`)
      .then((r) => { if (r) { reload(); refresh(); } });

  return (
    <>
      <PageHeader title="Review queue" />
      <Page>
        <Banner tone="info" title="Why these wait">
          A person approves every decision for a balance of $10,000 or more (the review threshold in Platform configuration) and every payment plan,
          deferral or hardship referral, because these change what a customer owes or when. Other treatments below the threshold run automatically.
          Nothing here is sent until it is approved. Approving re-checks consent, contact limits and any vulnerability flag against the latest data
          from Nova. While channel delivery is not connected, an approved send is recorded but does not reach the customer. Rejecting records your
          reason and sends nothing.
        </Banner>
        <Card flush title={`${data?.total ?? 0} decisions waiting${card ? ` · ${card}` : ""}`}
          actions={<Select className="w-60" value={card} onChange={setCard}
            options={[{ value: "", label: "All card businesses" },
              ...(data?.products ?? []).map((p) => ({ value: p.product, label: `${p.product} (${p.decisions.toLocaleString()})` }))]} />}>
          <Table>
            <thead><tr><Th>Decision</Th><Th>Customer</Th><Th align="right">Balance</Th><Th>Strategy</Th><Th>Proposed offer</Th><Th>Waiting</Th><Th align="right">Action</Th></tr></thead>
            <tbody>
              {data?.rows.map((d) => (
                <ExpandTr key={d.decision_id} cols={7}
                  cells={[
                    <span className="font-mono text-xs font-medium">{d.decision_id}</span>,
                    <><Link to={`/journeys/${d.customer_id}`} onClick={(e) => e.stopPropagation()} className="hover:text-primary-500">{d.customer}</Link>
                      <span className="block text-2xs text-fg-3">{d.account_number} · {d.product}</span></>,
                    <span className="num block text-right">{d.balance !== null ? money(d.balance) : "—"}</span>,
                    <span className="text-xs">{d.campaign_id}</span>,
                    <><span className="block font-medium">{d.treatment}</span><span className="block text-2xs text-fg-3">{d.review_reason ?? "Needs a person's approval"}</span></>,
                    <span className="whitespace-nowrap text-xs text-fg-3">{ago(d.decided_at)}</span>,
                    <div className="flex justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                      <Button size="sm" variant="primary" icon={<Check className="h-3.5 w-3.5" />} loading={busy === d.decision_id} onClick={() => decide(d, true)}>Approve</Button>
                      <Button size="sm" variant="secondary" icon={<X className="h-3.5 w-3.5" />} onClick={() => setReject(d)}>Reject</Button>
                    </div>,
                  ]}
                  details={<ReviewDetails d={d} detail={detail[d.decision_id]} load={load} />} />
              ))}
              {!data?.rows.length && <Empty cols={7}>Nothing is waiting. New plan and deferral offers appear here when a wave runs.</Empty>}
            </tbody>
          </Table>
        </Card>
      </Page>
      <Modal open={!!reject} onClose={() => { setReject(null); setNote(""); }} title={`Reject ${reject?.decision_id}`}
        footer={<><Button variant="ghost" onClick={() => setReject(null)}>Cancel</Button>
          <Button variant="danger" disabled={!note.trim()} onClick={() => { decide(reject!, false, note); setReject(null); setNote(""); }}>Reject offer</Button></>}>
        <Field label="Reason" required hint="Recorded in the audit log against your name.">
          <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} className={`${inputCls} h-auto py-2`} placeholder="e.g. Customer already agreed a plan with an agent" />
        </Field>
      </Modal>
    </>
  );
}

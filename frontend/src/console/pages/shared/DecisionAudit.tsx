import clsx from "clsx";
import { ArrowLeft, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";

import { api, type DecisionRow } from "../../lib/api";
import { dateTime, money, pct, SEGMENT_LABEL } from "../../lib/format";
import { useApi, useSession } from "../../lib/session";
import { BarList } from "../../ui/charts";
import { DecisionTree, TodayAndHistory } from "./DecisionTree";
import {
  Banner, Button, Card, Chip, Drawer, ErrorState, ExpandTr, Field, KV, Page, PageHeader, Select, Spinner, StatusChip, Table, Td, Th, Tr, inputCls, useAction,
} from "../../ui/ui";

interface Data {
  history: { decision_id: string; decided_at: string; campaign_id: string; strategy: string | null; group: string;
    treatment: string | null; review_status: string; current: boolean; outcome: string | null; amount: number | null }[];
  decision: DecisionRow; explanation: string; exclusion_reason: string | null; override_reason: string | null;
  original_treatment: string | null;
  snapshot: Record<string, number | string | boolean>;
  ranking: { code: string; name: string; belief: number; base_sample: number; fit: number; score: number; selection_probability?: number; fit_reasons?: string[] }[];
  trace: { step: string; agent: string; ok: boolean; detail: string }[];
  factors: { factor: string; points: number; max_points: number }[]; self_cure: number;
  nudges: { nudge_id: string; channel: string; status: string; scheduled_at: string; touch: number; escalation: boolean }[];
  metadata: Record<string, string | number | null>;
  evaluations: { arm_id: string; arm: string; arm_version: number | null; stage: string; rule_id: string; rule_version: string;
    result: "PASS" | "BLOCK"; reason_code: string; reason: string; evaluated_at: string }[];
  context: null | { feature_snapshot_id: number; contract_version: string; request_id: string | null; as_of: string | null;
    received_at: string; feature_set_version: string; assumed: string[]; ignored_fields: string[]; aliases_used: string[];
    lineage_only: string[]; source_lineage: Record<string, string | null>;
    staleness: Record<string, { status: string; age_hours: number | null; sla_hours: number; enforced: boolean }> };
}

/** Every rule evaluated for every candidate treatment, one expandable row per treatment. Blocked rules first. */
function RuleResults({ rows }: { rows: Data["evaluations"] }) {
  const [all, setAll] = useState(false);
  const arms = [...new Set(rows.map((r) => r.arm_id))];
  return (
    <Card flush title="Rules evaluated" subtitle={`${rows.length} results over ${arms.length} treatments`}
      actions={<Button size="sm" variant="ghost" onClick={() => setAll(!all)}>{all ? "Show blocks only" : "Show passes too"}</Button>}>
      <Table>
        <thead><tr><Th>Treatment</Th><Th>Result</Th><Th align="right">Rules</Th><Th>Rule set</Th></tr></thead>
        <tbody>
          {arms.map((a) => {
            const mine = rows.filter((r) => r.arm_id === a);
            const blocked = mine.filter((r) => r.result === "BLOCK");
            const shown = all ? [...blocked, ...mine.filter((r) => r.result === "PASS")] : blocked;
            return (
              <ExpandTr key={a} cols={4} defaultOpen={blocked.length > 0}
                cells={[
                  <span className="font-medium">{mine[0].arm}</span>,
                  blocked.length ? <Chip tone="bad">Blocked by {blocked.length}</Chip> : <StatusChip status="Active" label="Allowed" />,
                  <span className="num block text-right">{mine.length}</span>,
                  <span className="font-mono text-2xs text-fg-3">{mine[0].rule_version}</span>,
                ]}
                details={shown.length ? (
                  <table className="w-full text-xs">
                    <tbody>
                      {shown.map((r, i) => (
                        <tr key={i} className="border-t border-line first:border-t-0">
                          <td className="w-24 py-1 pr-3 text-fg-3">{r.stage}</td>
                          <td className="py-1 pr-3 font-mono text-2xs">{r.rule_id}</td>
                          <td className="w-20 py-1 pr-3">{r.result === "PASS" ? <span className="text-fg-2">Pass</span> : <Chip tone="bad">Blocked</Chip>}</td>
                          <td className="py-1"><span className="font-mono text-2xs text-fg-3">{r.reason_code}</span> {r.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : <p className="py-1 text-xs">Passed all {mine.length} rules.</p>} />
            );
          })}
        </tbody>
      </Table>
    </Card>
  );
}

export default function DecisionAudit() {
  const { id = "" } = useParams();
  const { can } = useSession();
  const { data, error, loading, reload } = useApi<Data>(`/decisions/${id}`, [id]);
  const [open, setOpen] = useState(false);
  const [treat, setTreat] = useState("");
  const [reason, setReason] = useState("");
  const { run, busy } = useAction();
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading || !data) return <Spinner label="Loading decision" />;
  const d = data.decision;
  const m = data.metadata;
  const headline = d.group === "Control" ? { tone: "neutral" as const, title: "Control holdout", body: "This customer is in the randomised comparison group and received business-as-usual treatment only." }
    : d.review_status === "cancelled" ? { tone: "neutral" as const, title: `Cancelled before review: ${d.treatment}`, body: data.exclusion_reason ?? "Withdrawn before anything was sent." }
    : !d.treatment && !d.overridden ? { tone: "warn" as const, title: "No treatment allowed", body: data.explanation }
    : d.review_status === "pending" ? { tone: "warn" as const, title: `Held for human review: ${d.treatment}`, body: `${d.review_reason ?? "Needs a person's approval"}. Nothing is sent until a strategy analyst approves it.` }
    : d.overridden ? { tone: "warn" as const, title: `Overridden by a person: ${data.original_treatment} → ${d.treatment ?? "no treatment"}`, body: data.override_reason ?? "" }
    : d.review_policy === "human_review" ? { tone: "good" as const, title: `Approved by a person: ${d.treatment}`, body: `Selected by the model, approved before sending.` }
    : { tone: "info" as const, title: `Executed automatically: ${d.treatment}`, body: "A communication treatment. Policy allows these to send without review, inside the contact rules." };

  return (
    <>
      <PageHeader title="Decision audit" subtitle={`${d.decision_id} · ${d.strategy} · ${d.customer}${d.origin === "mcp" ? " · asked by Nova over MCP" : ""}`}
        crumbs={[{ label: "Decisions", to: "/decisions" }, { label: d.decision_id }]}
        actions={<>
          <Link to={`/journeys/${d.customer_id}`}><Button variant="secondary" icon={<ArrowLeft className="h-3.5 w-3.5" />}>Customer</Button></Link>
          {can("override_decisions") && d.group === "Treatment" && (
            <Button variant="secondary" icon={<SlidersHorizontal className="h-3.5 w-3.5" />} onClick={() => setOpen(true)}>Override decision</Button>
          )}
        </>} />
      <Page>
        <Banner tone={headline.tone} title={headline.title}>
          {headline.body}{d.selection_probability !== null && <> Selection probability <span className="num font-medium">{pct(d.selection_probability, 0)}</span>.</>}
          {" "}Decision time {Number(m.latency_ms).toFixed(0)} ms · model {m.model} · strategy v{m.strategy_version}.
        </Banner>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0 space-y-4">
            <DecisionTree snapshot={data.snapshot} ranking={data.ranking} evaluations={data.evaluations} group={d.group}
              strategy={d.strategy} campaignId={d.campaign_id} treatment={d.treatment} reviewPolicy={d.review_policy}
              reviewStatus={d.review_status} reviewReason={d.review_reason} outcome={d.outcome} amount={d.amount} />
            <TodayAndHistory snapshot={data.snapshot} ranking={data.ranking} treatment={d.treatment}
              earlier={data.history.filter((h) => !h.current && h.decided_at < d.decided_at).length} />
            <Card title="Decision trace" flush>
              <Table>
                <thead><tr><Th w="32px">#</Th><Th>Stage</Th><Th>Agent</Th><Th>Result</Th><Th>Finding</Th></tr></thead>
                <tbody>
                  {data.trace.map((t, i) => (
                    <Tr key={i}>
                      <Td className="num text-xs text-fg-3">{i + 1}</Td>
                      <Td className="whitespace-nowrap font-medium">{t.step}</Td>
                      <Td className="whitespace-nowrap text-xs text-fg-2">{t.agent}</Td>
                      <Td>{t.ok ? <StatusChip status="Active" label="Passed" /> : <Chip tone="bad">Failed</Chip>}</Td>
                      <Td className="text-xs leading-5 text-fg-2">{t.detail}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </Card>
            {data.evaluations.length > 0 && <RuleResults rows={data.evaluations} />}
            {data.ranking.length > 0 && (
              <Card title="Thompson sampling draw" flush>
                <Table>
                  <thead><tr><Th>Treatment</Th><Th align="right">Belief</Th><Th align="right">Draw</Th><Th align="right">Fit ×</Th><Th align="right">Score</Th><Th align="right">P(select)</Th><Th>Fit reasons</Th></tr></thead>
                  <tbody>
                    {data.ranking.map((r, i) => (
                      <Tr key={r.code} className={i === 0 ? "bg-primary-50/40" : undefined}>
                        <Td><span className="flex items-center gap-1.5"><span className={i === 0 ? "font-semibold" : ""}>{r.name}</span>{i === 0 && <span className="text-2xs text-fg-3">Chosen</span>}</span></Td>
                        <Td align="right">{pct(r.belief, 0)}</Td><Td align="right">{r.base_sample.toFixed(3)}</Td><Td align="right">{r.fit.toFixed(2)}</Td>
                        <Td align="right" className="font-semibold">{r.score.toFixed(3)}</Td><Td align="right">{pct(r.selection_probability ?? null, 0)}</Td>
                        <Td className="text-xs text-fg-3">{r.fit_reasons?.join(" · ") || "—"}</Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              </Card>
            )}
          </div>

          <div className="space-y-4">
            <Card title="Past recommendations" flush>
              <ul className="divide-y divide-line">
                {data.history.map((h) => (
                  <li key={h.decision_id} className={clsx("px-4 py-2 text-xs", h.current && "bg-surface-hover")}>
                    <div className="flex items-center justify-between gap-2">
                      {h.current ? <span className="font-mono font-medium">{h.decision_id} <span className="font-sans text-2xs font-normal text-fg-3">(this one)</span></span>
                        : <Link to={`/decisions/${h.decision_id}`} className="font-mono text-primary-500 hover:underline">{h.decision_id}</Link>}
                      <span className="text-2xs text-fg-3">{dateTime(h.decided_at)}</span>
                    </div>
                    <p className="mt-0.5 text-fg">{h.group === "Control" ? "Control: business as usual" : h.treatment ?? "No treatment allowed"}</p>
                    <p className="text-2xs text-fg-3">{h.campaign_id}{h.strategy ? ` · ${h.strategy}` : ""} · {h.review_status !== "n/a" ? `${h.review_status} · ` : ""}{h.outcome ?? "in window"}{h.amount ? ` ${money(h.amount)}` : ""}</p>
                  </li>
                ))}
              </ul>
            </Card>
            <Card title="Decision factors">
              <BarList rows={data.factors.map((f) => ({ label: f.factor, value: f.points, sub: `of ${f.max_points}` }))} format={(v) => (v ?? 0).toFixed(1)} max={30} />
              <p className="mt-3 border-t border-line pt-2 text-xs text-fg-2">Self-cure likelihood <span className="num font-semibold text-fg">{data.self_cure}</span> → {SEGMENT_LABEL[String(data.snapshot.segment)]}</p>
            </Card>
            <Card title="Decision metadata">
              <KV items={[
                { label: "Decision ID", value: <span className="font-mono">{m.decision_id}</span> },
                { label: "Requested by", value: m.origin === "mcp" ? "Nova agent (MCP)" : "Strategy wave" },
                { label: "Timestamp", value: dateTime(String(m.timestamp)) },
                { label: "Model", value: m.model },
                { label: "Strategy", value: <Link className="text-primary-500 hover:underline" to={`/strategies/${m.strategy}`}>{m.strategy} v{m.strategy_version}</Link> },
                { label: "Segment", value: `${m.risk_band} risk · ${SEGMENT_LABEL[String(m.segment)]}` },
                { label: "Group", value: <StatusChip status={d.group} /> },
                { label: "Review", value: d.review_policy === "auto" ? "Not required" : <StatusChip status={d.review_status} /> },
                { label: "Outcome", value: <StatusChip status={d.outcome ?? "In window"} /> },
                { label: "Amount", value: d.amount ? money(d.amount) : "—" },
              ]} />
            </Card>
            {data.context && (
              <Card title="Context received" subtitle="Frozen with the decision, never updated">
                <KV items={[
                  { label: "Contract", value: data.context.contract_version },
                  { label: "Request ID", value: <span className="font-mono">{data.context.request_id ?? "—"}</span> },
                  { label: "Data as of", value: data.context.as_of ? dateTime(data.context.as_of) : "Not supplied" },
                  { label: "Feature set", value: data.context.feature_set_version },
                  { label: "Source", value: [data.context.source_lineage.source, data.context.source_lineage.source_system].filter(Boolean).join(" · ") },
                ]} />
                {Object.keys(data.context.staleness).length > 0 && (
                  <ul className="mt-3 space-y-0.5 border-t border-line pt-2 text-xs">
                    <li className="text-2xs text-fg-3">Freshness limits are compliance placeholders, not approved requirements.</li>
                    {Object.entries(data.context.staleness).map(([k, v]) => (
                      <li key={k} className="flex justify-between gap-2"><span className="text-fg-2">{k.replace("_", " ")}</span>
                        <span className={clsx(v.status !== "fresh" && v.enforced && "font-medium text-bad")}>
                          {v.status}{v.age_hours !== null ? ` · ${v.age_hours}h (placeholder limit ${v.sla_hours}h)` : ""}{v.status !== "fresh" && !v.enforced ? " · not enforced" : ""}</span></li>
                    ))}
                  </ul>
                )}
                {[["Assumed by CARE", data.context.assumed], ["Ignored (not in the contract)", data.context.ignored_fields],
                  ["Aliases used", data.context.aliases_used], ["Stored, not used to decide", data.context.lineage_only]]
                  .filter(([, v]) => (v as string[]).length > 0).map(([label, v]) => (
                    <div key={label as string} className="mt-3 border-t border-line pt-2 text-xs">
                      <p className="label mb-1">{label as string}</p>
                      <p className="leading-5 text-fg-2">{(v as string[]).join(" · ")}</p>
                    </div>
                  ))}
              </Card>
            )}
            {data.nudges.length > 0 && (
              <Card title="Messages from this decision">
                <ul className="space-y-1.5">
                  {data.nudges.map((n) => (
                    <li key={n.nudge_id} className="flex items-center justify-between gap-2 text-xs">
                      <Link to={`/nudges/${n.nudge_id}`} className="font-mono text-primary-500 hover:underline">{n.nudge_id}</Link>
                      <span className="text-fg-3">{n.escalation ? "Escalation" : `Touch ${n.touch}`} · {n.channel}</span>
                      <StatusChip status={n.status} />
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
        </div>
      </Page>
      <Drawer open={open} onClose={() => setOpen(false)} title={`Override ${d.decision_id}`} subtitle={`${d.customer} · currently ${d.treatment ?? "no treatment"}`} width="max-w-md"
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="primary" disabled={reason.trim().length < 5} loading={busy === "ov"}
            onClick={() => run("ov", () => api.post(`/decisions/${d.decision_id}/override`, { treatment_code: treat || null, reason }), "Override recorded.")
              .then((r) => { if (r) { setOpen(false); setReason(""); reload(); } })}>Record override</Button></>}>
        <div className="space-y-3">
          <Banner tone="warn">An override is a human decision. It is logged with your name and reason, and it stops the model learning from this customer's outcome.</Banner>
          <Field label="Replace with">
            <Select value={treat} onChange={setTreat} options={[{ value: "", label: "No treatment (hold)" }, ...data.ranking.map((r) => ({ value: r.code, label: r.name }))]} />
          </Field>
          <Field label="Reason" required><textarea rows={4} value={reason} onChange={(e) => setReason(e.target.value)} className={`${inputCls} h-auto py-2`} placeholder="e.g. Customer called in and agreed a plan with an agent" /></Field>
        </div>
      </Drawer>
    </>
  );
}


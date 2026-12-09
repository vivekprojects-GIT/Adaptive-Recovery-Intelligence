import { ArrowRight, Inbox } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { api, type Cohort, type HandoffRow, type Treatment } from "../../lib/api";
import { ago, cohortName, dateTime, money, num, pct, pp, SEGMENT_COLOR, SEGMENT_LABEL, SEGMENTS } from "../../lib/format";
import { useApi, useSession } from "../../lib/session";
import { BarList } from "../../ui/charts";
import { SegmentChip } from "../../ui/domain";
import { Button, Card, Chip, ErrorState, ExpandTr, Kpi, Page, PageHeader, Spinner, StatusChip, Table, Td, Th, Tr, useAction } from "../../ui/ui";

const TRIGGER: Record<string, { label: string; tone: "neutral" | "info" }> = {
  initial: { label: "Initial load", tone: "neutral" },
  manual: { label: "Requested", tone: "info" },
  auto: { label: "Automatic", tone: "neutral" },
};

interface CohortHealth { cohort_id: string; in_strategy: number; states: Record<string, number>;
  recovery_rate: number | null; control_rate: number | null; uplift: number | null; recovered: number }
interface Health { cohorts: CohortHealth[]; pipeline: Record<string, number>; not_in_strategy: number; customers: number }

const PIPELINE = ["Resolved", "Accepted", "Engaged", "Responding", "In window", "Pending review", "Unresponsive", "Escalated", "Suppressed", "Holdout"];

/** The intervention point: what the client hands over, and the playbook CARE can use on it. */
export default function Cohorts() {
  const { can, refresh } = useSession();
  const cohorts = useApi<Cohort[]>("/cohorts");
  const treatments = useApi<Treatment[]>("/treatments");
  const handoffs = useApi<{ handoffs: HandoffRow[]; auto: boolean; next_sizes: Record<string, number> }>("/handoffs");
  const health = useApi<Health>("/portfolio-health").data;
  const { run, busy } = useAction();
  const navigate = useNavigate();
  if (cohorts.error) return <ErrorState message={cohorts.error} onRetry={cohorts.reload} />;
  if (!cohorts.data || !treatments.data) return <Spinner />;
  const action = cohorts.data[0]?.segment_action ?? {};
  const active = treatments.data.filter((t) => t.status === "Active");
  const ids = cohorts.data.map((c) => c.cohort_id);
  const healthOf = (id: string) => health?.cohorts.find((h) => h.cohort_id === id);
  const inStrategy = health ? health.customers - health.not_in_strategy : 0;
  const resolved = health ? (health.pipeline.Resolved ?? 0) + (health.pipeline.Accepted ?? 0) : 0;
  const receive = () => run("handoff", () => api.post<HandoffRow>("/handoffs"),
    (r) => `Handoff #${r.handoff} received: ${num(r.total)} new accounts.`)
    .then((r) => { if (r) { cohorts.reload(); handoffs.reload(); refresh(); } });

  return (
    <>
      <PageHeader title="Cohorts and handoffs"
 subtitle="From Meridian Valley Bank's collections system"
        actions={can("launch_strategy") && <Button icon={<Inbox className="h-4 w-4" />} loading={busy === "handoff"} onClick={receive}>Receive next handoff</Button>} />
      <Page>
        {health && (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Kpi label="Accounts handed over" metric="accounts_imported" value={num(health.customers)} sub={`${cohorts.data.length} cohorts`} />
            <Kpi label="In a strategy" value={num(inStrategy)} sub={`${pct(inStrategy / Math.max(1, health.customers), 0)} of the book`} progress={inStrategy / Math.max(1, health.customers)} />
            <Kpi label="Resolved or on a plan" value={num(resolved)} tone="good" sub={`${pct(resolved / Math.max(1, inStrategy), 0)} of those in a strategy`} />
            <Kpi label="Needing attention" value={num((health.pipeline.Unresponsive ?? 0) + (health.pipeline.Escalated ?? 0))} tone="warn" sub="unresponsive or escalated" />
          </div>
        )}
        <Card title="Cohorts" flush>
          <Table>
            <thead><tr><Th>Cohort</Th><Th align="right">Accounts</Th><Th align="right">In a strategy</Th><Th align="right">Balance</Th>
              <Th align="right">Paid, treated</Th><Th align="right">Paid, control</Th><Th align="right">Uplift</Th><Th align="right">Recovered</Th><Th w="18%">Fit group mix</Th></tr></thead>
            <tbody>
              {cohorts.data.map((c) => {
                const total = Object.values(c.segments).reduce((a, b) => a + b, 0) || 1;
                const h = healthOf(c.cohort_id);
                return (
                  <ExpandTr key={c.cohort_id} cols={9}
                    cells={[
                      <span key="c0" className="whitespace-nowrap"><span className="font-medium">{c.name}</span>
                        <span className="block text-2xs text-fg-3">{c.risk_band} risk</span></span>,
                      <span key="c3" className="num block text-right">{num(c.customers)}</span>,
                      <span key="c3b" className="num block text-right">{h ? num(h.in_strategy) : "—"}</span>,
                      <span key="c4" className="num block text-right">{money(c.balance, true)}</span>,
                      <span key="c4b" className="num block text-right">{pct(h?.recovery_rate ?? null, 0)}</span>,
                      <span key="c4c" className="num block text-right">{pct(h?.control_rate ?? null, 0)}</span>,
                      <span key="c4d" className="num block text-right font-medium">{pp(h?.uplift ?? null)}</span>,
                      <span key="c4e" className="num block text-right">{money(h?.recovered ?? null, true)}</span>,
                      <div key="c5" className="flex h-2 min-w-[120px] gap-0.5 overflow-hidden rounded-sm">
                        {SEGMENTS.map((g) => c.segments[g] ? (
                          <div key={g} title={`${SEGMENT_LABEL[g]}: ${c.segments[g]}`} style={{ width: `${(c.segments[g] / total) * 100}%`,
                            background: SEGMENT_COLOR[g] }} />) : null)}
                      </div>,
                    ]}
                    details={<div className="grid gap-4 pt-1 md:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
                      <ul className="space-y-1">
                        {SEGMENTS.map((g) => (
                          <li key={g} className="flex items-center justify-between text-xs">
                            <span className="flex items-center gap-1.5"><span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: SEGMENT_COLOR[g] }} /><SegmentChip segment={g} /></span>
                            <span className="num text-fg-2">{c.segments[g] ?? 0} · {pct((c.segments[g] ?? 0) / total, 0)}</span>
                          </li>
                        ))}
                      </ul>
                      <div className="text-xs leading-5">
                        <p>{c.description}</p>
                        <p className="text-fg-2">Expected payment: {c.expected_payment}</p>
                        {h && Object.keys(h.states).length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
                            {Object.entries(h.states).sort((a, b) => b[1] - a[1]).map(([s, n]) => <StatusChip key={s} status={s} label={`${s} ${n}`} />)}
                          </div>
                        )}
                        <button type="button" onClick={() => navigate(`/customers?q=&view=all`)} className="mt-1.5 inline-flex items-center gap-1 font-medium text-primary-500 hover:underline">
                          View customers <ArrowRight className="h-3 w-3" /></button>
                      </div>
                    </div>} />
                );
              })}
            </tbody>
          </Table>
        </Card>

        <div className={health ? "grid gap-4 xl:grid-cols-[1fr_1.4fr]" : undefined}>
          {health && (
            <Card title="Pipeline status">
              <BarList rows={PIPELINE.filter((p) => health.pipeline[p]).map((p) => ({ label: p, value: health.pipeline[p] }))} format={(v) => num(v ?? 0)} />
            </Card>
          )}
          <Card title="What each fit group gets" flush>
            <Table>
              <thead><tr><Th>Fit group</Th><Th>Quadrant (provisional)</Th><Th>Default handling</Th></tr></thead>
              <tbody>
                {SEGMENTS.map((g) => (
                  <Tr key={g}><Td className="font-medium">{SEGMENT_LABEL[g]}</Td><Td className="text-fg-2">{g}</Td><Td className="text-fg-2">{action[g]}</Td></Tr>
                ))}
              </tbody>
            </Table>
          </Card>
        </div>

        <Card title="Handoff history" flush
          actions={handoffs.data && <Chip tone={handoffs.data.auto ? "good" : "neutral"}>Automatic {handoffs.data.auto ? "on" : "off"}</Chip>}>
          <Table maxHeight="320px">
            <thead><tr><Th>Handoff</Th><Th>Received</Th><Th>Triggered by</Th><Th>Trigger</Th><Th align="right">Accounts</Th>
              {ids.map((id) => <Th key={id} align="right">{cohortName(id)}</Th>)}</tr></thead>
            <tbody>
              {(handoffs.data?.handoffs ?? []).map((h) => (
                <Tr key={h.handoff_id}>
                  <Td mono>#{h.handoff_id}</Td>
                  <Td className="text-xs text-fg-2" ><span title={dateTime(h.at ?? null)}>{ago(h.at ?? null)}</span></Td>
                  <Td className="text-fg-2">{h.by}</Td>
                  <Td><Chip tone={TRIGGER[h.trigger]?.tone ?? "neutral"}>{TRIGGER[h.trigger]?.label ?? h.trigger}</Chip></Td>
                  <Td align="right" className="font-medium">{num(h.total)}</Td>
                  {ids.map((id) => <Td key={id} align="right" className="text-fg-2">{num(h.counts[id] ?? 0)}</Td>)}
                </Tr>
              ))}
            </tbody>
          </Table>
        </Card>

        <Card title="Treatment playbook" subtitle={`${active.length} active treatments, ${active.filter((t) => t.human_review).length} needing human approval. Strategies can only choose from these.`}
          actions={<Button size="sm" onClick={() => navigate("/treatments")}>Open playbook <ArrowRight className="h-3.5 w-3.5" /></Button>}>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {active.map((t) => <Chip key={t.code} tone="info">{t.code} · {t.name}</Chip>)}
          </div>
        </Card>
      </Page>
    </>
  );
}

import { type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";

import { dateTime, pct, timeOnly } from "../../lib/format";
import { useApi } from "../../lib/session";
import { Banner, Card, Chip, ErrorState, KV, Page, PageHeader, Spinner, StatusChip, Table, Td, Th, Tr } from "../../ui/ui";

interface Data {
  nudge: { nudge_id: string; decision_id: string; campaign_id: string; customer_id: number; customer: string; channel: string;
    treatment_code: string; status: string; touch: number; escalation: boolean; manual: boolean; scheduled_at: string;
    sent_at: string | null; failure_reason: string | null; content: string };
  pipeline: { stage: string; at: string; detail: string; ok: boolean }[];
  reasoning: { summary: string; fit_reasons: string[]; ranking: { code: string; name: string; belief: number; base_sample: number; fit: number; score: number; selection_probability?: number }[] };
  engagement: { events: { event: string; at: string }[]; opened: boolean; clicked: boolean; form_completed: boolean; time_to_click_min: number | null };
  violations: { violation_id: string; rule: string; severity: string; status: string }[];
}

export default function NudgeDetail() {
  const { id = "" } = useParams();
  const { data, error, loading, reload } = useApi<Data>(`/nudges/${id}`, [id]);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading || !data) return <Spinner />;
  const n = data.nudge;
  return (
    <>
      <PageHeader title="Nudge detail" subtitle={`${n.nudge_id} · ${n.customer} · ${n.campaign_id}`}
        crumbs={[{ label: "Messages", to: "/decisions?tab=nudges" }, { label: n.nudge_id }]}
        actions={<Link to={`/journeys/${n.customer_id}`} className="text-[13px] font-medium text-primary-500 hover:underline">Customer journey</Link>} />
      <Page>
        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-4">
          {([["Channel", n.channel], ["Status", <StatusChip status={n.status} />],
            ["Delivery time", n.sent_at ? timeOnly(n.sent_at) : "—"],
            ["Touch", n.escalation ? "Escalation" : n.manual ? "Manual" : `#${n.touch}`]] as [string, ReactNode][]).map(([k, v]) => (
            <div key={k} className="bg-surface px-4 py-2.5"><dt className="text-2xs text-fg-3">{k}</dt><dd className="mt-0.5 text-[13px] font-medium">{v}</dd></div>
          ))}
        </dl>
        {data.violations.length > 0 && (
          <Banner tone="bad" title="This message breached policy">
            {data.violations.map((v) => `${v.violation_id}: ${v.rule} (${v.severity}, ${v.status})`).join(" · ")}
          </Banner>
        )}
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 space-y-4">
            <Card title="Delivery pipeline" flush>
              <Table>
                <thead><tr><Th>Stage</Th><Th>Result</Th><Th>Detail</Th><Th>Time</Th></tr></thead>
                <tbody>
                  {data.pipeline.map((s, i) => (
                    <Tr key={i}>
                      <Td className="whitespace-nowrap font-medium">{s.stage}</Td>
                      <Td>{s.ok ? <StatusChip status="Active" label="Passed" /> : <Chip tone="bad">Failed</Chip>}</Td>
                      <Td className="text-xs leading-5 text-fg-2">{s.detail}</Td>
                      <Td className="num whitespace-nowrap text-xs text-fg-3">{dateTime(s.at)}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </Card>
            <Card title="Message content" subtitle={n.manual ? "Typed by a strategy analyst (not an approved template)" : "Approved template"}>
              <p className="max-w-md rounded-md border border-line bg-surface-sunken px-3 py-2.5 text-[13px] leading-5">{n.content}</p>
            </Card>
          </div>
          <div className="space-y-4">
            <Card title="Why this channel">
              <p className="text-xs leading-5 text-fg">{data.reasoning.summary}</p>
              {data.reasoning.fit_reasons.length > 0 && (
                <ul className="mt-2 list-disc space-y-0.5 pl-4 text-xs text-fg-2">{data.reasoning.fit_reasons.map((r) => <li key={r}>{r}</li>)}</ul>
              )}
              {data.reasoning.ranking.length > 0 && (
                <div className="mt-3 border-t border-line pt-3">
                  <p className="label mb-1.5">Scores this decision drew</p>
                  {data.reasoning.ranking.map((r) => (
                    <div key={r.code} className="flex items-center justify-between gap-2 py-0.5 text-xs">
                      <span className={r.code === n.treatment_code ? "font-semibold" : "text-fg-2"}>{r.name}</span>
                      <span className="num text-fg-3">{r.score.toFixed(2)} · chosen {pct(r.selection_probability ?? null, 0)}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
            <Card title="Engagement">
              <KV items={[
                { label: "Opened", value: data.engagement.opened ? "Yes" : "No" },
                { label: "Link clicked", value: data.engagement.clicked ? "Yes" : "No" },
                { label: "Time to click", value: data.engagement.time_to_click_min !== null ? `${data.engagement.time_to_click_min} min` : "—" },
                { label: "Form completed", value: data.engagement.form_completed ? "Yes" : "No" },
              ]} />
              {data.engagement.events.length > 0 && (
                <p className="mt-2 text-2xs leading-4 text-fg-3">{data.engagement.events.map((e) => `${e.event} ${timeOnly(e.at)}`).join(" · ")}</p>
              )}
            </Card>
            <Card title="Links">
              <KV items={[
                { label: "Decision", value: <Link className="font-mono text-primary-500 hover:underline" to={`/decisions/${n.decision_id}`}>{n.decision_id}</Link> },
                { label: "Strategy", value: <Link className="text-primary-500 hover:underline" to={`/strategies/${n.campaign_id}`}>{n.campaign_id}</Link> },
              ]} />
            </Card>
          </div>
        </div>
      </Page>
    </>
  );
}

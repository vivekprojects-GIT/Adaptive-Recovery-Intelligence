import { type ReactNode, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import type { Strategy, Treatment } from "../../lib/api";
import { ago, cohortName, money, num, pct } from "../../lib/format";
import { useApi, useSession } from "../../lib/session";
import { StrategyActions } from "../../ui/domain";
import { Banner, Button, Card, Empty, ErrorState, ExpandTr, Page, PageHeader, Spinner, StatusChip, Table, Tabs, Td, Th, Tr } from "../../ui/ui";
import { TreatmentReview } from "../shared/Treatments";
import { FIELD_LABEL, REQUEST_LABEL } from "../shared/treatmentLabels";

const Facts = ({ items }: { items: [string, ReactNode][] }) => (
  <dl className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
    {items.map(([k, v]) => (
      <div key={k} className="flex min-w-0 items-baseline gap-3 text-xs">
        <dt className="w-36 shrink-0 text-fg-3">{k}</dt><dd className="min-w-0 text-fg">{v}</dd>
      </div>
    ))}
  </dl>
);

type Tab = "strategies" | "treatments";

export default function Approvals() {
  const { refresh, can } = useSession();
  const [params, setParams] = useSearchParams();
  const { data, error, loading, reload } = useApi<Strategy[]>("/strategies?scope=all&status=In review");
  const tl = useApi<Treatment[]>("/treatments");
  const treatments = tl.data;
  const [reviewing, setReviewing] = useState<Treatment | null>(null);
  const canTreat = can("approve_treatments");
  const tab: Tab = canTreat && params.get("tab") === "treatments" ? "treatments" : "strategies";
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading || !data) return <Spinner />;
  const waiting = (treatments ?? []).filter((t) => t.review)
    .sort((a, b) => (a.submitted_at ?? "").localeCompare(b.submitted_at ?? ""));
  return (
    <>
      <PageHeader title="Approvals" />
      {canTreat && (
        <div className="bg-surface px-6"><Tabs<Tab> active={tab} onChange={(t) => setParams(t === "treatments" ? { tab: t } : {})} tabs={[
          { id: "strategies", label: "Strategies", count: data.length },
          { id: "treatments", label: "Treatments", count: waiting.length },
        ]} /></div>
      )}
      <Page>
        <Banner tone="info">You can't approve anything you submitted yourself.</Banner>
        {tab === "treatments" ? (
          <Card flush>
            <Table>
              <thead><tr><Th>Treatment</Th><Th>Request</Th><Th>Submitted by</Th><Th>Submitted</Th><Th>Live strategies</Th><Th align="right">Actions</Th></tr></thead>
              <tbody>
                {waiting.map((t) => (
                  <Tr key={t.code} onClick={() => setReviewing(t)}>
                    <Td>
                      <span className="block font-medium">{t.pending_change?.name ?? t.name}</span>
                      <span className="block text-2xs text-fg-3"><span className="font-mono">{t.code}</span> · {t.kind} · {t.channel}</span>
                    </Td>
                    <Td className="text-xs">
                      {REQUEST_LABEL[t.review!]}
                      {t.pending_change && <span className="block text-2xs text-fg-3">{t.pending_change.changed.map((k) => FIELD_LABEL[k] ?? k).join(", ")}</span>}
                    </Td>
                    <Td className="text-xs">{t.submitted_by ?? "—"}</Td>
                    <Td className="whitespace-nowrap text-xs text-fg-3">{ago(t.submitted_at)}</Td>
                    <Td className="text-xs">{t.usage.live_strategies || <span className="text-fg-3">None</span>}</Td>
                    <Td align="right"><span onClick={(e) => e.stopPropagation()}><Button size="sm" variant="primary" onClick={() => setReviewing(t)}>Review</Button></span></Td>
                  </Tr>
                ))}
                {!waiting.length && <Empty cols={6}>No treatments are waiting for approval.</Empty>}
              </tbody>
            </Table>
          </Card>
        ) : (
        <Card flush>
          <Table>
            <thead><tr><Th>Strategy</Th><Th>Submitted by</Th><Th>Submitted</Th><Th align="right">Control share</Th><Th>Status</Th><Th align="right">Actions</Th></tr></thead>
            <tbody>
              {data.map((s) => (
                <ExpandTr key={s.campaign_id} cols={6}
                  cells={[
                    <span className="min-w-0">
                      <span className="block font-medium">{s.name}</span>
                      <span className="block text-2xs text-fg-3">
                        <span className="font-mono">{s.campaign_id}</span> · v{s.version}{s.source !== "manual" ? ` · ${s.source.replace("_", " ")}` : ""}
                      </span>
                    </span>,
                    <span className="text-xs">{s.owner}</span>,
                    <span className="whitespace-nowrap text-xs text-fg-3">{ago(s.submitted_at)}</span>,
                    <span className="num block text-right">{pct(s.control_pct, 0)}</span>,
                    <StatusChip status={s.status} />,
                    <div onClick={(e) => e.stopPropagation()}><StrategyActions s={s} compact onChange={() => { reload(); refresh(); }} /></div>,
                  ]}
                  details={
                    <div className="space-y-2.5 pt-1">
                      {s.description && <p className="text-xs leading-5 text-fg">{s.description}</p>}
                      <Facts items={[
                        ["Audience", `${s.target_cohorts.map(cohortName).join(", ")} · Likely responsive (Propensity Router)`],
                        ["Cadence", `Every ${s.cadence_days}d · max ${s.max_touches} · ${s.tone}`],
                        ["Balance", `${s.min_balance !== null ? money(s.min_balance) : "any"} – ${s.max_balance !== null ? money(s.max_balance) : "any"}`],
                        ["Second try", s.escalate_to ? `Always ${s.escalate_to}` : "The engine picks"],
                        ["Treatments", s.treatments.map((t) => t.name).join(", ")],
                        ["Needs human review", s.treatment_codes.map((c) => treatments?.find((t) => t.code === c)).filter((t) => t?.human_review).map((t) => t!.name).join(", ") || "None"],
                        ["Target and window", `${pct(s.recovery_target, 0)} in ${s.evaluation_days} days · waves of ${num(s.wave_size)}`],
                      ]} />
                      <Link to={`/strategies/${s.campaign_id}`} className="inline-block text-xs font-medium text-primary-500 hover:underline">Open strategy</Link>
                    </div>
                  } />
              ))}
              {!data.length && <Empty cols={6}>No strategies are waiting for approval.</Empty>}
            </tbody>
          </Table>
        </Card>
        )}
      </Page>
      {reviewing && <TreatmentReview t={reviewing} onClose={() => setReviewing(null)} onDone={tl.reload} />}
    </>
  );
}

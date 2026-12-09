import { RotateCcw, Search, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";

import type { DecisionRow } from "../../lib/api";
import { dateTime, money, pct } from "../../lib/format";
import { useApi } from "../../lib/session";
import { Button, Card, Chip, Empty, ErrorState, ExpandTr, Page, PageHeader, Pager, Select, Spinner, StatusChip, Table, Tabs, Th, inputCls } from "../../ui/ui";
import { ActivityFeed } from "./Activity";
import { NudgeList } from "./Nudges";

/** Why the row ended where it did, in one line, from the fields the list already carries. */
function reasonFor(d: DecisionRow): string {
  if (d.group === "Control") return "Control group: kept on business as usual so the strategy can be measured.";
  if (d.review_status === "cancelled") return "Cancelled before review. Nothing was sent.";
  if (!d.treatment && !d.overridden) return "No treatment allowed. The decision audit shows which rules blocked each one.";
  if (d.review_status === "pending") return `Held for review: ${d.review_reason ?? "needs a person's approval"}. Nothing is sent until it is approved.`;
  if (d.overridden) return "Overridden by a person. The model does not learn from this outcome.";
  if (d.review_policy === "human_review") return `Reviewed by a person: ${d.review_status}.`;
  return "Sent automatically, inside the contact rules.";
}

const Facts = ({ items }: { items: [string, ReactNode][] }) => (
  <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-4">
    {items.map(([k, v]) => (
      <div key={k} className="min-w-0"><dt className="text-2xs text-fg-3">{k}</dt><dd className="truncate text-xs text-fg">{v}</dd></div>
    ))}
  </dl>
);

type Tab = "decisions" | "nudges" | "activity";

/** Decisions, the messages they sent, and one feed of both with payments. */
export default function Decisions() {
  const [params, setParams] = useSearchParams();
  const raw = params.get("tab");
  const tab: Tab = raw === "nudges" || raw === "activity" ? raw : "decisions";
  const campaign = params.get("campaign") ?? "";
  const clearCampaign = () => { const n = new URLSearchParams(params); n.delete("campaign"); n.delete("page"); setParams(n); };
  return (
    <>
      <PageHeader title="Decisions"
        meta={tab === "decisions" && campaign ? (
          <Chip tone="primary">Strategy {campaign}
            <button type="button" aria-label="Remove strategy filter" className="ml-1 inline-flex" onClick={clearCampaign}><X className="h-3 w-3" /></button>
          </Chip>) : undefined} />
      <div className="bg-surface px-6">
        <Tabs<Tab> active={tab} onChange={(t) => setParams(t === "decisions" ? {} : { tab: t })}
          tabs={[{ id: "decisions", label: "Decisions" }, { id: "nudges", label: "Messages" }, { id: "activity", label: "Activity" }]} />
      </div>
      <Page>
        {tab === "nudges" ? <NudgeList /> : tab === "activity" ? <ActivityFeed /> : <DecisionList />}
      </Page>
    </>
  );
}

function DecisionList() {
  const [params, setParams] = useSearchParams();
  const group = params.get("group") ?? "";
  const review = params.get("review") ?? "";
  const campaign = params.get("campaign") ?? "";
  const card = params.get("card") ?? "";
  const page = Number(params.get("page") ?? 1);
  const [q, setQ] = useState(params.get("q") ?? "");
  const path = `/decisions?group=${group}&review=${review}&campaign=${campaign}&q=${encodeURIComponent(params.get("q") ?? "")}&product=${encodeURIComponent(card)}&page=${page}&page_size=25`;
  const { data, error, loading, reload } = useApi<{ total: number; rows: DecisionRow[]; products: { product: string; decisions: number }[] }>(path, [path]);
  const set = (k: string, v: string) => { const n = new URLSearchParams(params); v ? n.set(k, v) : n.delete(k); if (k !== "page") n.delete("page"); setParams(n); };
  if (error) return <ErrorState message={error} onRetry={reload} />;
  return (
    <>
        <Card flush>
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
            <form className="relative w-64" onSubmit={(e) => { e.preventDefault(); set("q", q); }}>
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-3" />
              <input id="decision-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Decision or account number" className={`${inputCls} h-8 pl-8`} />
            </form>
            <Select className="w-44 [&_select]:h-8" value={group} onChange={(v) => set("group", v)}
              options={[{ value: "", label: "All groups" }, { value: "Treatment", label: "Treatment" }, { value: "Control", label: "Control" }]} />
            <Select className="w-44 [&_select]:h-8" value={review} onChange={(v) => set("review", v)}
              options={[{ value: "", label: "Any review" }, { value: "pending", label: "Waiting for review" }, { value: "approved", label: "Approved" }, { value: "rejected", label: "Rejected" }]} />
            <Select className="w-56 [&_select]:h-8" value={card} onChange={(v) => set("card", v)}
              options={[{ value: "", label: "All card businesses" },
                ...(data?.products ?? []).map((p) => ({ value: p.product, label: `${p.product} (${p.decisions.toLocaleString()})` }))]} />
            {(group || review || card || params.get("q")) && (
              <Button size="sm" variant="ghost" icon={<RotateCcw className="h-3.5 w-3.5" />}
                onClick={() => { const n = new URLSearchParams(params); ["group", "review", "card", "q", "page"].forEach((k) => n.delete(k)); setQ(""); setParams(n); }}>Reset</Button>
            )}
          </div>
          {loading && !data ? <Spinner /> : (
            <Table>
              <thead><tr><Th>Decision</Th><Th>Customer</Th><Th>Strategy</Th><Th>Treatment</Th>
                <Th>Review</Th><Th>Outcome</Th><Th>Decided</Th></tr></thead>
              <tbody>
                {data?.rows.map((d) => (
                  <ExpandTr key={d.decision_id} cols={7}
                    cells={[
                      <span className="flex items-center gap-1.5 font-mono text-xs font-medium">
                        {d.decision_id}{d.origin === "mcp" && <Chip tone="info" title="Asked for by Nova's agent over MCP">Nova</Chip>}
                      </span>,
                      <span className="whitespace-nowrap">{d.customer}<span className="block font-mono text-2xs text-fg-3">{d.account_number}</span></span>,
                      <span className="font-mono text-xs">{d.campaign_id}</span>,
                      d.group === "Control"
                        ? <span className="text-fg-3">Control<span className="block text-2xs">Business as usual</span></span>
                        : <span className="whitespace-nowrap">{d.treatment ?? <span className="text-fg-3">No treatment</span>}
                            {d.overridden && <span className="block text-2xs text-warn">Overridden</span>}</span>,
                      d.review_policy === "auto" ? <span className="text-xs text-fg-3">Automatic</span> : <StatusChip status={d.review_status} />,
                      <span className="flex items-center gap-1.5"><StatusChip status={d.outcome ?? "In window"} />{d.amount ? <span className="num text-xs">{money(d.amount)}</span> : null}</span>,
                      <span className="whitespace-nowrap text-xs text-fg-3">{dateTime(d.decided_at)}</span>,
                    ]}
                    details={
                      <div className="space-y-2.5 pt-1">
                        <p className="text-xs text-fg">{reasonFor(d)}</p>
                        <Facts items={[
                          ["Selection probability", pct(d.selection_probability, 0)],
                          ["Wave", d.wave],
                          ["Card business", d.product],
                          ["Balance", d.balance !== null ? money(d.balance) : "Not reported"],
                          ["Review policy", d.review_policy === "auto" ? "Automatic" : "Human review"],
                          ["Amount paid", d.amount ? money(d.amount) : "None yet"],
                          ["Requested by", d.origin === "mcp" ? "Nova agent (MCP)" : "Strategy wave"],
                          ["Decision time", `${Number(d.latency_ms).toFixed(0)} ms`],
                        ]} />
                        <div className="flex flex-wrap gap-4 text-xs">
                          <Link to={`/decisions/${d.decision_id}`} className="font-medium text-primary-500 hover:underline">Open decision audit</Link>
                          <Link to={`/journeys/${d.customer_id}`} className="text-primary-500 hover:underline">Customer journey</Link>
                        </div>
                      </div>
                    } />
                ))}
                {!data?.rows.length && <Empty cols={7}>No decisions match.</Empty>}
              </tbody>
            </Table>
          )}
          {data && <Pager page={page} pageSize={25} total={data.total} onPage={(p) => set("page", String(p))} />}
        </Card>
    </>
  );
}

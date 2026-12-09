import clsx from "clsx";
import { ArrowRight, RotateCcw, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import { api, type Cohort, type CustomerRow } from "../../lib/api";
import { ROUTE_LABEL, SEGMENTS, SEGMENT_LABEL, ago, dateTime, money } from "../../lib/format";
import { useApi, useSession } from "../../lib/session";
import { SegmentChip } from "../../ui/domain";
import { Button, Card, Empty, ErrorState, Page, PageHeader, Pager, Select, Spinner, StatusChip, Table, Tabs, Td, Th, Tr, inputCls, useAction } from "../../ui/ui";
import AskPortfolio from "./AskPortfolio";

interface Data { total: number; page: number; page_size: number; counts: Record<string, number>; products: { product: string; accounts: number }[]; strategies: { campaign_id: string; name: string }[]; rows: CustomerRow[] }

/** The bank's risk score, coloured only when it needs attention. */
function Risk({ score }: { score: number }) {
  return <span className={clsx("num text-xs font-medium", score >= 75 ? "text-bad" : score >= 50 ? "text-warn" : "text-fg")}>{score.toFixed(0)}</span>;
}

const FILTER = "w-44 [&_select]:h-8";

export default function Customers({ journeys }: { journeys?: boolean }) {
  const [params, setParams] = useSearchParams();
  const view = params.get("view") ?? (journeys ? "in_strategy" : "all");
  const page = Number(params.get("page") ?? 1);
  const [q, setQ] = useState(params.get("q") ?? "");
  useEffect(() => setQ(params.get("q") ?? ""), [params]);
  const card = params.get("card") ?? "";
  const where = params.get("where") ?? "";
  const cohort = params.get("cohort") ?? "";
  const risk = params.get("risk") ?? "";
  const segment = params.get("segment") ?? "";
  const strategy = params.get("strategy") ?? "";
  const enc = encodeURIComponent;
  const path = `/customers?view=${view}&page=${page}&page_size=20&q=${enc(params.get("q") ?? "")}&product=${enc(card)}&where=${enc(where)}`
    + `&cohort=${enc(cohort)}&risk=${enc(risk)}&segment=${enc(segment)}&strategy=${enc(strategy)}`;
  const cohorts = useApi<Cohort[]>("/cohorts").data;
  const { can } = useSession();
  const { run, busy } = useAction();
  const { data, error, loading, reload } = useApi<Data>(path, [path]);
  const navigate = useNavigate();
  const set = (k: string, v: string) => { const n = new URLSearchParams(params); v ? n.set(k, v) : n.delete(k); if (k !== "page") n.delete("page"); setParams(n); };
  if (error) return <ErrorState message={error} onRetry={reload} />;
  const c = data?.counts ?? {};
  const filtered = Boolean(cohort || risk || segment || strategy || card);
  // The filters become the audience of a new draft strategy, as conditions the engine re-applies
  // at every wave. Status tabs and the strategy filter describe current state, not an audience.
  const askConditions: { field: string; op: string; value: unknown }[] = (() => {
    try { return where ? JSON.parse(where) : []; } catch { return []; }
  })();
  const conditions = [
    ...askConditions,
    ...(card ? [{ field: "product", op: "=", value: card }] : []),
    ...(cohort ? [{ field: "cohort_id", op: "=", value: cohort }] : []),
    ...(risk ? [{ field: "client_risk_band", op: "=", value: risk }] : []),
    ...(segment ? [{ field: "segment", op: "=", value: segment }] : []),
  ];
  const audienceName = [
    params.get("ask"), card, cohorts?.find((co) => co.cohort_id === cohort)?.name,
    risk && `${risk} risk`, segment && (SEGMENT_LABEL[segment] ?? segment),
  ].filter(Boolean).join(" · ");
  const targetBlocked = view !== "all" ? "Switch to All: status tabs can't be a strategy audience."
    : strategy ? "Remove the strategy filter: those accounts are already in a strategy." : "";
  const buildStrategy = () => run("target", () => api.post<{ campaign_id: string }>("/strategies", {
    name: audienceName.slice(0, 100),
    description: `Accounts filtered on Customers: ${audienceName}`,
    target_cohorts: cohort ? [cohort] : (cohorts ?? []).map((co) => co.cohort_id),
    target_query: { question: audienceName, conditions },
  }), (r) => `Draft ${r.campaign_id} created for these accounts.`)
    .then((r) => r && navigate(`/builder/${r.campaign_id}`));
  const clear = () => { const n = new URLSearchParams(params); ["cohort", "risk", "segment", "strategy", "card", "page"].forEach((k) => n.delete(k)); setParams(n); };
  type View = "all" | "in_strategy" | "high_risk" | "unresponsive" | "resolved" | "pending";
  return (
    <>
      <PageHeader title={journeys ? "Journeys" : "Customers"} />
      <Page>
        {!journeys && (
          <AskPortfolio question={params.get("ask")}
            onAnswer={(a) => { const n = new URLSearchParams(params); n.set("ask", a.question); n.set("where", JSON.stringify(a.conditions)); n.delete("page"); setParams(n); }}
            onClear={() => { const n = new URLSearchParams(params); n.delete("ask"); n.delete("where"); n.delete("page"); setParams(n); }} />
        )}
        <Card flush>
          <div className="px-4 pt-1">
            <Tabs<View> active={view as View} onChange={(v) => set("view", v)} tabs={[
              ...(journeys ? [] : [{ id: "all" as View, label: "All", count: c.all }]),
              { id: "in_strategy", label: "In a strategy", count: c.in_strategy }, { id: "high_risk", label: "High risk", count: c.high_risk },
              { id: "unresponsive", label: "Unresponsive", count: c.unresponsive }, { id: "resolved", label: "Resolved", count: c.resolved },
              { id: "pending", label: "Pending review", count: c.pending },
            ]} />
          </div>
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
            <form className="relative w-64" onSubmit={(e) => { e.preventDefault(); set("q", q); }}>
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-3" />
              <input id="customer-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or account number" className={`${inputCls} h-8 pl-8`} />
            </form>
            <Select className={FILTER} value={card} onChange={(v) => set("card", v)}
              options={[{ value: "", label: "All card businesses" },
                ...(data?.products ?? []).map((p) => ({ value: p.product, label: `${p.product} (${p.accounts.toLocaleString()})` }))]} />
            <Select className={FILTER} value={cohort} onChange={(v) => set("cohort", v)}
              options={[{ value: "", label: "Any days past due" }, ...(cohorts ?? []).map((co) => ({ value: co.cohort_id, label: co.name }))]} />
            <Select className={FILTER} value={risk} onChange={(v) => set("risk", v)}
              options={[{ value: "", label: "Any client risk" }, ...["Low", "Medium", "High", "Very high"].map((b) => ({ value: b, label: `${b} risk` }))]} />
            <Select className={FILTER} value={segment} onChange={(v) => set("segment", v)}
              options={[{ value: "", label: "Any fit group" }, ...SEGMENTS.map((sg) => ({ value: sg, label: SEGMENT_LABEL[sg] ?? sg }))]} />
            <Select className={FILTER} value={strategy} onChange={(v) => set("strategy", v)}
              options={[{ value: "", label: "Any strategy" }, ...(data?.strategies ?? []).map((st) => ({ value: st.campaign_id, label: `${st.campaign_id} ${st.name}` }))]} />
            {filtered && <Button size="sm" variant="ghost" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={clear}>Reset</Button>}
            {can("create_strategy") && conditions.length > 0 && (
              <span className="ml-auto">
                <Button size="sm" variant="primary" loading={busy === "target"} disabled={Boolean(targetBlocked) || !data?.total}
                  title={targetBlocked || undefined} onClick={() => void buildStrategy()}>
                  Build strategy for {data?.total?.toLocaleString() ?? "…"} accounts <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </span>
            )}
          </div>
          {loading && !data ? <Spinner /> : (
            <Table>
              <thead><tr><Th>Customer</Th><Th>Account</Th><Th align="right">Balance</Th><Th align="right">Past due</Th>
                <Th align="right">Client risk</Th><Th>Fit group</Th><Th>Strategy</Th><Th>Status</Th><Th>Last contact</Th></tr></thead>
              <tbody>
                {data?.rows.map((r) => (
                  <Tr key={r.customer_id} onClick={() => navigate(`/journeys/${r.customer_id}`)}>
                    <Td><span className="block whitespace-nowrap font-medium">{r.name}</span>
                      <span className="block whitespace-nowrap text-2xs text-fg-3">{r.product}</span></Td>
                    <Td mono className="whitespace-nowrap text-xs text-primary-500">{r.account_number}</Td>
                    <Td align="right"><span className="num block">{money(r.balance)}</span><span className="block whitespace-nowrap text-2xs text-fg-3">of {money(r.credit_limit)}</span></Td>
                    <Td align="right"><span className="num block">{money(r.arrears)}</span><span className="block whitespace-nowrap text-2xs text-fg-3">{r.days_past_due} days</span></Td>
                    <Td align="right"><Risk score={r.risk_score} /></Td>
                    <Td><span title={`Routed to: ${r.route_validation ? "In a strategy (validation)" : ROUTE_LABEL[r.route ?? ""] ?? "Not routed"}`}><SegmentChip segment={r.segment} /></span></Td>
                    <Td className="text-xs">{r.campaign_id
                      ? <><span className="block font-mono">{r.campaign_id}</span><span className="block whitespace-nowrap text-2xs text-fg-3">{r.treatment}</span></>
                      : <span className="text-fg-3">—</span>}</Td>
                    <Td className="whitespace-nowrap"><StatusChip status={r.status} />
                      {r.progress > 0 && <span className="block text-2xs text-fg-3">{r.progress}% complete</span>}</Td>
                    <Td className="whitespace-nowrap text-xs text-fg-3"><span title={r.last_contact ? dateTime(r.last_contact) : undefined}>{ago(r.last_contact)}</span></Td>
                  </Tr>
                ))}
                {!data?.rows.length && <Empty cols={9}>No customers match.</Empty>}
              </tbody>
            </Table>
          )}
          {data && <Pager page={page} pageSize={data.page_size} total={data.total} onPage={(p) => set("page", String(p))} />}
        </Card>
      </Page>
    </>
  );
}

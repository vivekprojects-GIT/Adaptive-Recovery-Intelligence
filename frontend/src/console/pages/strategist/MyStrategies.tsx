import { Plus, RotateCcw, Search } from "lucide-react";
import { Fragment, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import type { Cohort, Strategy } from "../../lib/api";
import { ago, dateTime, money, num, pct, pp } from "../../lib/format";
import { useApi, useSession } from "../../lib/session";
import { UpliftRow } from "../../ui/charts";
import { ResultCell, StrategyActions, WaveButton } from "../../ui/domain";
import { Button, Card, Chip, Empty, ErrorState, Page, PageHeader, Select, Spinner, StatusChip, Table, Tabs, Td, Th, Tr, inputCls } from "../../ui/ui";

const STATUSES = ["Live", "In review", "Approved", "Draft", "Paused", "Archived"] as const;
const FILTER = "w-44 [&_select]:h-8";

export default function MyStrategies() {
  const { me, can } = useSession();
  const [scope, setScope] = useState<"mine" | "all">(me?.user.role === "strategist" ? "mine" : "all");
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "all";
  const setStatus = (v: string) => setParams(v === "all" ? {} : { status: v });
  const [cohort, setCohort] = useState("");
  const [channel, setChannel] = useState("");
  const [q, setQ] = useState("");
  const { data, error, loading, reload } = useApi<Strategy[]>(`/strategies?scope=${scope}`, [scope]);
  const cohorts = useApi<Cohort[]>("/cohorts").data;
  const navigate = useNavigate();
  if (error) return <ErrorState message={error} onRetry={reload} />;
  const all = data ?? [];
  const term = q.trim().toLowerCase();
  // Each strategy is listed once; its days-past-due cohorts show under its name.
  const filtered = all.filter((s) =>
    (!cohort || s.target_cohorts.includes(cohort))
    && (!channel || s.channels.includes(channel))
    && (!term || `${s.name} ${s.campaign_id} ${s.owner}`.toLowerCase().includes(term)));
  const rows = filtered.filter((s) => status === "all" || s.status === status);
  // Strategies are grouped by days-past-due cohort; one covering two cohorts is listed under each.
  const count = (st: string) => filtered.filter((s) => s.status === st).length;
  const cohortName = (id: string) => cohorts?.find((c) => c.cohort_id === id)?.name ?? id;
  const cohortIds = [...new Set([...(cohorts ?? []).map((c) => c.cohort_id), ...all.flatMap((s) => s.target_cohorts)])];
  const channels = [...new Set(all.flatMap((s) => s.channels))].sort();
  const narrowed = Boolean(cohort || channel || term);
  const showOwner = scope === "all";
  // Live strategies are run from here: waves, treated against control, and the accounts left to decide.
  const live = status === "Live";
  const cols = (live ? 7 : 8) + (showOwner ? 1 : 0);
  const groups = [...cohortIds, ""]
    .filter((id) => !cohort || id === cohort)
    .map((id) => ({ id, label: id ? cohortName(id) : "No days-past-due group chosen",
      rows: rows.filter((r) => (id ? r.target_cohorts.includes(id) : !r.target_cohorts.length)) }))
    .filter((g) => g.rows.length);
  type Status = "all" | (typeof STATUSES)[number];
  return (
    <>
      <PageHeader title="Strategies"
        actions={can("create_strategy") && <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => navigate("/builder")}>New strategy</Button>} />
      <div className="bg-surface px-6">
        <Tabs<Status> active={status as Status} onChange={setStatus} tabs={[
          { id: "all", label: "All", count: filtered.length },
          ...STATUSES.map((st) => ({ id: st, label: st, count: count(st) })),
        ]} />
      </div>
      <Page>
        <Card flush>
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
            <div className="relative w-60">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-3" />
              <input id="strategy-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, ID or owner" className={`${inputCls} h-8 pl-8`} />
            </div>
            <Select className={FILTER} value={cohort} onChange={setCohort}
              options={[{ value: "", label: "Any days past due" }, ...cohortIds.map((id) => ({ value: id, label: cohortName(id) }))]} />
            <Select className={FILTER} value={channel} onChange={setChannel}
              options={[{ value: "", label: "All channels" }, ...channels.map((c) => ({ value: c, label: c }))]} />
            <Select className={FILTER} value={scope} onChange={(v) => setScope(v as "mine" | "all")}
              options={[{ value: "mine", label: "My strategies" }, { value: "all", label: "All owners" }]} />
            {narrowed && <Button size="sm" variant="ghost" icon={<RotateCcw className="h-3.5 w-3.5" />}
              onClick={() => { setCohort(""); setChannel(""); setQ(""); }}>Reset</Button>}
          </div>
          {loading && !data ? <Spinner /> : (
            <Table>
              <thead>{live ? (
                <tr><Th>Strategy</Th>{showOwner && <Th>Owner</Th>}<Th align="right">Treated</Th><Th align="right">Control</Th>
                  <Th>Uplift over control</Th><Th align="right">Recovered</Th><Th align="right">Left to decide</Th><Th align="right">Actions</Th></tr>
              ) : (
                <tr><Th>Strategy</Th>{showOwner && <Th>Owner</Th>}<Th>Status</Th><Th align="right">Accounts</Th><Th>Recovery vs control</Th>
                  <Th align="right">Recovered</Th><Th align="right">Cost per recovery</Th><Th>Updated</Th><Th align="right">Actions</Th></tr>
              )}</thead>
              <tbody>
                {groups.map((g) => (
                  <Fragment key={g.id || "none"}>
                    <tr className="bg-surface-sunken">
                      <td colSpan={cols} className="border-b border-line px-3 py-1.5 text-xs font-semibold text-fg">
                        {g.label} <span className="font-normal text-fg-3">· {g.rows.length} {g.rows.length === 1 ? "strategy" : "strategies"}</span>
                      </td>
                    </tr>
                    {g.rows.map((s) => (
                  <Tr key={`${g.id}-${s.campaign_id}`}>
                    <Td className="min-w-[200px]"><button className="text-left" onClick={() => navigate(`/strategies/${s.campaign_id}`)}>
                      <span className="block font-medium text-fg hover:text-primary-500">{s.name}</span>
                      <span className="block font-mono text-2xs text-fg-3">{s.campaign_id} · v{s.version}{s.source !== "manual" ? ` · ${s.source.replace("_", " ")}` : ""}{live ? ` · ${s.waves_run} wave${s.waves_run === 1 ? "" : "s"}` : ""}</span>
                      {s.target_cohorts.length > 1 && (
                        <span className="block text-2xs text-fg-3">Also {s.target_cohorts.filter((c) => c !== g.id).map(cohortName).join(", ")}</span>
                      )}
                      {live && (s.open_revision || (s.stats?.pending_review ?? 0) > 0) && (
                        <span className="mt-1 flex flex-wrap gap-1.5">
                          {s.open_revision && <Chip tone="info">v{s.version + 1} in draft</Chip>}
                          {(s.stats?.pending_review ?? 0) > 0 && <Chip tone="warn">{s.stats!.pending_review} awaiting review</Chip>}
                        </span>
                      )}
                    </button></Td>
                    {showOwner && <Td className="whitespace-nowrap text-fg-2">{s.owner}</Td>}
                    {live ? (<>
                    <Td align="right" className="num">{num(s.stats?.treated)}<span className="block whitespace-nowrap text-2xs text-fg-3">{pct(s.stats?.recovery_rate, 0)} paid</span></Td>
                    <Td align="right" className="num">{num(s.stats?.control)}<span className="block whitespace-nowrap text-2xs text-fg-3">{pct(s.stats?.control_rate, 0)} paid</span></Td>
                    <Td><span className="flex items-center gap-2"><UpliftRow compact uplift={s.stats?.uplift ?? null} ci={s.stats?.uplift_ci ?? null} />
                      <span className="num whitespace-nowrap text-xs font-medium">{pp(s.stats?.uplift)}</span></span></Td>
                    <Td align="right" className="num">{money(s.stats?.recovered, true)}</Td>
                    <Td align="right" className="num">{s.pool_remaining === null || s.pool_remaining === undefined ? "—" : num(s.pool_remaining)}
                      {s.pool_remaining === 0 && <span className="block whitespace-nowrap text-2xs text-warn">Next handoff needed</span>}</Td>
                    <Td align="right"><div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                      <WaveButton s={s} size="sm" compact onDone={() => reload()} /><StrategyActions s={s} onChange={reload} compact /></div></Td>
                    </>) : (<>
                    <Td className="whitespace-nowrap"><StatusChip status={s.status} /></Td>
                    <Td align="right" className="num">{num(s.stats?.decisions)}</Td>
                    <Td><ResultCell rate={s.stats?.recovery_rate} uplift={s.stats?.uplift} significant={s.stats?.significant} underpowered={s.stats?.underpowered} /></Td>
                    <Td align="right" className="num">{money(s.stats?.recovered)}</Td>
                    <Td align="right" className="num">{money(s.stats?.cost_per_recovery)}</Td>
                    <Td className="whitespace-nowrap text-xs text-fg-3"><span title={dateTime(s.updated_at)}>{ago(s.updated_at)}</span></Td>
                    <Td align="right"><StrategyActions s={s} onChange={reload} compact /></Td>
                    </>)}
                  </Tr>
                    ))}
                  </Fragment>
                ))}
                {!rows.length && <Empty cols={cols}>{narrowed || status !== "all" ? "No strategies match these filters." : "No strategies yet."}</Empty>}
              </tbody>
            </Table>
          )}
        </Card>
      </Page>
    </>
  );
}

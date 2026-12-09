import clsx from "clsx";
import { Download, RefreshCw, Search } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import { api } from "../../lib/api";
import { ago, dateTime, pct } from "../../lib/format";
import { useApi, useSession } from "../../lib/session";
import { BarList, StackedWeekly } from "../../ui/charts";
import {
  Banner, Button, Card, Drawer, Empty, ErrorState, Field, Page, PageHeader, Progress, Select, Spinner, Stat, StatusChip, Table, Tabs, Td, Th, Tr,
  inputCls, useAction,
} from "../../ui/ui";

interface V { violation_id: string; policy_area: string; rule: string; severity: string; campaign_id: string | null; customer_id: number | null; account_number: string | null;
  nudge_id: string | null; description: string; detected_at: string; status: string; resolved_by: string | null; resolved_at: string | null; resolution_note: string | null }
interface Data {
  kpis: { open: number; open_critical: number; open_high: number; month_total: number; score: number; weakest: string; avg_resolution_days: number | null };
  areas: { area: string; description: string; violations: number; checked: number; score: number }[];
  weekly: Record<string, number | string>[]; by_strategy: { campaign_id: string; count: number }[]; violations: V[];
}

type StatusTab = "Open" | "Investigating" | "Resolved" | "all";
const SEVERITY_ORDER: Record<string, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 };

export default function Compliance() {
  const { can, refresh } = useSession();
  const { data, error, loading, reload } = useApi<Data>("/compliance");
  const [status, setStatus] = useState<StatusTab>("Open");
  const [severity, setSeverity] = useState("");
  const [area, setArea] = useState("");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<V | null>(null);
  const [note, setNote] = useState("");
  const { run, busy } = useAction();
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading || !data) return <Spinner />;
  const k = data.kpis;
  const term = q.trim().toLowerCase();
  const byStatus = (s: StatusTab) => data.violations.filter((v) => s === "all" || v.status === s);
  const rows = byStatus(status)
    .filter((v) => (!severity || v.severity === severity) && (!area || v.policy_area === area)
      && (!term || `${v.violation_id} ${v.description} ${v.account_number ?? ""} ${v.campaign_id ?? ""} ${v.rule}`.toLowerCase().includes(term)))
    .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9) || b.detected_at.localeCompare(a.detected_at));
  const areaKeys = data.areas.map((a) => a.area).filter((a) => data.weekly.some((w) => w[a]));
  const filtered = !!(severity || area || term);
  const update = (next: string) => run("u", () => api.post(`/compliance/${sel!.violation_id}`, { status: next, note }), `${sel!.violation_id} marked ${next.toLowerCase()}.`)
    .then((r) => { if (r) { setSel(null); setNote(""); reload(); refresh(); } });
  const tone = (s: number) => (s < 0.8 ? "bad" : s < 0.95 ? "warn" : "good") as "bad" | "warn" | "good";

  return (
    <>
      <PageHeader title="Compliance"
        actions={<>
          {can("export_reports") && <Button icon={<Download className="h-3.5 w-3.5" />} onClick={() => run("x", () => api.download("/reports/compliance.csv", "ari-compliance.csv"), "Downloaded.")}>Export report</Button>}
          {can("resolve_violations") && <Button variant="primary" icon={<RefreshCw className="h-3.5 w-3.5" />} loading={busy === "scan"}
            onClick={() => run("scan", () => api.post<{ new_violations: number }>("/compliance/scan"), (r) => `Scan complete: ${r.new_violations} new.`).then(reload)}>Scan now</Button>}
        </>} />
      <Page>
        <Card>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Open violations" value={<span className={k.open_critical ? "text-bad" : undefined}>{k.open}</span>}
              sub={`${k.open_critical} critical · ${k.open_high} high`} />
            <Stat label="Detected, last 30 days" value={k.month_total} />
            <Stat label="Compliance score" value={<span className={clsx(k.score < 0.9 && "text-warn")}>{pct(k.score, 0)}</span>} sub={`Weakest: ${k.weakest}`} />
            <Stat label="Average time to resolve" value={k.avg_resolution_days !== null ? `${k.avg_resolution_days} days` : "—"}
              sub={k.avg_resolution_days === null ? "Nothing resolved yet · target under 2 days" : "Target under 2 days"} />
          </div>
        </Card>

        <Card title="Violations" flush>
          <div className="px-4 pt-1">
            <Tabs<StatusTab> active={status} onChange={setStatus} tabs={[
              { id: "Open", label: "Open", count: byStatus("Open").length },
              { id: "Investigating", label: "Investigating", count: byStatus("Investigating").length },
              { id: "Resolved", label: "Resolved", count: byStatus("Resolved").length },
              { id: "all", label: "All", count: data.violations.length },
            ]} />
          </div>
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
            <div className="relative w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-3" />
              <input id="violation-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ID, account, strategy or text" className={`${inputCls} pl-8`} />
            </div>
            <Select className="w-40" value={severity} onChange={setSeverity}
              options={[{ value: "", label: "Any severity" }, ...["Critical", "High", "Medium", "Low"].map((s) => ({ value: s, label: s }))]} />
            <Select className="w-60" value={area} onChange={setArea}
              options={[{ value: "", label: "All policy areas" }, ...data.areas.map((a) => ({ value: a.area, label: a.area }))]} />
            {filtered && (
              <button type="button" onClick={() => { setSeverity(""); setArea(""); setQ(""); }}
                className="text-xs font-medium text-primary-500 hover:underline">Clear filters</button>
            )}
          </div>
          <Table maxHeight="520px">
            <thead><tr><Th>Violation</Th><Th>Severity</Th><Th>Policy area</Th><Th>What happened</Th><Th>Strategy</Th><Th>Account</Th><Th>Detected</Th>
              {status === "all" && <Th>Status</Th>}</tr></thead>
            <tbody>
              {rows.map((v) => (
                <Tr key={v.violation_id} onClick={() => setSel(v)}>
                  <Td mono className="whitespace-nowrap font-medium">{v.violation_id}</Td>
                  <Td><StatusChip status={v.severity} /></Td>
                  <Td className="min-w-[210px] text-xs"><span className="whitespace-nowrap">{v.policy_area}</span><span className="block text-2xs text-fg-3">{v.rule}</span></Td>
                  <Td className="max-w-md text-xs text-fg-2"><span className="line-clamp-2" title={v.description}>{v.description}</span></Td>
                  <Td className="whitespace-nowrap text-xs">{v.campaign_id ?? <span className="text-fg-3">Business as usual</span>}</Td>
                  <Td>{v.customer_id ? <Link onClick={(e) => e.stopPropagation()} to={`/journeys/${v.customer_id}`} className="font-mono text-xs text-primary-500 hover:underline">{v.account_number}</Link> : "—"}</Td>
                  <Td className="whitespace-nowrap text-xs text-fg-3"><span title={dateTime(v.detected_at)}>{ago(v.detected_at)}</span></Td>
                  {status === "all" && <Td><StatusChip status={v.status} /></Td>}
                </Tr>
              ))}
              {!rows.length && <Empty cols={status === "all" ? 8 : 7}>
                {filtered ? "No violations match these filters." : status === "Open" ? "No open violations." : "None."}</Empty>}
            </tbody>
          </Table>
        </Card>

        <Card title="Policy areas, last 30 days" flush>
          <Table>
            <thead><tr><Th>Policy area</Th><Th align="right">Violations</Th><Th align="right">Checked</Th><Th align="right">Compliant</Th><Th w="160px" /></tr></thead>
            <tbody>
              {data.areas.map((a) => (
                <Tr key={a.area} onClick={() => { setArea(a.area); setStatus("all"); }}>
                  <Td className="whitespace-nowrap font-medium"><span title={a.description}>{a.area}</span></Td>
                  <Td align="right">{a.violations}</Td>
                  <Td align="right">{a.checked}</Td>
                  <Td align="right" className={clsx("font-medium", { bad: "text-bad", warn: "text-warn", good: "text-fg" }[tone(a.score)])}>{pct(a.score, 0)}</Td>
                  <Td><Progress value={a.score * 100} tone={tone(a.score)} /></Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </Card>

        <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
          <Card title="Weekly violations by policy area"><StackedWeekly data={data.weekly} keys={areaKeys} /></Card>
          <Card title="Violations by strategy">
            <BarList rows={data.by_strategy.map((b) => ({ label: b.campaign_id, value: b.count }))} format={(v) => String(v ?? 0)} color="var(--series-2)" />
          </Card>
        </div>
      </Page>

      <Drawer open={!!sel} onClose={() => { setSel(null); setNote(""); }} title={sel?.violation_id ?? ""} subtitle={`${sel?.policy_area} · ${sel?.rule}`}
        footer={can("resolve_violations") && sel?.status !== "Resolved" ? <>
          <Button variant="ghost" onClick={() => setSel(null)}>Close</Button>
          {sel?.status === "Open" && <Button loading={busy === "u"} onClick={() => update("Investigating")}>Mark investigating</Button>}
          <Button variant="primary" disabled={!note.trim()} loading={busy === "u"} onClick={() => update("Resolved")}>Resolve</Button>
        </> : undefined}>
        {sel && (
          <div className="space-y-4">
            <div className="flex gap-3"><StatusChip status={sel.severity} /><StatusChip status={sel.status} /></div>
            <p className="text-[13px] leading-5">{sel.description}</p>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs">
              <div><dt className="text-2xs text-fg-3">Detected</dt><dd>{dateTime(sel.detected_at)}</dd></div>
              <div><dt className="text-2xs text-fg-3">Strategy</dt><dd>{sel.campaign_id
                ? <Link className="text-primary-500 hover:underline" to={`/strategies/${sel.campaign_id}`}>{sel.campaign_id}</Link> : "Business as usual"}</dd></div>
              <div><dt className="text-2xs text-fg-3">Account</dt><dd>{sel.customer_id
                ? <Link className="font-mono text-primary-500 hover:underline" to={`/journeys/${sel.customer_id}`}>{sel.account_number}</Link> : "—"}</dd></div>
              <div><dt className="text-2xs text-fg-3">Message</dt><dd>{sel.nudge_id
                ? <Link className="font-mono text-primary-500 hover:underline" to={`/nudges/${sel.nudge_id}`}>{sel.nudge_id}</Link> : "—"}</dd></div>
            </dl>
            {sel.status === "Resolved" ? (
              <Banner tone="good" title={`Resolved by ${sel.resolved_by}`}>{sel.resolution_note}</Banner>
            ) : can("resolve_violations") ? (
              <Field label="Resolution note" required hint="Required to resolve.">
                <textarea rows={4} value={note} onChange={(e) => setNote(e.target.value)} className={`${inputCls} h-auto py-2`} />
              </Field>
            ) : null}
          </div>
        )}
      </Drawer>
    </>
  );
}

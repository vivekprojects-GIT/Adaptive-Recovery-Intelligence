import { RefreshCw } from "lucide-react";

import { dateTime, num, pct } from "../../lib/format";
import { useApi } from "../../lib/session";
import { Button, Card, ErrorState, Kpi, Page, PageHeader, Spinner, StatusChip, Table, Td, Th, Tr } from "../../ui/ui";
import { fmtUptime, type Health } from "./AdminDashboard";

export default function SystemHealth() {
  const { data, error, loading, reload } = useApi<Health>("/admin/health");
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading || !data) return <Spinner />;
  const m = data.metrics;
  return (
    <>
      <PageHeader title="System health" subtitle={`Since ${dateTime(data.started_at)}`}
        actions={<Button icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={reload}>Refresh</Button>} />
      <Page>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Kpi label="Availability" value={pct(m.availability, 2)} tone={m.availability < 0.999 ? "warn" : "good"} sub={`uptime ${fmtUptime(m.uptime_seconds)}`} />
          <Kpi label="API latency p95" value={`${m.latency_p95_ms} ms`} sub={`p50 ${m.latency_p50_ms} · p99 ${m.latency_p99_ms} ms`} tone={m.latency_p95_ms > 800 ? "warn" : "neutral"} />
          <Kpi label="Requests" value={num(m.requests_total)} sub={`${num(m.requests_last_hour)} in the last hour · ${pct(m.error_rate, 2)} errors`} />
          <Kpi label="Decisions, 24h" value={num(data.decisions_24h)} sub={`${data.decision_latency_ms} ms per decision · ${data.model_version}`} />
        </div>
        <Card flush>
          <Table>
            <thead><tr><Th>Component</Th><Th>Detail</Th><Th>Status</Th></tr></thead>
            <tbody>
              {data.components.map((c) => (
                <Tr key={c.name}>
                  <Td className="whitespace-nowrap font-medium">{c.name}</Td>
                  <Td className="text-xs text-fg-2">{c.detail}</Td>
                  <Td><StatusChip status={c.status} /></Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </Card>
      </Page>
    </>
  );
}

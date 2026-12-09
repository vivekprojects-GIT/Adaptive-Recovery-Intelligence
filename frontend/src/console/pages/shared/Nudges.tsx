import { useNavigate, useSearchParams } from "react-router-dom";

import { dateTime } from "../../lib/format";
import { useApi } from "../../lib/session";
import { Card, Chip, Empty, ErrorState, Pager, Select, Spinner, StatusChip, Table, Td, Th, Tr } from "../../ui/ui";

interface Row { nudge_id: string; decision_id: string; campaign_id: string; customer_id: number; customer: string; account_number: string | null; channel: string;
  treatment_code: string; status: string; touch: number; escalation: boolean; manual: boolean; scheduled_at: string; sent_at: string | null }

/** Messages sent or held; a tab of Decisions. */
export function NudgeList() {
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "";
  const page = Number(params.get("page") ?? 1);
  const path = `/nudges?status=${status}&page=${page}&page_size=25`;
  const { data, error, loading, reload } = useApi<{ total: number; counts: Record<string, number>; rows: Row[] }>(path, [path]);
  const navigate = useNavigate();
  if (error) return <ErrorState message={error} onRetry={reload} />;
  const c = data?.counts ?? {};
  const all = Object.values(c).reduce((a, b) => a + b, 0);
  const set = (k: string, v: string) => { const n = new URLSearchParams(params); v ? n.set(k, v) : n.delete(k); if (k !== "page") n.delete("page"); setParams(n); };
  return (
    <>
        <Card flush>
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
            <Select className="w-52 [&_select]:h-8" value={status} onChange={(v) => set("status", v)} options={[
              { value: "", label: `All statuses (${all.toLocaleString()})` },
              ...([["Clicked", "Clicked"], ["Opened", "Opened"], ["Delivered", "Delivered"], ["Held", "Held by guard"], ["Failed", "Failed"]] as const)
                .map(([v, l]) => ({ value: v, label: `${l} (${(c[v] ?? 0).toLocaleString()})` })),
            ]} />
          </div>
          {loading && !data ? <Spinner /> : (
            <Table>
              <thead><tr><Th>Message</Th><Th>Customer</Th><Th>Strategy</Th><Th>Channel</Th><Th>Type</Th><Th>Status</Th><Th>Sent</Th></tr></thead>
              <tbody>
                {data?.rows.map((n) => (
                  <Tr key={n.nudge_id} onClick={() => navigate(`/nudges/${n.nudge_id}`)}>
                    <Td mono className="font-medium text-primary-500">{n.nudge_id}</Td>
                    <Td>{n.customer}<span className="block text-2xs text-fg-3">{n.account_number}</span></Td>
                    <Td className="text-xs">{n.campaign_id}</Td>
                    <Td>{n.channel}</Td>
                    <Td className="text-xs">{n.manual ? <Chip tone="warn" title="Typed by a strategy analyst, not an approved template">Manual</Chip> : n.escalation ? "Escalation" : `Touch ${n.touch}`}</Td>
                    <Td><StatusChip status={n.status} /></Td>
                    <Td className="whitespace-nowrap text-xs text-fg-3">{dateTime(n.sent_at ?? n.scheduled_at)}</Td>
                  </Tr>
                ))}
                {!data?.rows.length && <Empty cols={7}>No nudges match.</Empty>}
              </tbody>
            </Table>
          )}
          {data && <Pager page={page} pageSize={25} total={data.total} onPage={(p) => set("page", String(p))} />}
        </Card>
    </>
  );
}

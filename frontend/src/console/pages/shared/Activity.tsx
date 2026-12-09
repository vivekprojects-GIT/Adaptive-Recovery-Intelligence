import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { ago, dateTime } from "../../lib/format";
import { useApi } from "../../lib/session";
import { Card, Empty, ErrorState, Select, Spinner, StatusChip, Table, Td, Th, Tr } from "../../ui/ui";

interface Item { at: string; kind: "decision" | "nudge" | "payment"; id: string; campaign_id: string; title: string; detail: string; status: string }

const KIND: Record<Item["kind"], string> = { decision: "Decision", nudge: "Message", payment: "Payment" };

/** Decisions, messages and payments as one feed; a tab of Decisions. */
export function ActivityFeed() {
  const { data, error, loading, reload } = useApi<{ items: Item[] }>("/activity?limit=80");
  const [kind, setKind] = useState("all");
  const navigate = useNavigate();
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading || !data) return <Spinner />;
  const items = data.items.filter((i) => kind === "all" || i.kind === kind);
  const href = (i: Item) => i.kind === "nudge" ? `/nudges/${i.id}` : `/decisions/${i.id}`;
  return (
    <>
        <Card flush>
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
            <Select className="w-44 [&_select]:h-8" value={kind} onChange={setKind} options={[{ value: "all", label: "All types" },
              { value: "decision", label: "Decisions" }, { value: "nudge", label: "Messages" }, { value: "payment", label: "Payments" }]} />
          </div>
          <Table>
            <thead><tr><Th w="90px">When</Th><Th>Type</Th><Th>Item</Th><Th>Strategy</Th><Th>Reference</Th><Th>Status</Th></tr></thead>
            <tbody>
              {items.map((i, n) => (
                <Tr key={`${i.id}-${n}`} onClick={() => navigate(href(i))}>
                  <Td className="whitespace-nowrap text-xs text-fg-3"><span title={dateTime(i.at)}>{ago(i.at)}</span></Td>
                  <Td className={i.kind === "payment" ? "whitespace-nowrap text-xs text-good" : "whitespace-nowrap text-xs text-fg-2"}>{KIND[i.kind]}</Td>
                  <Td className="max-w-[360px]"><span className="block font-medium">{i.title}</span>
                    <span className="block truncate text-xs text-fg-2" title={i.detail}>{i.detail}</span></Td>
                  <Td mono className="whitespace-nowrap text-fg-2">{i.campaign_id}</Td>
                  <Td mono className="whitespace-nowrap text-fg-3">{i.id}</Td>
                  <Td className="whitespace-nowrap"><StatusChip status={i.status} /></Td>
                </Tr>
              ))}
              {!items.length && <Empty cols={6}>No activity yet.</Empty>}
            </tbody>
          </Table>
        </Card>
    </>
  );
}

import { ago } from "../../lib/format";
import { useApi } from "../../lib/session";
import { Banner, Card, ErrorState, Page, PageHeader, Spinner, StatusChip, Table, Td, Th, Tr } from "../../ui/ui";
import { AgentAccess } from "./AgentAccess";
import { NovaCallbacks } from "./NovaCallbacks";

interface I { id: string; name: string; kind: string; status: string; mode: string; detail: string; last_sync: string | null }

export default function Integrations() {
  const { data, error, loading, reload } = useApi<{ feeds: I[]; channels: I[]; shadow_mode: boolean }>("/admin/integrations");
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading || !data) return <Spinner />;
  const list = (title: string, items: I[]) => (
    <Card title={title} flush>
      <Table>
        <thead><tr><Th>Name</Th><Th>Detail</Th><Th>Mode</Th><Th>Status</Th><Th>Last activity</Th></tr></thead>
        <tbody>
          {items.map((i) => (
            <Tr key={i.id}>
              <Td className="whitespace-nowrap font-medium">{i.name}</Td>
              <Td className="text-xs text-fg-2">{i.detail}</Td>
              <Td className="whitespace-nowrap text-xs text-fg-2">{i.mode}</Td>
              <Td><StatusChip status={i.status} /></Td>
              <Td className="whitespace-nowrap text-xs text-fg-3">{ago(i.last_sync)}</Td>
            </Tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
  return (
    <>
      <PageHeader title="API and integrations" />
      <Page>
        {data.shadow_mode && (
          <Banner tone="neutral">Channel delivery is not connected. No message is sent to a customer.</Banner>
        )}
        <AgentAccess />
        <NovaCallbacks />
        {list("Inbound data", data.feeds)}
        {list("Outbound channels", data.channels)}
      </Page>
    </>
  );
}

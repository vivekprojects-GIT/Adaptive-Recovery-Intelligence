import { Download } from "lucide-react";

import { api } from "../../lib/api";
import { useApi } from "../../lib/session";
import { Button, Card, Empty, ErrorState, Page, PageHeader, Spinner, Table, Td, Th, Tr, useAction } from "../../ui/ui";

export default function Reports() {
  const { data, error, loading, reload } = useApi<{ id: string; name: string; description: string }[]>("/reports");
  const { run, busy } = useAction();
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading || !data) return <Spinner />;
  return (
    <>
      <PageHeader title="Reports" />
      <Page>
        <Card flush>
          <Table>
            <thead><tr><Th>Report</Th><Th>Contents</Th><Th align="right"> </Th></tr></thead>
            <tbody>
              {data.map((r) => (
                <Tr key={r.id}>
                  <Td className="whitespace-nowrap font-medium">{r.name}</Td>
                  <Td className="text-xs text-fg-2">{r.description}</Td>
                  <Td align="right">
                    <div className="flex justify-end">
                      <Button size="sm" icon={<Download className="h-3.5 w-3.5" />} loading={busy === r.id}
                        onClick={() => run(r.id, () => api.download(`/reports/${r.id}.csv`, `ari-${r.id}.csv`), `${r.name} downloaded.`)}>Download CSV</Button>
                    </div>
                  </Td>
                </Tr>
              ))}
              {!data.length && <Empty cols={3}>No reports available.</Empty>}
            </tbody>
          </Table>
        </Card>
      </Page>
    </>
  );
}

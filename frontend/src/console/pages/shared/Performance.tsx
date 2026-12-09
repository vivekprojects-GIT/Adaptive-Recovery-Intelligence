/** Collections performance in industry terms: Control against Experiment,
 *  recoveries over time (volume and value), and treatment effectiveness.
 *  Every figure carries the formula that produced it. */
import { useState } from "react";

import { money, num, pct, pp } from "../../lib/format";
import { useApi } from "../../lib/session";
import { ExperimentBars } from "../../ui/charts";
import { Card, Empty, ErrorState, MetricInfo, Pills, Spinner, Table, Td, Th, Tr } from "../../ui/ui";

interface Group {
  accounts: number; paying: number; cured: number; payment_rate: number | null; cure_rate: number | null;
  arrears: number; recovered: number; liquidation_rate: number | null; avg_days_to_pay: number | null;
  contact_cost: number | null; cost_per_recovery: number | null; cost_to_collect: number | null;
}
interface Lift { value: number | null; ci: [number, number] | null; significant: boolean }
interface Report {
  comparison: { experiment: Group; control: Group; lift: Lift; incremental_recoveries: number | null };
  timeline: { period: string; experiment_volume: number; experiment_value: number; control_volume: number; control_value: number }[];
  treatments: (Group & { code: string; name: string; channel: string; control_payment_rate: number | null; lift: Lift; strategies: string[] })[];
}

const range = (ci: [number, number] | null) => (ci ? `${pp(ci[0], 0)} to ${pp(ci[1], 0)}` : "");

export function PerformancePanel({ campaignId }: { campaignId?: string }) {
  const [period, setPeriod] = useState<"week" | "month">("week");
  const { data, error, loading, reload } = useApi<Report>(
    `/performance?period=${period}${campaignId ? `&campaign_id=${campaignId}` : ""}`, [period, campaignId]);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading && !data) return <Spinner label="Loading performance" />;
  if (!data) return null;
  const { experiment: e, control: c, lift } = data.comparison;
  const rows: [string, string, string, string, string?][] = [
    ["Accounts", num(c.accounts), num(e.accounts), ""],
    ["Payment rate", pct(c.payment_rate), pct(e.payment_rate),
      lift.value !== null ? `${pp(lift.value)}${lift.ci ? ` (${range(lift.ci)})` : ""}` : "—", "payment_rate"],
    ["Cure rate", pct(c.cure_rate), pct(e.cure_rate),
      c.cure_rate !== null && e.cure_rate !== null ? pp(e.cure_rate - c.cure_rate) : "—", "cure_rate"],
    ["Dollars in arrears", money(c.arrears), money(e.arrears), "", "arrears"],
    ["Dollars recovered", money(c.recovered), money(e.recovered), "", "recovered"],
    ["Liquidation rate", pct(c.liquidation_rate), pct(e.liquidation_rate),
      c.liquidation_rate !== null && e.liquidation_rate !== null ? pp(e.liquidation_rate - c.liquidation_rate) : "—", "liquidation_rate"],
    ["Average days to pay", c.avg_days_to_pay?.toFixed(1) ?? "—", e.avg_days_to_pay?.toFixed(1) ?? "—", "", "avg_days_to_pay"],
    ["Contact cost", "Business as usual", money(e.contact_cost), ""],
    ["Cost per recovery", "—", e.cost_per_recovery !== null ? money(e.cost_per_recovery) : "—", "", "cost_per_recovery"],
    ["Cost to collect", "—", e.cost_to_collect !== null ? `$${e.cost_to_collect.toFixed(3)} per $1` : "—", "", "cost_to_collect"],
  ];
  return (
    <div className="space-y-4">
      <Card title="Control vs experiment" flush>
        <Table>
          <thead><tr><Th>Measure</Th><Th align="right">Control</Th><Th align="right">Experiment</Th><Th align="right">Difference</Th></tr></thead>
          <tbody>
            {rows.map(([k, a, b, d, m]) => (
              <Tr key={k}><Td><span className="flex items-center gap-1">{k}{m && <MetricInfo metric={m} />}</span></Td><Td align="right" className="num">{a}</Td><Td align="right" className="num font-medium">{b}</Td><Td align="right" className="num text-fg-2">{d}</Td></Tr>
            ))}
          </tbody>
        </Table>
      </Card>

      <Card title="Recoveries over time"
        actions={<Pills value={period} onChange={(v) => setPeriod(v)} options={[{ id: "week", label: "Weekly" }, { id: "month", label: "Monthly" }]} />}>
        <div className="grid gap-6 xl:grid-cols-2">
          <div>
            <p className="label mb-1">Volume: payments received</p>
            <ExperimentBars data={data.timeline} experimentKey="experiment_volume" controlKey="control_volume" format={(v) => num(v ?? 0)} />
          </div>
          <div>
            <p className="label mb-1">Value: dollars recovered</p>
            <ExperimentBars data={data.timeline} experimentKey="experiment_value" controlKey="control_value" format={(v) => money(v ?? 0, true)} />
          </div>
        </div>
      </Card>

      <Card title="Treatment effectiveness" flush>
        <Table>
          <thead><tr><Th>Treatment</Th><Th align="right">Accounts</Th><Th align="right"><span className="inline-flex items-center gap-1">Payment rate <MetricInfo metric="payment_rate" /></span></Th><Th align="right"><span className="inline-flex items-center gap-1">Cure rate <MetricInfo metric="cure_rate" /></span></Th><Th align="right"><span className="inline-flex items-center gap-1">Recovered <MetricInfo metric="recovered" /></span></Th><Th align="right"><span className="inline-flex items-center gap-1">Cost per recovery <MetricInfo metric="cost_per_recovery" /></span></Th><Th align="right"><span className="inline-flex items-center gap-1">Lift vs control <MetricInfo metric="lift" /></span></Th></tr></thead>
          <tbody>
            {data.treatments.map((t) => (
              <Tr key={t.code}>
                <Td><span className="block font-medium">{t.name}</span><span className="block text-2xs text-fg-3">{t.channel}</span></Td>
                <Td align="right">{num(t.accounts)}</Td>
                <Td align="right">{pct(t.payment_rate)}</Td>
                <Td align="right">{pct(t.cure_rate)}</Td>
                <Td align="right">{money(t.recovered)}</Td>
                <Td align="right">{t.cost_per_recovery !== null ? money(t.cost_per_recovery) : "—"}</Td>
                <Td align="right"><span className="num block">{t.lift.value !== null ? pp(t.lift.value) : "—"}</span>
                  <span className="block text-2xs text-fg-3">{t.lift.value === null ? "" : t.lift.significant ? "Proven" : "Not proven yet"}</span></Td>
              </Tr>
            ))}
            {!data.treatments.length && <Empty cols={7}>No treated accounts with results yet.</Empty>}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}

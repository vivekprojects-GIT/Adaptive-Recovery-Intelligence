/** A strategy's scorecard: what it caused against its own control group, what
 *  each extra recovery cost. */
import type { StrategyScorecard } from "../../lib/api";
import { money, num } from "../../lib/format";
import { Card, Stat } from "../../ui/ui";

const one = (v: number | null) => (v === null ? "—" : v.toFixed(1));

export function StrategyScorecardCard({ sc }: { sc: StrategyScorecard }) {
  const hasControl = sc.control > 0 && sc.treated > 0;
  return (
    <Card title="Scorecard">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Extra recoveries" value={hasControl ? one(sc.incremental_recoveries) : "—"}
          sub={sc.incremental_range ? `95% range ${one(sc.incremental_range[0])} to ${one(sc.incremental_range[1])}, from ${num(sc.treated)} treated`
            : "Needs treated and control results"} />
        <Stat label="Extra dollars recovered" value={sc.incremental_dollars !== null ? money(sc.incremental_dollars) : "—"}
          sub={sc.incremental_dollars_range
            ? `95% range ${money(sc.incremental_dollars_range[0])} to ${money(sc.incremental_dollars_range[1])}`
            : undefined} />
        <Stat label="Cost per extra recovery" value={sc.cost_per_incremental_recovery !== null ? money(sc.cost_per_incremental_recovery) : "—"}
          sub={sc.cost_per_incremental_recovery === null ? (hasControl ? "No extra recoveries yet to divide by" : undefined)
            : sc.significant ? `Contact cost ${money(sc.contact_cost)}` : "Not proven yet: the range of extra recoveries includes zero"} />
        <Stat label="Return per $1 of contact" value={sc.return_on_contact !== null ? `$${sc.return_on_contact.toFixed(2)}` : "—"}
          sub={sc.return_on_contact === null ? undefined : sc.dollars_proven ? "Extra dollars recovered for each dollar spent on contact"
            : "Not proven yet: the range of extra dollars includes zero"} />
      </div>
    </Card>
  );
}

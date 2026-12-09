/** Strategy workspace: collections and recovery, by card business.
 *  Collections works delinquent accounts before charge-off; Recovery works charged-off accounts. */
import clsx from "clsx";
import { ArrowRight, Plus } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";


import { api, type Treatment } from "../../lib/api";
import { dateOnly, money, num, pct } from "../../lib/format";
import { useApi, useSession } from "../../lib/session";
import {
  Button, Card, Chip, Empty, ErrorState, ExpandTr, Page, PageHeader, Pager, Select, Spinner, StatusChip, Table, Tabs, Td, Th, Tr, useAction, type Tone,
} from "../../ui/ui";

type Tab = "collections" | "recovery";
interface Meta { businesses: string[]; recovery_treatments: RTreatment[]; charge_off_days: number }
interface RTreatment { code: string; name: string; tag: string; description: string; status: string }
interface Delta { value: number; delta: number | null }
interface RecoveryRow {
  recovery_id: number; account_number: string; name: string; product: string; charge_off_date: string;
  charge_off_balance: number; recovered: number; remaining: number; recovery_rate: number; status: string;
  recommended: RTreatment & { reason: string }; assigned: RTreatment | null; assigned_by: string | null; eligible: boolean;
}
interface RecoveryView {
  summary: { charged_off_accounts: Delta; charge_off_balance: Delta; amount_recovered: Delta; remaining_balance: Delta;
    by_status: Record<string, number>; recovery_rate: number | null };
  treatments: RTreatment[];
  population: { total: number; rows: RecoveryRow[] } | null;
}
interface CollectionsView {
  kpis: { delinquent_accounts: number; balance: number; past_due: number; in_strategies: number; collected_30d: Delta };
  strategies: { campaign_id: string; name: string; status: string; description: string; treatments: string[];
    payment_rate: number | null; lift: number | null; target: number; cohorts: string[] }[];
  population: { total: number; rows: { customer_id: number; account_number: string; name: string; product: string;
    days_past_due: number; balance: number; past_due: number; credit_limit: number; status: string }[] } | null;
}

const TAG_TONE: Record<string, Tone> = { "Special Handling": "warn" };

function deltaText(d: number | null) {
  if (d === null || d === undefined) return null;
  return `${d >= 0 ? "▲" : "▼"} ${d >= 0 ? "+" : "−"}${Math.abs(d * 100).toFixed(0)}%`;
}

/** A headline figure with its change on the month before. */
function Tile({ label, value, delta, sub }: { label: string; value: string; delta?: number | null; sub?: string }) {
  const d = deltaText(delta ?? null);
  return (
    <div className="min-w-0 px-4 py-3">
      <p className="text-xs font-medium text-fg-2">{label}</p>
      <p className="num mt-0.5 text-lg font-semibold leading-7 text-fg">{value}</p>
      <p className="text-xs text-fg-3">
        {d ? <><span className="num font-medium text-fg-2">{d}</span> vs prior month</> : sub}
      </p>
    </div>
  );
}

/** A row of headline figures in one bordered strip. */
const Tiles = ({ children }: { children: ReactNode }) => (
  <div className="grid divide-y divide-line rounded-lg border border-line bg-surface sm:grid-cols-2 sm:divide-y-0 xl:grid-cols-4 xl:divide-x">{children}</div>
);

/** Colour only where someone has to act. */
function RecoveryStatus({ s }: { s: string }) {
  if (s === "Settlement Review" || s === "Specialist Review") return <Chip tone="warn">{s}</Chip>;
  return <span className="whitespace-nowrap text-xs text-fg-2">{s}</span>;
}

function OptionCard({ checked, onSelect, title, tag, badge, children, disabled }: {
  checked: boolean; onSelect: () => void; title: string; tag?: string; badge?: ReactNode; children: ReactNode; disabled?: boolean;
}) {
  return (
    <button type="button" onClick={onSelect} disabled={disabled} aria-pressed={checked}
      className={clsx("flex w-full items-start gap-3 rounded-md border px-3 py-2.5 text-left transition disabled:cursor-not-allowed disabled:opacity-60",
        checked ? "border-primary-500 bg-primary-50/40" : "border-line hover:border-line-strong hover:bg-surface-hover")}>
      <span className={clsx("mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border",
        checked ? "border-primary-500" : "border-line-strong")}>
        {checked && <span className="h-2 w-2 rounded-full bg-primary-500" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2"><span className="text-[13px] font-semibold text-fg">{title}</span>
          {tag && <Chip tone={TAG_TONE[tag] ?? "neutral"}>{tag}</Chip>}{badge}</span>
        <span className="mt-0.5 block text-xs leading-5 text-fg-2">{children}</span>
      </span>
    </button>
  );
}

function RecoveryTab({ product }: { product: string }) {
  const { can } = useSession();
  const [all, setAll] = useState(false);
  const [page, setPage] = useState(1);
  const qs = product ? `product=${encodeURIComponent(product)}` : "";
  const view = useApi<RecoveryView>(`/workspace/recovery?${qs}`, [product]);
  const list = useApi<{ total: number; rows: RecoveryRow[]; page_size: number }>(
    all && can("view_customer_list") ? `/workspace/recovery/accounts?${qs}&page=${page}&page_size=15` : null, [all, page, product]);
  const [selected, setSelected] = useState<number[]>([]);
  const [choice, setChoice] = useState<string>("R1");
  const { run, busy } = useAction();
  useEffect(() => { setSelected([]); setPage(1); }, [product, all]);

  const rows = all ? list.data?.rows : view.data?.population?.rows;
  const picked = useMemo(() => (rows ?? []).filter((r) => selected.includes(r.recovery_id)), [rows, selected]);
  // Default to what CARE recommends for the selection.
  useEffect(() => {
    if (!picked.length) return;
    const counts: Record<string, number> = {};
    picked.forEach((r) => { counts[r.recommended.code] = (counts[r.recommended.code] ?? 0) + 1; });
    setChoice(Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0]);
  }, [picked]);

  if (view.error) return <ErrorState message={view.error} onRetry={view.reload} />;
  if (!view.data) return <Spinner label="Loading recovery" />;
  const s = view.data.summary;
  const pop = view.data.population;
  const assign = () => run("assign", () => api.post<{ assigned: number; treatment: string; status: string }>(
    "/workspace/recovery/assign", { recovery_ids: selected, treatment: choice }),
    (r) => `${r.treatment} assigned to ${r.assigned} account${r.assigned === 1 ? "" : "s"}: now ${r.status.toLowerCase()}.`)
    .then((r) => { if (r) { setSelected([]); view.reload(); list.reload(); } });
  const one = picked.length === 1 ? picked[0] : null;

  return (
    <div className="space-y-4">
      <Tiles>
        <Tile label="Recovery accounts" value={num(s.charged_off_accounts.value)} delta={s.charged_off_accounts.delta} />
        <Tile label="Charge-off balance" value={money(s.charge_off_balance.value)} delta={s.charge_off_balance.delta} />
        <Tile label="Amount recovered" value={money(s.amount_recovered.value)} delta={s.amount_recovered.delta} />
        <Tile label="Current recovery balance" value={money(s.remaining_balance.value)} delta={s.remaining_balance.delta}
          sub={s.recovery_rate !== null ? `${pct(s.recovery_rate)} of the charge-off balance recovered` : undefined} />
      </Tiles>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.75fr)_minmax(320px,1fr)]">
        <Card title="Accounts" flush
          actions={pop && <div className="flex items-center gap-4 text-xs text-fg-2">
            <span>{num(rows?.length ?? 0)} of {num(pop.total)}</span>
            <button type="button" onClick={() => setAll((a) => !a)} className="inline-flex items-center gap-1 font-medium text-primary-500 hover:underline">
              {all ? "Show fewer" : "View all"} <ArrowRight className="h-3 w-3" /></button></div>}>
          {!pop ? <p className="px-4 py-6 text-sm text-fg-2">Account lists are available to strategy analysts and leaders.</p> : (
            <>
              <Table maxHeight={all ? "560px" : undefined}>
                <thead><tr><Th w="60px"> </Th><Th>Account ID</Th><Th>Card business</Th><Th align="right">Charge-off balance</Th>
                  <Th align="right">Amount recovered</Th><Th align="right">Current recovery balance</Th>
                  <Th>Recovery status</Th></tr></thead>
                <tbody>
                  {(rows ?? []).map((r) => {
                    const on = selected.includes(r.recovery_id);
                    return (
                      <ExpandTr key={r.recovery_id} cols={7} cells={[
                        <span key="c154" onClick={(e) => e.stopPropagation()} className="inline-flex">
                          <input type="checkbox" aria-label={`Select ${r.account_number}`} disabled={!r.eligible} checked={on}
                            onChange={() => setSelected((x) => (on ? x.filter((i) => i !== r.recovery_id) : [...x, r.recovery_id]))}
                            className="h-4 w-4 accent-[hsl(var(--primary))] disabled:opacity-40" />
                        </span>,
                        <span key="c159" className="whitespace-nowrap font-mono text-xs">{r.account_number}</span>,
                        <span key="c160" className="whitespace-nowrap text-xs text-fg-2">{r.product}</span>,
                        <span key="c161" className="num block text-right">{money(r.charge_off_balance)}</span>,
                        <span key="c162" className="num block text-right">{money(r.recovered)}</span>,
                        <span key="c163" className="num block text-right font-medium">{money(r.remaining)}</span>,
                        <RecoveryStatus key="c164" s={r.status} />,
                      ]} details={
                        <dl className="grid gap-x-6 gap-y-1 pt-1 text-xs sm:grid-cols-[max-content_1fr]">
                          <dt className="text-fg-3">Customer</dt><dd className="text-fg">{r.name}</dd>
                          <dt className="text-fg-3">Charged off</dt><dd className="text-fg">{dateOnly(r.charge_off_date)}</dd>
                          <dt className="text-fg-3">Recovery rate</dt><dd className="num text-fg">{pct(r.recovery_rate, 0)}</dd>
                          <dt className="text-fg-3">Assigned treatment</dt>
                          <dd className="text-fg">{r.assigned ? `${r.assigned.name}${r.assigned_by ? ` · ${r.assigned_by}` : ""}` : "None"}</dd>
                          <dt className="text-fg-3">CARE recommends</dt>
                          <dd className="text-fg">{r.recommended.name}{r.recommended.reason ? `: ${r.recommended.reason}` : ""}</dd>                        </dl>
                      } />
                    );
                  })}
                  {!(rows ?? []).length && <Empty cols={7}>No recovery accounts for this card business.</Empty>}
                </tbody>
              </Table>
              {all && list.data && list.data.total > list.data.page_size && (
                <div className="border-t border-line px-4 py-2"><Pager page={page} pageSize={list.data.page_size} total={list.data.total} onPage={setPage} /></div>
              )}
            </>
          )}
        </Card>

        <Card title="Recovery treatment" subtitle="Settlement offers wait for review before they go out.">
          <div className="space-y-2">
            {view.data.treatments.map((t) => (
              <OptionCard key={t.code} checked={choice === t.code} onSelect={() => setChoice(t.code)} title={t.name} tag={t.tag}>
                {t.description}
              </OptionCard>
            ))}
          </div>
          <div className="mt-3 min-h-[36px] text-xs leading-5 text-fg-2">
            {one ? <>CARE recommends <span className="font-medium text-fg">{one.recommended.name}</span> for {one.account_number}: {one.recommended.reason}.</>
              : picked.length ? <>{picked.length} accounts selected. The preselected treatment is what CARE recommends for most of them.</>
              : <>Only accounts in active or partial recovery can be selected. Accounts with a payment plan, settlement or assigned treatment cannot.</>}
          </div>
          <div className="mt-2 [&>button]:w-full [&>button]:justify-center">
            <Button variant="primary" disabled={!picked.length || !can("edit_strategy")} loading={busy === "assign"} onClick={assign}
              title={!can("edit_strategy") ? "Strategy analysts assign recovery treatments" : undefined}>
              Assign treatment {picked.length > 0 && `to ${picked.length}`}
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}

function CollectionsTab({ product }: { product: string }) {
  const qs = product ? `product=${encodeURIComponent(product)}` : "";
  const view = useApi<CollectionsView>(`/workspace/collections?${qs}`, [product]);
  const treatments = useApi<Treatment[]>("/treatments").data;
  const [choice, setChoice] = useState<string | null>(null);
  if (view.error) return <ErrorState message={view.error} onRetry={view.reload} />;
  if (!view.data) return <Spinner label="Loading collections" />;
  const k = view.data.kpis;
  const pop = view.data.population;
  const name = (code: string) => treatments?.find((t) => t.code === code)?.name ?? code;
  const picked = view.data.strategies.find((s) => s.campaign_id === choice) ?? view.data.strategies[0];

  return (
    <div className="space-y-4">
      <Tiles>
        <Tile label="Delinquent accounts" value={num(k.delinquent_accounts)} sub={`${num(k.in_strategies)} in a strategy`} />
        <Tile label="Total balance" value={money(k.balance)} sub="Before charge-off" />
        <Tile label="Delinquent amount" value={money(k.past_due)} sub="Past due, to collect" />
        <Tile label="Collected, last 30 days" value={money(k.collected_30d.value)} sub="Payments on accounts in a strategy" />
      </Tiles>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.75fr)_minmax(320px,1fr)]">
        <Card title="Accounts" flush
          actions={pop && <div className="flex items-center gap-4 text-xs text-fg-2">
            <span>{num(pop.rows.length)} of {num(pop.total)}</span>
            <Link to="/customers" className="inline-flex items-center gap-1 font-medium text-primary-500 hover:underline">View all <ArrowRight className="h-3 w-3" /></Link></div>}>
          {!pop ? <p className="px-4 py-6 text-sm text-fg-2">Account lists are available to strategy analysts and leaders.</p> : (
            <Table>
              <thead><tr><Th>Account ID</Th><Th>Card business</Th><Th align="right">Total balance</Th>
                <Th align="right">Delinquent amount</Th><Th align="right">Days past due</Th><Th align="right">Credit limit</Th><Th>Status</Th></tr></thead>
              <tbody>
                {pop.rows.map((r) => (
                  <Tr key={r.customer_id}>
                    <Td><Link to={`/journeys/${r.customer_id}`} className="font-mono text-xs hover:underline">{r.account_number}</Link>
                      <span className="block text-2xs text-fg-3">{r.name}</span></Td>
                    <Td className="whitespace-nowrap text-fg-2">{r.product}</Td>
                    <Td align="right">{money(r.balance)}</Td>
                    <Td align="right">{money(r.past_due)}</Td>
                    <Td align="right">{r.days_past_due}</Td>
                    <Td align="right">{money(r.credit_limit)}</Td>
                    <Td className="text-xs text-fg-2">{r.status}</Td>
                  </Tr>
                ))}
                {!pop.rows.length && <Empty cols={7}>No delinquent accounts for this card business.</Empty>}
              </tbody>
            </Table>
          )}
        </Card>

        <Card title="Collection strategies">
          <div className="space-y-2">
            {view.data.strategies.map((s) => (
              <OptionCard key={s.campaign_id} checked={picked?.campaign_id === s.campaign_id} onSelect={() => setChoice(s.campaign_id)}
                title={s.name} badge={s.status === "Paused" ? <StatusChip status={s.status} /> : undefined}>
                {s.treatments.map(name).join(" · ")}
                <span className="mt-0.5 block text-fg-3">Payment rate {pct(s.payment_rate)} · target {pct(s.target, 0)}{s.lift !== null ? ` · ${s.lift >= 0 ? "+" : ""}${(s.lift * 100).toFixed(1)} points over no contact` : ""}</span>
              </OptionCard>
            ))}
          </div>
          {picked && <div className="mt-4"><Link to={`/strategies/${picked.campaign_id}`}><Button>Open strategy</Button></Link></div>}
        </Card>
      </div>
    </div>
  );
}

export default function StrategyWorkspace() {
  const meta = useApi<Meta>("/workspace");
  const { can } = useSession();
  const [product, setProduct] = useState("");
  const [tab, setTab] = useState<Tab>("recovery");
  if (meta.error) return <ErrorState message={meta.error} onRetry={meta.reload} />;
  if (!meta.data) return <Spinner label="Loading workspace" />;
  return (
    <>
      <PageHeader title="Strategy workspace"
        actions={can("create_strategy") && <Link to="/builder"><Button variant="primary" icon={<Plus className="h-4 w-4" />}>Strategy builder</Button></Link>} />
      <Page>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-fg-2">Card business</span>
          <Select className="w-60" value={product} onChange={setProduct}
            options={[{ value: "", label: "All card businesses" }, ...meta.data.businesses.map((b) => ({ value: b, label: b }))]} />
          {meta.data.businesses.map((b) => (
            <button key={b} type="button" onClick={() => setProduct(product === b ? "" : b)} aria-pressed={product === b}
              className={clsx("h-8 rounded-md border px-3 text-[13px] transition",
                product === b ? "border-primary-500 font-medium text-primary-600" : "border-line-strong bg-surface text-fg-2 hover:bg-surface-hover")}>
              {b}
            </button>
          ))}
        </div>
        <Tabs<Tab> active={tab} onChange={setTab} tabs={[{ id: "collections", label: "Collections" }, { id: "recovery", label: "Recovery" }]} />
        {tab === "recovery" ? <RecoveryTab product={product} /> : <CollectionsTab product={product} />}
      </Page>
    </>
  );
}

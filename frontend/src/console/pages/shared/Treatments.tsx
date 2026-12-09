import { Archive, ArchiveRestore, Pencil, Plus, Search, Send, Trash2, Undo2 } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { api, type RulePreview, type Rules, type Treatment, type TreatmentSchema } from "../../lib/api";
import { ago, cohortName, money, num, pct } from "../../lib/format";
import { useApi, useSession } from "../../lib/session";
import { FIELD_LABEL, REQUEST_LABEL } from "./treatmentLabels";
import {
  Banner, Button, Card, Chip, Drawer, Empty, ErrorState, Field, Menu, Modal, Page, PageHeader, Pills, Progress, Select,
  Spinner, Stat, StatusChip, Table, Td, Th, Toggle, Tr, inputCls, useAction,
} from "../../ui/ui";

/** Forbearance-type kinds change what the customer owes: a person approves each offer by default. */
const REVIEW_BY_DEFAULT = new Set(["Arrangement", "Deferral", "Hardship"]);

type FormRules = Record<string, string | boolean>;
interface Form {
  name: string; kind: string; channel: string; offer: string; timing: string; cost: string;
  human_review: boolean; rules: FormRules;
}

const BLANK: Form = {
  name: "", kind: "Reminder", channel: "SMS", offer: "", timing: "Day 1", cost: "0.10", human_review: false, rules: {},
};

function toForm(t: Treatment): Form {
  const rules: FormRules = {};
  Object.entries(t.rules).forEach(([k, v]) => {
    rules[k] = typeof v === "boolean" ? v : k === "min_payment_history" ? String(Math.round(Number(v) * 100)) : String(v);
  });
  return { name: t.name, kind: t.kind, channel: t.channel, offer: t.offer, timing: t.timing, cost: String(t.cost),
    human_review: t.human_review, rules };
}

function toRules(f: FormRules, schema: TreatmentSchema): Rules {
  const out: Record<string, number | boolean> = {};
  schema.rules.forEach((r) => {
    const v = f[r.key];
    if (r.type === "bool") { if (v === true) out[r.key] = true; return; }
    if (v === undefined || v === "" || v === false) return;
    out[r.key] = r.type === "percent" ? Number(v) / 100 : Number(v);
  });
  return out as Rules;
}

/** What the customer would receive, in the channel's approved wording. Mirrors the engine. */
function messagePreview(channel: string, offer: string): string {
  const o = `${offer.trim().replace(/\.$/, "") || "Your offer text"}.`;
  if (channel === "Outbound call") return `Call script: confirm identity, explain the $146 past due, then offer: ${o} Record the outcome. No pressure language.`;
  if (channel === "Specialist team") return `Referral to the specialist team. Offer: ${o}`;
  if (channel === "Letter") return `Dear Rachel, your account has $146 past due. ${o} Call us or visit care.bank/p/3fa1c2 to respond.`;
  if (channel === "Email") return `Hi Rachel, about the $146 past due on your account: ${o} Details: care.bank/p/3fa1c2. Unsubscribe at any time.`;
  if (channel === "App push") return `${o} Tap to review.`;
  return `Hi Rachel, about the $146 past due on your account: ${o} Details: care.bank/p/3fa1c2. Reply STOP to opt out.`;
}

function Editor({ target, schema, onClose, onSaved }: {
  target: Treatment | "new"; schema: TreatmentSchema; onClose: () => void; onSaved: () => void;
}) {
  const existing = target === "new" ? null : target;
  const [form, setForm] = useState<Form>(existing
    ? toForm(existing.pending_change ? { ...existing, ...existing.pending_change } : existing) : BLANK);
  const [reviewTouched, setReviewTouched] = useState(!!existing);
  const [preview, setPreview] = useState<RulePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const { run, busy } = useAction();
  const rules = useMemo(() => toRules(form.rules, schema), [form.rules, schema]);
  const rulesKey = JSON.stringify(rules);

  useEffect(() => {
    const t = setTimeout(() => api.post<RulePreview>("/treatments/preview", { rules: JSON.parse(rulesKey) })
      .then((r) => { setPreview(r); setPreviewError(null); })
      .catch((e: Error) => setPreviewError(e.message)), 300);
    return () => clearTimeout(t);
  }, [rulesKey]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setRule = (k: string, v: string | boolean) => setForm((f) => ({ ...f, rules: { ...f.rules, [k]: v } }));
  const setKind = (kind: string) => setForm((f) => ({ ...f, kind, human_review: reviewTouched ? f.human_review : REVIEW_BY_DEFAULT.has(kind) }));
  const kindHelp = schema.kinds.find((k) => k.kind === form.kind)?.help;
  const valid = form.name.trim().length >= 3 && form.offer.trim().length >= 3 && form.cost !== "" && Number(form.cost) >= 0;
  const live = existing?.usage.live_strategies ?? 0;

  const approved = existing?.status === "Active";
  const save = (submit: boolean) => run(submit ? "submit" : "save", () => {
    const body = { name: form.name, kind: form.kind, channel: form.channel, offer: form.offer, timing: form.timing,
      cost: Number(form.cost), human_review: form.human_review, rules, submit };
    return existing ? api.put<Treatment>(`/treatments/${existing.code}`, body) : api.post<Treatment>("/treatments", body);
  }, (t) => approved
    ? `Change to ${t.code} sent for approval. Strategies keep version ${t.version} until it is approved.`
    : t.status === "In review" && submit ? `${t.code} ${t.name} sent for approval.` : `${t.code} ${t.name} saved as a draft.`)
    .then((t) => { if (t) { onSaved(); onClose(); } });

  const bools = schema.rules.filter((r) => r.type === "bool");
  const limits = schema.rules.filter((r) => r.type !== "bool");
  return (
    <Drawer open onClose={onClose} width="max-w-3xl"
      title={existing ? `${approved ? "Change" : "Edit"} ${existing.code} · ${existing.name}` : "New treatment"}
      subtitle={existing ? `Version ${existing.version}${existing.updated_by ? ` · last changed by ${existing.updated_by} ${ago(existing.updated_at)}` : ""}` : "Strategies can choose it once an executive approves it."}
      footer={<>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        {(!existing || existing.status === "Draft") && (
          <Button disabled={!valid} loading={busy === "save"} onClick={() => save(false)}>Save draft</Button>
        )}
        {existing?.status === "In review"
          ? <Button variant="primary" disabled={!valid} loading={busy === "save"} onClick={() => save(false)}>Save changes</Button>
          : <Button variant="primary" icon={<Send className="h-3.5 w-3.5" />} disabled={!valid} loading={busy === "submit"} onClick={() => save(true)}>
              {approved ? "Submit change for approval" : "Submit for approval"}</Button>}
      </>}>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_260px]">
        <div className="space-y-4">
          {approved && (
            <Banner tone="info" title="Changes need an executive's approval">
              Until then, {live > 0 ? `the ${live} live strateg${live === 1 ? "y" : "ies"} using it keep` : "strategies keep"} version {existing!.version}.
              Changing the kind, channel, rules or approval policy creates version {existing!.version + 1}.
            </Banner>
          )}
          {existing?.status === "Draft" && existing.reviewed_by && existing.review_note && (
            <Banner tone="warn" title={`Declined by ${existing.reviewed_by} ${ago(existing.reviewed_at)}`}>{existing.review_note}</Banner>
          )}
          <Field label="Treatment name" required><input className={inputCls} value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. In-app instalment plan" /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Kind" hint={kindHelp}>
              <Select value={form.kind} onChange={setKind} options={schema.kinds.map((k) => ({ value: k.kind, label: k.kind }))} />
            </Field>
            <Field label="Channel">
              <Select value={form.channel} onChange={(v) => set("channel", v)} options={schema.channels.map((c) => ({ value: c, label: c }))} />
            </Field>
          </div>
          <Field label="Offer or message" required hint="SMS always carries opt-out instructions.">
            <textarea rows={2} className={`${inputCls} h-auto py-2`} value={form.offer} onChange={(e) => set("offer", e.target.value)}
              placeholder="e.g. Spread the arrears over 4 months in the app, no fee." />
          </Field>
          {!existing?.builtin && (
            <div>
              <p className="label mb-1.5">Message preview</p>
              <p className="max-w-md rounded-md border border-line bg-surface-sunken px-3 py-2 text-[13px] leading-5 text-fg">{messagePreview(form.channel, form.offer)}</p>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Timing"><input className={inputCls} value={form.timing} onChange={(e) => set("timing", e.target.value)} placeholder="Day 1" /></Field>
            <Field label="Cost per contact ($)" required><input type="number" min={0} step="0.01" className={inputCls} value={form.cost} onChange={(e) => set("cost", e.target.value)} /></Field>
          </div>
          <div className="flex items-start justify-between gap-4 rounded-lg border border-line px-3 py-2.5">
            <div>
              <p className="text-[13px] font-medium">A person approves each offer</p>
              <p className="mt-0.5 text-2xs leading-4 text-fg-3">Each offer waits in the Review queue until a person approves it.</p>
            </div>
            <Toggle checked={form.human_review} label="Human approval" onChange={(v) => { setReviewTouched(true); set("human_review", v); }} />
          </div>

          <div>
            <p className="text-[13px] font-semibold">Who may receive it</p>
            <p className="mb-2 text-2xs text-fg-3">Leave a limit empty for no limit. Consent, opt-outs and contact caps always apply.</p>
            <div className="space-y-2">
              {bools.map((r) => (
                <div key={r.key} className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2">
                  <span className="text-[13px]">{r.label}</span>
                  <Toggle checked={form.rules[r.key] === true} label={r.label} onChange={(v) => setRule(r.key, v)} />
                </div>
              ))}
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {limits.map((r) => (
                <Field key={r.key} label={r.label}>
                  <div className="flex items-center gap-1.5">
                    {r.type === "money" && <span className="text-xs text-fg-3">$</span>}
                    <input type="number" min={0} max={r.type === "percent" ? 100 : undefined} step={r.type === "number" ? "0.5" : "1"}
                      className={inputCls} value={String(form.rules[r.key] ?? "")} placeholder="No limit"
                      onChange={(e) => setRule(r.key, e.target.value)} />
                    {r.type === "percent" && <span className="text-xs text-fg-3">%</span>}
                  </div>
                </Field>
              ))}
            </div>
          </div>
        </div>

        <aside className="space-y-3 lg:sticky lg:top-0 lg:self-start">
          <div className="rounded-lg border border-line p-3">
            <p className="label">Eligible when</p>
            <p className="mt-1 text-[13px] font-medium leading-5">{preview?.rule ?? "…"}</p>
          </div>
          <div className="rounded-lg border border-line p-3">
            <p className="label">Reach today</p>
            {previewError ? <p className="mt-1 text-xs text-bad">{previewError}</p> : preview ? (
              <>
                <p className="num mt-1 text-lg font-semibold">{num(preview.eligible)}</p>
                <p className="text-2xs text-fg-3">of {num(preview.customers)} customers · {num(preview.persuadable)} can be helped by a treatment</p>
                <div className="mt-3 space-y-2">
                  {preview.by_cohort.map((c) => (
                    <div key={c.cohort_id}>
                      <div className="flex justify-between text-2xs"><span className="text-fg-2">{cohortName(c.cohort_id)}</span><span className="num text-fg-3">{num(c.eligible)} / {num(c.customers)}</span></div>
                      <Progress value={(c.eligible / Math.max(1, c.customers)) * 100} />
                    </div>
                  ))}
                </div>
                {preview.excluded_by.length > 0 && (
                  <div className="mt-3 border-t border-line pt-2">
                    <p className="label mb-1">Most often excluded by</p>
                    {preview.excluded_by.map((x) => <p key={x.reason} className="flex justify-between gap-2 text-2xs text-fg-3"><span>{x.reason}</span><span className="num">{num(x.count)}</span></p>)}
                  </div>
                )}
              </>
            ) : <p className="mt-1 text-xs text-fg-3">Calculating…</p>}
          </div>
          <p className="px-1 text-2xs leading-4 text-fg-3">
            {existing && existing.historical_n > 0
              ? `Thompson sampling starts from this treatment's track record (${pct(existing.historical_rate, 0)} over ${num(existing.historical_n)} cases), weighted lightly.`
              : "No track record yet: Thompson sampling starts from a flat prior and explores it on equal terms, then follows the evidence."}
          </p>
        </aside>
      </div>
    </Drawer>
  );
}

type Shown = Pick<Treatment, "name" | "kind" | "channel" | "offer" | "timing" | "cost" | "human_review" | "eligibility_rule">;
function shown(t: Shown, k: string): ReactNode {
  if (k === "cost") return money(t.cost);
  if (k === "human_review") return t.human_review ? "Yes" : "No";
  if (k === "rules") return t.eligibility_rule;
  return String(t[k as keyof Shown]);
}

/** An Executive approves or declines what an analyst submitted. Nobody approves their own. */
export function TreatmentReview({ t, onClose, onDone }: { t: Treatment; onClose: () => void; onDone: () => void }) {
  const { me, refresh } = useSession();
  const [note, setNote] = useState("");
  const { run, busy } = useAction();
  const own = !!me && me.user.user_id === t.submitted_by_id;
  const p = t.pending_change;
  const request = REQUEST_LABEL[t.review ?? "new"];
  const decide = (decision: "approve" | "decline") => run(decision,
    () => api.post<Treatment>(`/treatments/${t.code}/review`, { decision, note }),
    decision === "decline" ? `${request} for ${t.code} declined.`
      : t.review === "change" ? `Change to ${t.code} approved. Live strategies use it from their next wave.`
        : `${t.code} approved. Strategies can now choose it.`)
    .then((r) => { if (r) { refresh(); onDone(); onClose(); } });
  const liveIds = t.usage.strategies.filter((x) => x.status === "Live").map((x) => x.campaign_id);
  const facts: [string, ReactNode][] = [
    ["Kind", t.kind], ["Channel", t.channel], ["Offer or message", t.offer], ["Timing", t.timing],
    ["Cost per contact", money(t.cost)], ["Each offer approved by a person", t.human_review ? "Yes" : "No"],
    ["Eligible when", t.eligibility_rule], ["Version", `v${t.version}`],
    ["Live strategies using it", liveIds.length ? liveIds.join(", ") : "None"],
  ];
  return (
    <Drawer open onClose={onClose} width="max-w-2xl" title={`${t.code} · ${p?.name ?? t.name}`}
      subtitle={`${request} · submitted by ${t.submitted_by ?? "—"} ${ago(t.submitted_at)}`}
      footer={<>
        <Button variant="ghost" onClick={onClose}>Close</Button>
        <Button variant="danger" disabled={own || !note.trim()} title={own ? undefined : !note.trim() ? "Add a note to decline" : undefined}
          loading={busy === "decline"} onClick={() => decide("decline")}>Decline</Button>
        <Button variant="primary" disabled={own} loading={busy === "approve"} onClick={() => decide("approve")}>Approve</Button>
      </>}>
      <div className="space-y-4">
        {own && <Banner tone="warn">You submitted this, so another executive must approve it.</Banner>}
        {t.review === "change" && p && (
          <div className="overflow-hidden rounded-lg border border-line">
            <Table>
              <thead><tr><Th>Field</Th><Th>Current</Th><Th>Proposed</Th></tr></thead>
              <tbody>
                {p.changed.map((k) => (
                  <Tr key={k}>
                    <Td className="whitespace-nowrap text-xs text-fg-3">{FIELD_LABEL[k] ?? k}</Td>
                    <Td className="text-xs text-fg-2">{shown(t, k)}</Td>
                    <Td className="text-xs font-medium">{shown(p, k)}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
        <div>
          {t.review === "change" && <p className="label mb-1.5">Current version</p>}
          <dl className="divide-y divide-line rounded-lg border border-line">
            {facts.map(([k, v]) => (
              <div key={k} className="flex gap-4 px-3 py-2 text-xs">
                <dt className="w-48 shrink-0 text-fg-3">{k}</dt><dd className="min-w-0 text-fg">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
        {t.review !== "change" && (
          <div>
            <p className="label mb-1.5">Message preview</p>
            <p className="rounded-md border border-line bg-surface-sunken px-3 py-2 text-[13px] leading-5 text-fg">{messagePreview(t.channel, t.offer)}</p>
          </div>
        )}
        {!own && (
          <Field label="Note" hint="Required to decline.">
            <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} className={`${inputCls} h-auto py-2`} />
          </Field>
        )}
      </div>
    </Drawer>
  );
}

type Filter = "Active" | "review" | "Draft" | "Retired" | "all";

export default function TreatmentsPage() {
  const { can, me, refresh } = useSession();
  const list = useApi<Treatment[]>("/treatments");
  const schema = useApi<TreatmentSchema>("/treatments/schema").data;
  const [filter, setFilter] = useState<Filter>("Active");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<Treatment | "new" | null>(null);
  const [reviewing, setReviewing] = useState<Treatment | null>(null);
  const [confirm, setConfirm] = useState<null | { kind: "delete" | "retire"; t: Treatment }>(null);
  const { run, busy } = useAction();
  const manage = can("manage_treatments");
  const approve = can("approve_treatments");
  if (list.error) return <ErrorState message={list.error} onRetry={list.reload} />;
  if (!list.data || !schema) return <Spinner />;
  const all = list.data;
  const matches = (t: Treatment, f: Filter) => f === "all" || (f === "review" ? !!t.review : t.status === f);
  const count = (f: Filter) => all.filter((t) => matches(t, f)).length;
  const rows = all.filter((t) => matches(t, filter)
    && (!q || `${t.code} ${t.name} ${t.kind} ${t.channel}`.toLowerCase().includes(q.toLowerCase())));
  const active = all.filter((t) => t.status === "Active");
  const own = (t: Treatment) => !!me && t.submitted_by_id === me.user.user_id;
  const actions = manage || approve;

  const act = (key: string, path: string, msg: string) =>
    run(key, () => api.post<Treatment>(path), msg).then((r) => { if (r) { list.reload(); refresh(); } return r; });

  return (
    <>
      <PageHeader title="Treatment playbook"
        actions={manage && <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEditing("new")}>New treatment</Button>} />
      <Page>
        <div className="grid grid-cols-2 gap-4 rounded-lg border border-line bg-surface px-4 py-3 xl:grid-cols-4">
          <Stat label="Active treatments" value={active.length} sub={`${count("Retired")} retired`} />
          <Stat label="Waiting for approval" value={count("review")} sub={`${count("Draft")} draft${count("Draft") === 1 ? "" : "s"}`} />
          <Stat label="Each offer approved by a person" value={active.filter((t) => t.human_review).length} sub="Offers wait in the Review queue" />
          <Stat label="Used by live strategies" value={active.filter((t) => t.usage.live_strategies > 0).length} sub={`of ${active.length} active`} />
        </div>

        <Card flush>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
            <Pills value={filter} onChange={setFilter} options={[
              { id: "Active", label: "Active", count: active.length },
              { id: "review", label: "Waiting for approval", count: count("review") },
              { id: "Draft", label: "Drafts", count: count("Draft") },
              { id: "Retired", label: "Retired", count: count("Retired") },
              { id: "all", label: "All", count: all.length },
            ]} />
            <div className="relative w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-3" />
              <input className={`${inputCls} pl-8`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search treatments" />
            </div>
          </div>
          <Table>
            <thead><tr>
              <Th>Treatment</Th><Th>Channel</Th><Th>Eligible when</Th><Th align="right">Cost</Th><Th>Track record</Th>
              <Th>Each offer</Th><Th>Used by</Th><Th>Status</Th>{actions && <Th align="right">Actions</Th>}
            </tr></thead>
            <tbody>
              {rows.map((t) => (
                <Tr key={t.code} className={t.status === "Retired" ? "opacity-70" : undefined}>
                  <Td>
                    <span className="flex items-center gap-1.5"><span className="font-mono text-2xs text-fg-3">{t.code}</span><span className="font-medium">{t.name}</span></span>
                    <span className="mt-0.5 block text-2xs text-fg-3">{t.kind} · v{t.version}</span>
                  </Td>
                  <Td className="text-fg-2">{t.channel}</Td>
                  <Td className="max-w-[260px] text-xs leading-4 text-fg-2">{t.eligibility_rule}</Td>
                  <Td align="right">{money(t.cost)}</Td>
                  <Td>{t.historical_n > 0
                    ? <span className="num text-xs">{pct(t.historical_rate, 0)}<span className="block text-2xs text-fg-3">raw, n={num(t.historical_n)}</span></span>
                    : <Chip tone="neutral" title="Thompson sampling explores it from a flat prior">None yet</Chip>}</Td>
                  <Td className="whitespace-nowrap text-xs">{t.human_review ? <span className="font-medium text-fg">Person approves</span> : <span className="text-fg-3">Automatic</span>}</Td>
                  <Td className="text-xs">
                    {t.usage.strategies.length ? (
                      <span className="flex flex-wrap gap-1">
                        {t.usage.strategies.slice(0, 3).map((x) => (
                          <Link key={x.campaign_id} to={`/strategies/${x.campaign_id}`} title={`${x.name} · ${x.status}`}
                            className="font-mono text-2xs text-primary-500 hover:underline">{x.campaign_id}</Link>
                        ))}
                        {t.usage.strategies.length > 3 && <span className="text-2xs text-fg-3">+{t.usage.strategies.length - 3}</span>}
                      </span>
                    ) : <span className="text-fg-3">—</span>}
                    {t.usage.decisions > 0 && <span className="block text-2xs text-fg-3">{num(t.usage.decisions)} decisions</span>}
                  </Td>
                  <Td>
                    <StatusChip status={t.status} />
                    {(t.review === "change" || t.review === "reactivate") && (
                      <span className="mt-1 block whitespace-nowrap text-2xs text-warn">{REQUEST_LABEL[t.review]} waiting for approval</span>
                    )}
                    {t.status === "Draft" && t.reviewed_by && t.review_note && (
                      <span className="mt-1 block whitespace-nowrap text-2xs text-bad" title={t.review_note}>Declined by {t.reviewed_by}</span>
                    )}
                  </Td>
                  {actions && (
                    <Td align="right">
                      <div className="flex items-center justify-end gap-1">
                        {approve && t.review && <Button size="sm" variant="primary" onClick={() => setReviewing(t)}>Review</Button>}
                        {manage && t.status !== "Retired" && (t.status !== "In review" || own(t)) && (
                          <Button size="sm" variant="ghost" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEditing(t)}>
                            {t.status === "Active" ? "Change" : "Edit"}</Button>
                        )}
                        {manage && <Menu size="sm" label={`More actions for ${t.code}`} items={[
                          { label: "Submit for approval", icon: <Send className="h-3.5 w-3.5" />, hidden: t.status !== "Draft",
                            onClick: () => act(`submit-${t.code}`, `/treatments/${t.code}/submit`, `${t.code} sent for approval.`) },
                          { label: t.review === "new" ? "Withdraw submission" : t.review === "change" ? "Withdraw change" : "Withdraw request",
                            icon: <Undo2 className="h-3.5 w-3.5" />, hidden: !t.review, disabled: !own(t),
                            reason: "Only the person who submitted it can withdraw it.",
                            onClick: () => act(`withdraw-${t.code}`, `/treatments/${t.code}/withdraw`, `Withdrawn. ${t.code} is unchanged.`) },
                          { label: "Retire", icon: <Archive className="h-3.5 w-3.5" />, hidden: t.status !== "Active",
                            onClick: () => setConfirm({ kind: "retire", t }), disabled: active.length <= 1, reason: "At least one treatment must stay active." },
                          { label: "Ask to reactivate", icon: <ArchiveRestore className="h-3.5 w-3.5" />, hidden: t.status !== "Retired" || !!t.review,
                            onClick: () => act(`activate-${t.code}`, `/treatments/${t.code}/activate`, `Reactivation of ${t.code} sent for approval.`) },
                          { label: "Delete draft", icon: <Trash2 className="h-3.5 w-3.5" />, danger: true,
                            hidden: !(t.status === "Draft" || t.status === "In review"), disabled: !t.usage.deletable,
                            reason: "Already used by a strategy or decision.", onClick: () => setConfirm({ kind: "delete", t }) },
                        ]} />}
                      </div>
                    </Td>
                  )}
                </Tr>
              ))}
              {!rows.length && <Empty cols={actions ? 9 : 8}>{filter === "review" ? "Nothing is waiting for approval." : "No treatments match."}</Empty>}
            </tbody>
          </Table>
        </Card>
      </Page>

      {editing && <Editor target={editing} schema={schema} onClose={() => setEditing(null)} onSaved={() => { list.reload(); refresh(); }} />}
      {reviewing && <TreatmentReview t={reviewing} onClose={() => setReviewing(null)} onDone={list.reload} />}

      <Modal open={confirm?.kind === "retire"} onClose={() => setConfirm(null)} title={`Retire ${confirm?.t.code} ${confirm?.t.name}?`}
        footer={<>
          <Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
          <Button variant="primary" icon={<Archive className="h-3.5 w-3.5" />} loading={busy === `retire-${confirm?.t.code}`}
            onClick={() => confirm && act(`retire-${confirm.t.code}`, `/treatments/${confirm.t.code}/retire`,
              `${confirm.t.code} retired. No strategy can choose it from the next wave on.`).then(() => setConfirm(null))}>Retire</Button>
        </>}>
        <div className="space-y-2 text-[13px] leading-5 text-fg-2">
          <p>It stops at once: from the next wave on, no strategy can choose it. Past decisions keep their record. Bringing it back needs an executive's approval.</p>
          {confirm?.t.review === "change" && <p>Its change waiting for approval is dropped.</p>}
          {confirm && confirm.t.usage.live_strategies > 0 && (
            <p>{confirm.t.usage.live_strategies} live strateg{confirm.t.usage.live_strategies === 1 ? "y uses" : "ies use"} it ({confirm.t.usage.strategies.filter((x) => x.status === "Live").map((x) => x.campaign_id).join(", ")}). They carry on with their other treatments.</p>
          )}
        </div>
      </Modal>

      <Modal open={confirm?.kind === "delete"} onClose={() => setConfirm(null)} title={`Delete ${confirm?.t.code} ${confirm?.t.name}?`}
        footer={<>
          <Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
          <Button variant="danger" icon={<Trash2 className="h-3.5 w-3.5" />} loading={busy === "delete"}
            onClick={() => confirm && run("delete", () => api.del(`/treatments/${confirm.t.code}`), `${confirm.t.code} deleted.`)
              .then((r) => { setConfirm(null); if (r) { list.reload(); refresh(); } })}>Delete draft</Button>
        </>}>
        <p className="text-[13px] leading-5 text-fg-2">
          It was never approved, so it is removed permanently. The audit log keeps a record that it existed and who deleted it.
        </p>
      </Modal>
    </>
  );
}

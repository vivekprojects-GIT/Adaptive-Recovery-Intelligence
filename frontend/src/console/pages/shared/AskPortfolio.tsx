/** Ask the portfolio in plain English: the question is read into query conditions,
 *  shown as chips and as the SQL they amount to, and the accounts table below is
 *  narrowed to the matches. The result can become a new strategy's target. */
import clsx from "clsx";
import { ChevronRight, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { api } from "../../lib/api";
import { money, num } from "../../lib/format";
import { Button, inputCls } from "../../ui/ui";

export interface Condition { field: string; op: string; value: unknown }
export interface Answer {
  question: string; conditions: Condition[]; labels: string[]; not_understood: string | null; sql: string;
  accounts: number; cohorts: string[]; balance: number;
}

const EXAMPLE = "e.g. consumer card accounts over 60 days past due with a balance above $5,000 who use the app";

export default function AskPortfolio({ question, onAnswer, onClear }: {
  question: string | null; onAnswer: (a: Answer) => void; onClear: () => void;
}) {
  const [text, setText] = useState(question ?? "");
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showSql, setShowSql] = useState(false);
  const asked = useRef<string | null>(null);

  const ask = async (q: string) => {
    const t = q.trim();
    if (t.length < 3) { setError("Type a question first."); return; }
    setError(null);
    try {
      const a = await api.post<Answer>("/customers/ask", { question: t });
      asked.current = t;
      setAnswer(a);
      setText(t);
      onAnswer(a);
    } catch (e) {
      setAnswer(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  // A shared link carries the question: read it again so the chips and SQL show.
  useEffect(() => {
    if (question && question !== asked.current) void ask(question);
    if (!question) { setAnswer(null); asked.current = null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question]);

  return (
    <section className="rounded-lg border border-line bg-surface">
      <form className="flex flex-wrap items-center gap-2 px-4 py-2.5" onSubmit={(e) => { e.preventDefault(); void ask(text); }}>
        <label htmlFor="ask-portfolio" className="whitespace-nowrap text-xs font-medium text-fg-2">Find accounts by description</label>
        <input id="ask-portfolio" value={text} onChange={(e) => { setText(e.target.value); setError(null); }}
          placeholder={EXAMPLE} className={`${inputCls} h-8 min-w-[240px] flex-1`} />
        <Button size="sm" type="submit">Find</Button>
        {answer && <Button size="sm" variant="ghost" icon={<X className="h-3.5 w-3.5" />} onClick={() => { setText(""); setAnswer(null); asked.current = null; onClear(); }}>Clear</Button>}
      </form>

      {error && <p role="alert" className="border-t border-line px-4 py-2.5 text-sm text-bad">{error}</p>}

      {answer && (
        <div className="space-y-2 border-t border-line px-4 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-2xs font-medium text-fg-3">Understood as</span>
              {answer.labels.map((l) => (
                <span key={l} className="rounded border border-line-strong px-2 py-0.5 text-xs text-fg">{l}</span>
              ))}
            </div>
            <p className="text-xs text-fg-2"><span className="num font-semibold text-fg">{num(answer.accounts)}</span> accounts ·{" "}
              <span className="num">{money(answer.balance, true)}</span> balance</p>
          </div>
          {answer.not_understood && (
            <p className="text-xs text-fg-2"><span className="font-medium text-fg">Not used:</span> "{answer.not_understood}". Only the conditions above were applied.</p>
          )}
          <div>
            <button type="button" onClick={() => setShowSql((v) => !v)} aria-expanded={showSql}
              className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-primary-500 hover:underline">
              <ChevronRight className={clsx("h-3.5 w-3.5 transition-transform", showSql && "rotate-90")} />
              {showSql ? "Hide query" : "Show query"}
            </button>
            {showSql && <pre className="mt-2 overflow-x-auto rounded-lg bg-ink px-4 py-3 font-mono text-[12px] leading-5 text-primary-100">{answer.sql}</pre>}
          </div>
        </div>
      )}
    </section>
  );
}

import clsx from "clsx";
import { ChevronRight, KeyRound } from "lucide-react";
import { useNavigate } from "react-router-dom";

import type { Role } from "../lib/api";
import { sentence } from "../lib/format";
import { useSession } from "../lib/session";
import { HOME } from "../shell/nav";
import { BrandMark, CLIENT_BANK, CareLogo, PRODUCT_NAME } from "../ui/brand";

export default function SignIn() {
  const { users, switchUser, error } = useSession();
  const navigate = useNavigate();
  // Platform administrator first, then the business roles; inactive accounts last.
  const order: Role[] = ["admin", "leader", "strategist"];
  const people = [...users].sort((a, b) =>
    Number(a.status !== "Active") - Number(b.status !== "Active")
    || order.indexOf(a.role) - order.indexOf(b.role) || a.name.localeCompare(b.name));

  return (
    <div className="flex min-h-full flex-col items-center justify-center bg-app px-4 py-10">
      <h1 className="sr-only">{PRODUCT_NAME}: Collection and Recovery Agent</h1>
      <div className="w-full max-w-[420px] rounded-lg border border-line bg-surface">
        <div className="border-b border-line px-6 py-5">
          <CareLogo />
        </div>
        <div className="px-6 py-5">
          <h2 className="text-base font-semibold text-fg">Sign in</h2>
          <p className="mt-0.5 text-[13px] text-fg-2">{CLIENT_BANK}</p>

          <button disabled title="Connects to the bank's identity provider in production"
            className="mt-4 flex h-9 w-full cursor-not-allowed items-center justify-center gap-2 rounded-md border border-line bg-surface-sunken text-[13px] font-medium text-fg-3">
            <KeyRound className="h-4 w-4" /> Continue with single sign-on
          </button>
          <p className="mt-1.5 text-xs text-fg-3">Single sign-on is not connected in this environment.</p>

          <p className="mb-1.5 mt-5 text-xs font-medium text-fg-2">Test accounts</p>
          {error && !users.length && <p className="mb-3 text-sm text-bad">Cannot reach the CARE service: {error}</p>}
          <ul className="divide-y divide-line rounded-md border border-line">
            {people.map((u) => {
              const active = u.status === "Active";
              return (
                <li key={u.user_id}>
                  <button disabled={!active}
                    onClick={async () => { await switchUser(u.user_id); navigate(HOME[u.role], { replace: true }); }}
                    className={clsx("group flex h-10 w-full items-center gap-3 px-3 text-left text-[13px]",
                      active ? "hover:bg-surface-hover" : "cursor-not-allowed")}>
                    <span className={clsx("flex-1 truncate font-medium", active ? "text-fg" : "text-fg-3")}>{u.name}</span>
                    <span className="whitespace-nowrap text-xs text-fg-3">
                      {sentence(u.role_label)}{!active && ` · ${u.status}`}
                    </span>
                    <ChevronRight className={clsx("h-4 w-4 shrink-0", active ? "text-fg-3 group-hover:text-fg" : "invisible")} />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      <div className="mt-6 flex items-center gap-2 text-xs text-fg-3">
        <BrandMark size="sm" />
      </div>
    </div>
  );
}

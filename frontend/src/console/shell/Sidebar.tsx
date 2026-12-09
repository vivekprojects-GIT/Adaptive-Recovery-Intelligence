/** The sidebar: CARE and the signed-in role's sections with counts of work waiting. */
import clsx from "clsx";
import { Menu } from "lucide-react";
import { Link, useLocation } from "react-router-dom";

import { useSession } from "../lib/session";
import { CareLogo } from "../ui/brand";
import { HOME, NAV } from "./nav";

export function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const { me, can } = useSession();
  const { pathname } = useLocation();
  if (!me) return null;
  const groups = NAV[me.user.role];
  return (
    <aside className={clsx("flex shrink-0 flex-col border-r border-line bg-surface text-fg transition-[width] duration-200", collapsed ? "w-[68px]" : "w-[248px]")}>
      <div className={clsx("flex h-16 shrink-0 items-center gap-1.5 border-b border-line", collapsed ? "justify-center px-2" : "pl-2.5 pr-3")}>
        <button type="button" onClick={onToggle} aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
          aria-expanded={!collapsed} title={collapsed ? "Expand navigation" : "Collapse navigation"}
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-fg-2 outline-none hover:bg-surface-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-primary-200">
          <Menu className="h-5 w-5" />
        </button>
        {!collapsed && (
          <Link to={HOME[me.user.role]} className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-primary-200"><CareLogo /></Link>
        )}
      </div>
      <nav className="flex-1 overflow-y-auto px-3 py-4">
        {groups.map((g, gi) => (
          <div key={gi} className={gi ? "mt-5" : ""}>
            {g.section && !collapsed && <p className="mb-1.5 px-3 text-2xs font-medium text-fg-3">{g.section}</p>}
            {g.section && collapsed && <div className="mx-3 mb-2 h-px bg-line" />}
            <ul className="space-y-0.5">
              {g.items.filter((i) => !i.perm || can(i.perm)).map((i) => {
                const active = pathname === i.to || (i.to !== "/admin" && pathname.startsWith(i.to + "/"));
                const Icon = i.icon;
                const badge = i.badge ? i.badge(me.badges) : 0;
                return (
                  <li key={i.to}>
                    <Link to={i.to} title={collapsed ? i.label : undefined}
                      className={clsx("relative flex items-center gap-3 rounded-md py-2 text-[13px] outline-none transition focus-visible:ring-2 focus-visible:ring-primary-200",
                        collapsed ? "justify-center px-0" : "px-3",
                        active ? "bg-primary-50 font-medium text-primary-500" : "text-fg-2 hover:bg-surface-hover hover:text-fg")}>
                      {active && <span className="absolute inset-y-2 left-0 w-0.5 rounded-r-sm bg-primary-500" />}
                      <Icon className={clsx("h-[17px] w-[17px] shrink-0", active ? "text-primary-500" : "text-fg-3")} />
                      {!collapsed && <span className="flex-1">{i.label}</span>}
                      {badge > 0 && (collapsed
                        ? <span className="absolute right-2.5 top-1.5 h-1.5 w-1.5 rounded-full bg-primary-500" />
                        : <span className="num text-2xs text-fg-3">{badge}</span>)}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </aside>
  );
}

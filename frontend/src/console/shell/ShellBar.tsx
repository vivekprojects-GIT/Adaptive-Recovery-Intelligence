/** The header over the content: search, help, alerts, account. */
import { useSession } from "../lib/session";
import { GlobalSearch } from "./GlobalSearch";
import { HelpMenu } from "./HelpMenu";
import { Notifications } from "./Notifications";
import { UserMenu } from "./UserMenu";

export function ShellBar() {
  const { me } = useSession();
  if (!me) return null;
  return (
    <header className="relative z-30 flex h-16 shrink-0 items-center gap-3 border-b border-line bg-surface px-6">
      <GlobalSearch />
      <div className="flex items-center gap-1">
        <HelpMenu />
        <Notifications />
        <span className="mx-2 h-6 w-px bg-line" />
        <UserMenu />
      </div>
    </header>
  );
}

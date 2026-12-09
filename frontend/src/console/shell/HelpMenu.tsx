/** The header help menu: reference pages, service status and the About dialog. */
import { Activity, CircleHelp, Info, Map as MapIcon, Radio } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";

import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { num, sentence } from "../lib/format";
import { useSession } from "../lib/session";
import { CareMark, CLIENT_BANK, PRODUCT_FULL_NAME, PRODUCT_NAME } from "../ui/brand";
import { Button, Modal } from "../ui/ui";
import { ServiceStatus } from "./ServiceStatus";

const TRIGGER = "flex h-9 w-9 items-center justify-center rounded-md text-fg-2 outline-none hover:bg-surface-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-surface-hover";

export function HelpMenu() {
  const { me, can } = useSession();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<"about" | "status" | null>(null);
  if (!me) return null;
  const close = () => setDialog(null);
  const rows: [string, string][] = [
    ["Version", me.agent.model_version],
    ["Environment", me.agent.shadow_mode ? "Pilot" : "Production"],
    ["Data", me.agent.shadow_mode ? "Test data" : "Production data"],
    ["Customer channels", me.agent.shadow_mode ? "Not connected" : "Connected"],
    ["Decisions logged", num(me.agent.decisions_total)],
    ["Organization", CLIENT_BANK],
    ["Signed in as", `${me.user.name} · ${sentence(me.user.role_label)}`],
  ];
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger aria-label="Help" title="Help" className={TRIGGER}>
          <CircleHelp className="h-[18px] w-[18px]" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {can("view_customer_list") && (
            <DropdownMenuItem onSelect={() => navigate("/journey")}><MapIcon />Collections journey</DropdownMenuItem>
          )}
          {can("view_ai_decisions") && (
            <DropdownMenuItem onSelect={() => navigate("/live-run")}><Radio />Live run</DropdownMenuItem>
          )}
          {(can("view_customer_list") || can("view_ai_decisions")) && <DropdownMenuSeparator />}
          <DropdownMenuItem onSelect={() => setDialog("status")}><Activity />Service status</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDialog("about")}><Info />About {PRODUCT_NAME}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Modal open={dialog === "about"} onClose={close} title={`About ${PRODUCT_NAME}`}
        footer={<Button onClick={close}>Close</Button>}>
        <div className="flex items-center gap-3 pb-4">
          <CareMark size={36} />
          <div>
            <p className="text-[15px] font-semibold leading-5">{PRODUCT_NAME}</p>
            <p className="text-xs text-fg-3">{PRODUCT_FULL_NAME}</p>
          </div>
        </div>
        <dl className="divide-y divide-line border-y border-line text-[13px]">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 py-2">
              <dt className="text-fg-3">{k}</dt><dd className="text-right font-medium text-fg">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="pt-3 text-2xs text-fg-3">© {new Date().getFullYear()} Capgemini. All rights reserved.</p>
      </Modal>

      <Modal open={dialog === "status"} onClose={close} title="Service status" footer={<Button onClick={close}>Close</Button>}>
        <ServiceStatus onNavigate={close} />
      </Modal>
    </>
  );
}

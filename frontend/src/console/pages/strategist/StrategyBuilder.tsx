import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import { Page, PageHeader, Tabs } from "../../ui/ui";
import Suggested from "./builder/Suggested";
import GuidedBuild from "./builder/GuidedBuild";

// "Draft from a brief" (builder/DraftFromBrief.tsx) is hidden for now. Existing strategies are
// edited and cloned from the Strategies list.
type Tab = "suggested" | "guided";

export default function StrategyBuilder() {
  const { id } = useParams();
  const [tab, setTab] = useState<Tab>(id ? "guided" : "suggested");
  useEffect(() => { if (id) setTab("guided"); }, [id]);
  const navigate = useNavigate();
  return (
    <>
      <PageHeader title="Strategy builder" subtitle={id ? `Editing ${id}` : undefined}
        crumbs={[{ label: "Strategies", to: "/strategies" }, { label: "Builder" }]} />
      <div className="bg-surface px-6"><Tabs<Tab> active={tab} onChange={(t) => { setTab(t); if (t !== "guided" && id) navigate("/builder"); }} tabs={[
        { id: "suggested", label: "Suggested" },
        { id: "guided", label: "Custom strategy" },
      ]} /></div>
      <Page>
        {tab === "suggested" && <Suggested />}
        {tab === "guided" && <GuidedBuild id={id} />}
      </Page>
    </>
  );
}

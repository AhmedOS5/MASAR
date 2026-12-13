"use client";

import React, { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { MapPin } from "lucide-react";
import PageHeader from "@/components/ui/PageHeader";
import Tabs from "@/components/ui/Tabs";
import FieldOpsOverview from "@/features/field-ops/FieldOpsOverview";
import DistributionsPanel from "@/features/field-ops/DistributionsPanel";
import StockPanel from "@/features/field-ops/StockPanel";
import dashboardStyles from "../dashboard.module.css";

const TABS = [
  { key: "overview", label: "نظرة عامة" },
  { key: "distributions", label: "التوزيعات" },
  { key: "stock", label: "المخزون" },
];

function FieldOpsContent() {
  const initial = useSearchParams().get("tab");
  const [tab, setTab] = useState(TABS.some((t) => t.key === initial) ? initial : "overview");
  return (
    <main className={dashboardStyles.mainContainer}>
      <PageHeader
        icon={MapPin}
        title="العمليات الميدانية"
        subtitle="توزيعات المساعدات في المواقع: من يستلم وماذا وأين ومتى، ومخزون المواد التي تخرج منه."
      />
      <Tabs tabs={TABS} active={tab} onChange={setTab} label="أقسام العمليات الميدانية" />
      <div role="tabpanel">
        {tab === "overview" && <FieldOpsOverview />}
        {tab === "distributions" && <DistributionsPanel />}
        {tab === "stock" && <StockPanel />}
      </div>
    </main>
  );
}

export default function FieldOpsPage() {
  return (
    <Suspense fallback={null}>
      <FieldOpsContent />
    </Suspense>
  );
}

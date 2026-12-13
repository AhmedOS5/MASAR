"use client";

import React, { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Users } from "lucide-react";
import PageHeader from "@/components/ui/PageHeader";
import Tabs from "@/components/ui/Tabs";
import usePermissions from "@/hooks/usePermissions";
import HrOverview from "@/features/hr/HrOverview";
import ContractsPanel from "@/features/hr/ContractsPanel";
import LeavePanel from "@/features/hr/LeavePanel";
import ApprovalsPanel from "@/features/hr/ApprovalsPanel";
import LeaveTypesPanel from "@/features/hr/LeaveTypesPanel";
import dashboardStyles from "../dashboard.module.css";

function HrContent() {
  const { can } = usePermissions();
  const initial = useSearchParams().get("tab");
  const tabs = [
    can("hr.view") && { key: "overview", label: "نظرة عامة" },
    can("leave.view") && { key: "leave", label: "إجازاتي" },
    can("leave.approve") && { key: "approvals", label: "طلبات الموافقة" },
    can("hr.view") && { key: "contracts", label: "العقود" },
    can("hr.manage") && { key: "types", label: "أنواع الإجازات" },
  ].filter(Boolean);
  const [chosen, setChosen] = useState(initial);
  const tab = tabs.some((t) => t.key === chosen) ? chosen : tabs[0]?.key;
  return (
    <main className={dashboardStyles.mainContainer}>
      <PageHeader icon={Users} title="الموارد البشرية" subtitle="العقود وتنبيهات انتهائها، وطلبات الإجازة والموافقة عليها وأرصدتها." />
      {tabs.length > 0 && <Tabs tabs={tabs} active={tab} onChange={setChosen} label="أقسام الموارد البشرية" />}
      <div role="tabpanel">
        {tab === "overview" && <HrOverview />}
        {tab === "leave" && <LeavePanel />}
        {tab === "approvals" && <ApprovalsPanel />}
        {tab === "contracts" && <ContractsPanel />}
        {tab === "types" && <LeaveTypesPanel />}
      </div>
    </main>
  );
}

export default function HrPage() {
  return (
    <Suspense fallback={null}>
      <HrContent />
    </Suspense>
  );
}

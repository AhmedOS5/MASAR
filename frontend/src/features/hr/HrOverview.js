"use client";

import { useQuery } from "@tanstack/react-query";
import QueryState from "@/components/ui/QueryState";
import StatCard from "@/components/ui/StatCard";
import ui from "@/components/ui/ui.module.css";
import kit from "@/components/ui/kit.module.css";
import { getHrOverview } from "@/services/hr.service";
import { CONTRACT_TYPE } from "@/lib/labels";
import { formatDate, formatNumber } from "@/lib/format";

/** Workforce at a glance: headcount, who has no contract, which contracts end soon, who is away today. */
export default function HrOverview() {
  const query = useQuery({ queryKey: ["hr", "overview"], queryFn: getHrOverview });
  return (
    <QueryState query={query}>
      {(o) => (
        <>
          <div className={kit.cards}>
            <StatCard label="الموظفون النشطون" value={o.headcount.active} />
            <StatCard label="عقود تنتهي قريباً" value={o.expiring_contracts.length} warn={o.expiring_contracts.length > 0} hint={`خلال ${formatNumber(o.expiry_window_days)} يوماً`} />
            <StatCard label="بلا عقد ساري" value={o.without_contract.length} warn={o.without_contract.length > 0} />
            <StatCard label="في إجازة اليوم" value={o.on_leave_today.length} />
            <StatCard label="طلبات إجازة بانتظار القرار" value={o.pending_leave} warn={o.pending_leave > 0} />
          </div>
          <div className={kit.two}>
            <section className={kit.section} aria-labelledby="hr-expiring">
              <h2 id="hr-expiring" className={kit.sectionTitle}>عقود تقترب من نهايتها</h2>
              {o.expiring_contracts.length === 0 ? (
                <p className={ui.mutedText}>لا توجد عقود تنتهي في الفترة القادمة.</p>
              ) : (
                <ul className={kit.list}>
                  {o.expiring_contracts.map((c) => (
                    <li key={c.id} className={kit.listItem}>
                      <span>{c.user.name} <span className={ui.cellSub}>({CONTRACT_TYPE[c.contract_type]})</span></span>
                      <span className={`${ui.badge} ${ui.badge_warning}`}>{formatDate(c.end_date)} — بعد {formatNumber(c.days_left)} يوماً</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className={kit.section} aria-labelledby="hr-away">
              <h2 id="hr-away" className={kit.sectionTitle}>في إجازة اليوم</h2>
              {o.on_leave_today.length === 0 ? (
                <p className={ui.mutedText}>الجميع على رأس عمله اليوم.</p>
              ) : (
                <ul className={kit.list}>
                  {o.on_leave_today.map((l) => (
                    <li key={l.user.id} className={kit.listItem}>
                      <span>{l.user.name} <span className={ui.cellSub}>({l.leave_type})</span></span>
                      <span className={ui.cellSub}>حتى {formatDate(l.until)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className={kit.section} aria-labelledby="hr-nocontract">
              <h2 id="hr-nocontract" className={kit.sectionTitle}>موظفون بلا عقد ساري</h2>
              {o.without_contract.length === 0 ? (
                <p className={ui.mutedText}>لكل موظف نشط عقد ساري.</p>
              ) : (
                <ul className={kit.list}>
                  {o.without_contract.map((p) => (
                    <li key={p.id} className={kit.listItem}>
                      <span>{p.name}</span>
                      <span className={ui.cellSub}>{p.department || "بدون قسم"}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className={kit.section} aria-labelledby="hr-dept">
              <h2 id="hr-dept" className={kit.sectionTitle}>الموظفون حسب القسم</h2>
              <ul className={kit.list}>
                {o.headcount.by_department.map((d) => (
                  <li key={d.department} className={kit.listItem}>
                    <span>{d.department}</span>
                    <span className={ui.num}>{formatNumber(d.count)}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </>
      )}
    </QueryState>
  );
}

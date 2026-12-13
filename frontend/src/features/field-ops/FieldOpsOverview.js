"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import QueryState from "@/components/ui/QueryState";
import StatCard from "@/components/ui/StatCard";
import ui from "@/components/ui/ui.module.css";
import kit from "@/components/ui/kit.module.css";
import { getFieldOpsOverview } from "@/services/fieldops.service";
import { DISTRIBUTION_STATUS } from "@/lib/labels";
import { formatDate, formatNumber } from "@/lib/format";

/** The field-operations dashboard: where distributions stand, what was reached this month, what comes next, what is running out. */
export default function FieldOpsOverview() {
  const query = useQuery({ queryKey: ["field-ops", "overview"], queryFn: getFieldOpsOverview });
  return (
    <QueryState query={query}>
      {(o) => (
        <>
          <div className={kit.cards}>
            <StatCard label="توزيعات قيد التنفيذ" value={o.distributions.in_progress} />
            <StatCard label="توزيعات مخططة" value={o.distributions.planned} />
            <StatCard label="توزيعات مكتملة" value={o.distributions.completed} />
            <StatCard label="أسر وصلتها المساعدة هذا الشهر" value={o.this_month.households_reached} hint={`${formatNumber(o.this_month.quantity)} وحدة موزّعة`} />
            <StatCard label="أصناف تحت الحد الأدنى" value={o.low_stock.length} warn={o.low_stock.length > 0} hint={`من ${formatNumber(o.stock_items)} صنفاً`} />
          </div>
          <div className={kit.two}>
            <section className={kit.section} aria-labelledby="fo-upcoming">
              <h2 id="fo-upcoming" className={kit.sectionTitle}>التوزيعات القادمة</h2>
              {o.upcoming.length === 0 ? (
                <p className={ui.mutedText}>لا توجد توزيعات قادمة.</p>
              ) : (
                <ul className={kit.list}>
                  {o.upcoming.map((d) => {
                    const st = DISTRIBUTION_STATUS[d.status];
                    return (
                      <li key={d.id} className={kit.listItem}>
                        <span>
                          <Link href={`/dashboard/field-ops/distributions/${d.id}`} className={ui.tableLink}>{d.title}</Link>
                          <span className={ui.cellSub}> {d.project.name} — {formatDate(d.scheduled_date)}</span>
                        </span>
                        <span className={`${ui.badge} ${ui[`badge_${st.tone}`]}`}>{st.label}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
            <section className={kit.section} aria-labelledby="fo-low">
              <h2 id="fo-low" className={kit.sectionTitle}>مخزون يحتاج تزويداً</h2>
              {o.low_stock.length === 0 ? (
                <p className={ui.mutedText}>كل الأصناف فوق حدها الأدنى.</p>
              ) : (
                <ul className={kit.list}>
                  {o.low_stock.map((i) => (
                    <li key={i.id} className={kit.listItem}>
                      <span>
                        {i.name} <span className={ui.cellSub}>({i.project.name})</span>
                      </span>
                      <span className={`${ui.badge} ${ui.badge_warning}`}>
                        المتبقي {formatNumber(i.balance)} {i.unit} (الحد {formatNumber(i.min_level)})
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}
    </QueryState>
  );
}

"use client";

import { useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { PackageOpen, Plus, Search } from "lucide-react";
import QueryState from "@/components/ui/QueryState";
import Pagination from "@/components/ui/Pagination";
import ui from "@/components/ui/ui.module.css";
import kit from "@/components/ui/kit.module.css";
import usePermissions from "@/hooks/usePermissions";
import useDebounce from "@/hooks/useDebounce";
import { listDistributions } from "@/services/fieldops.service";
import { listProjects } from "@/services/projects.service";
import { DISTRIBUTION_STATUS } from "@/lib/labels";
import { formatDate, formatNumber } from "@/lib/format";
import DistributionFormModal from "./DistributionFormModal";

export default function DistributionsPanel() {
  const { can } = usePermissions();
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({ project_id: "all", status: "all" });
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const debounced = useDebounce(search);
  const params = { search: debounced, ...filters, page, per_page: 15 };
  const query = useQuery({ queryKey: ["distributions", params], queryFn: () => listDistributions(params), placeholderData: keepPreviousData });
  const projects = useQuery({ queryKey: ["projects", "picker"], queryFn: () => listProjects({ per_page: 100 }) });
  const filter = (key) => (e) => {
    setFilters((f) => ({ ...f, [key]: e.target.value }));
    setPage(1);
  };

  return (
    <>
      <div className={ui.toolbar}>
        <label className={ui.searchBox}>
          <Search size={16} aria-hidden="true" />
          <input
            className={ui.input}
            type="search"
            aria-label="بحث في التوزيعات"
            placeholder="العنوان أو الرمز أو نوع المساعدة أو المنطقة"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <div className={kit.row}>
          <select className={ui.control} aria-label="المشروع" value={filters.project_id} onChange={filter("project_id")}>
            <option value="all">كل المشاريع</option>
            {(projects.data?.items ?? []).map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <select className={ui.control} aria-label="حالة التوزيع" value={filters.status} onChange={filter("status")}>
            <option value="all">كل الحالات</option>
            {Object.entries(DISTRIBUTION_STATUS).map(([k, { label }]) => (
              <option key={k} value={k}>{label}</option>
            ))}
          </select>
          {can("field_ops.manage") && (
            <button type="button" className={ui.primaryBtn} onClick={() => setCreating(true)}>
              <Plus size={16} aria-hidden="true" /> توزيع جديد
            </button>
          )}
        </div>
      </div>

      <QueryState query={query} isEmpty={(d) => d.items.length === 0} emptyIcon={PackageOpen} emptyText="لا توجد توزيعات مطابقة. أنشئ توزيعاً وأضف إليه المستفيدين.">
        {({ items, meta }) => (
          <div className={ui.tableCard}>
            <div className={ui.tableWrap}>
              <table className={ui.table}>
                <thead>
                  <tr>
                    <th scope="col">الرمز</th>
                    <th scope="col">التوزيع</th>
                    <th scope="col">المشروع</th>
                    <th scope="col">التاريخ</th>
                    <th scope="col">الاستلام</th>
                    <th scope="col">الحالة</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((d) => {
                    const st = DISTRIBUTION_STATUS[d.status];
                    return (
                      <tr key={d.id}>
                        <td className={ui.num}>{d.code}</td>
                        <td>
                          <Link href={`/dashboard/field-ops/distributions/${d.id}`} className={ui.tableLink}>{d.title}</Link>
                          <span className={ui.cellSub}>{d.aid_type}{d.region ? ` — ${d.region}` : ""}</span>
                        </td>
                        <td>{d.project.name}</td>
                        <td>{formatDate(d.scheduled_date)}</td>
                        <td className={ui.num}>{formatNumber(d.counts.received)} / {formatNumber(d.counts.total)}</td>
                        <td><span className={`${ui.badge} ${ui[`badge_${st.tone}`]}`}>{st.label}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination page={meta.current_page ?? page} lastPage={meta.last_page ?? 1} onChange={setPage} />
          </div>
        )}
      </QueryState>

      {creating && <DistributionFormModal open onClose={() => setCreating(false)} />}
    </>
  );
}

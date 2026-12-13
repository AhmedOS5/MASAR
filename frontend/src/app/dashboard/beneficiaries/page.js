"use client";

import React, { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, HeartHandshake, Search } from "lucide-react";
import QueryState from "@/components/ui/QueryState";
import PageHeader from "@/components/ui/PageHeader";
import Pagination from "@/components/ui/Pagination";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import DeleteButton from "@/components/ui/DeleteButton";
import ui from "@/components/ui/ui.module.css";
import BeneficiaryFormModal from "@/features/projects/BeneficiaryFormModal";
import { useToast } from "@/components/Toast/ToastProvider";
import usePermissions from "@/hooks/usePermissions";
import useDebounce from "@/hooks/useDebounce";
import { archiveBeneficiary, deleteBeneficiary, listDirectory, restoreBeneficiary } from "@/services/beneficiaries.service";
import { listProjects } from "@/services/projects.service";
import { BENEFICIARY_STATUS, GENDER } from "@/lib/labels";
import { formatNumber } from "@/lib/format";
import dashboardStyles from "../dashboard.module.css";
import styles from "./beneficiaries.module.css";

const VIEWS = [
  { key: "no", label: "النشطون", count: "active" },
  { key: "only", label: "المؤرشفون", count: "archived" },
  { key: "all", label: "الكل" },
];
const PER_PAGE = 20;

/**
 * The beneficiaries unit: everyone registered in the projects the caller works in. Registering happens inside a
 * project; here people search, filter and browse, open a file, archive/restore and delete — each action only for
 * those holding its permission (beneficiaries.edit / .archive / .delete). The server enforces all of it.
 */
export default function BeneficiariesPage() {
  const { can } = usePermissions();
  const canEdit = can("beneficiaries.edit");
  const canArchive = can("beneficiaries.archive");
  const canDelete = can("beneficiaries.delete");
  const queryClient = useQueryClient();
  const toast = useToast();

  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({ project_id: "all", status: "all", gender: "all", region: "all" });
  const [view, setView] = useState("no");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null); // the beneficiary whose file is open
  const [toArchive, setToArchive] = useState(null);
  const debounced = useDebounce(search);

  const params = { search: debounced, ...filters, archived: view, page, per_page: PER_PAGE };
  const query = useQuery({ queryKey: ["beneficiaries", "directory", params], queryFn: () => listDirectory(params), placeholderData: keepPreviousData });
  const projects = useQuery({ queryKey: ["projects", "picker"], queryFn: () => listProjects({ per_page: 100 }) });

  const change = (setter) => (e) => {
    setter(e.target.value);
    setPage(1);
  };
  const setFilter = (key) => (e) => {
    setFilters((f) => ({ ...f, [key]: e.target.value }));
    setPage(1);
  };
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["beneficiaries"] });
    queryClient.invalidateQueries({ queryKey: ["project"] });
  };

  const archive = useMutation({
    mutationFn: (id) => archiveBeneficiary(id),
    onSuccess: () => {
      toast.success("تمت أرشفة المستفيد.");
      refresh();
    },
    onSettled: () => setToArchive(null),
  });
  const restore = useMutation({
    mutationFn: (id) => restoreBeneficiary(id),
    onSuccess: () => {
      toast.success("تم استرجاع المستفيد.");
      refresh();
    },
  });

  const counts = query.data?.meta?.counts;
  const regions = query.data?.meta?.regions ?? [];

  return (
    <main className={dashboardStyles.mainContainer}>
      <PageHeader
        icon={HeartHandshake}
        title="المستفيدون"
        subtitle="دليل المستفيدين في مشاريعك: بحث وتصفية وتصفح، وأرشفة أو حذف بحسب صلاحياتك. التسجيل يتم من داخل المشروع."
        toolbar={
          <>
            <label className={ui.searchBox}>
              <Search size={16} aria-hidden="true" />
              <input
                className={ui.input}
                type="search"
                aria-label="بحث في المستفيدين"
                placeholder="الاسم أو رقم الهوية أو الجوال أو الرمز"
                value={search}
                onChange={change(setSearch)}
              />
            </label>
            <div className={styles.filters}>
              <select className={ui.control} aria-label="المشروع" value={filters.project_id} onChange={setFilter("project_id")}>
                <option value="all">كل المشاريع</option>
                {(projects.data?.items ?? []).map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
              <select className={ui.control} aria-label="حالة المستفيد" value={filters.status} onChange={setFilter("status")}>
                <option value="all">كل الحالات</option>
                {Object.entries(BENEFICIARY_STATUS).map(([k, { label }]) => (
                  <option key={k} value={k}>{label}</option>
                ))}
              </select>
              <select className={ui.control} aria-label="الجنس" value={filters.gender} onChange={setFilter("gender")}>
                <option value="all">كل الأجناس</option>
                {Object.entries(GENDER).map(([k, label]) => (
                  <option key={k} value={k}>{label}</option>
                ))}
              </select>
              <select className={ui.control} aria-label="المنطقة" value={filters.region} onChange={setFilter("region")}>
                <option value="all">كل المناطق</option>
                {regions.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
          </>
        }
      />

      <div className={styles.bar}>
        <div className={ui.segmented} role="group" aria-label="عرض المستفيدين">
          {VIEWS.map((v) => (
            <button
              key={v.key}
              type="button"
              className={`${ui.segment} ${view === v.key ? ui.segmentActive : ""}`}
              aria-pressed={view === v.key}
              onClick={() => {
                setView(v.key);
                setPage(1);
              }}
            >
              {v.label}
              {v.count && counts && <span className={ui.segmentCount}>{formatNumber(counts[v.count])}</span>}
            </button>
          ))}
        </div>
        {query.data?.meta?.total != null && <span className={ui.mutedText}>تم العثور على {formatNumber(query.data.meta.total)} مستفيد</span>}
      </div>

      <QueryState query={query} isEmpty={(d) => d.items.length === 0} emptyIcon={HeartHandshake} emptyText="لا يوجد مستفيدون مطابقون. يُسجَّل المستفيدون من داخل صفحة المشروع.">
        {({ items, meta }) => (
          <div className={ui.tableCard}>
            <div className={ui.tableWrap}>
              <table className={ui.table}>
                <thead>
                  <tr>
                    <th scope="col">الرمز</th>
                    <th scope="col">الاسم</th>
                    <th scope="col">المشروع</th>
                    <th scope="col">رقم الهوية</th>
                    <th scope="col">الجنس</th>
                    <th scope="col">الجوال</th>
                    <th scope="col">المنطقة</th>
                    <th scope="col">الحالة</th>
                    <th scope="col"><span className={styles.srOnly}>إجراءات</span></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((b) => {
                    const st = BENEFICIARY_STATUS[b.status] ?? { label: b.status, tone: "neutral" };
                    const archived = Boolean(b.archived_at);
                    return (
                      <tr key={b.id} className={archived ? styles.archivedRow : undefined}>
                        <td className={ui.num}>{b.code}</td>
                        <td>
                          <button type="button" className={ui.ghostBtn} onClick={() => setOpen(b)} aria-label={`فتح ملف ${b.full_name}`}>
                            {b.full_name}
                          </button>
                        </td>
                        <td>
                          <span className={styles.projectCell}>
                            <span className={ui.cellMain}>{b.project.name}</span>
                            <span className={ui.cellSub}>{b.project.code}</span>
                          </span>
                        </td>
                        <td className={ui.num}>{b.national_id ?? "—"}</td>
                        <td>{GENDER[b.gender] ?? "—"}</td>
                        <td className={ui.num}>{b.phone ?? "—"}</td>
                        <td>{b.region ?? "—"}</td>
                        <td>
                          {archived ? (
                            <span className={`${ui.badge} ${ui.badge_warning}`}>مؤرشف</span>
                          ) : (
                            <span className={`${ui.badge} ${ui[`badge_${st.tone}`]}`}>{st.label}</span>
                          )}
                        </td>
                        <td>
                          <span className={styles.rowActions}>
                            {canArchive && !archived && (
                              <button type="button" className={ui.ghostBtn} aria-label={`أرشفة ${b.full_name}`} title="أرشفة" onClick={() => setToArchive(b)}>
                                <Archive size={14} aria-hidden="true" />
                              </button>
                            )}
                            {canArchive && archived && (
                              <button
                                type="button"
                                className={ui.ghostBtn}
                                aria-label={`استرجاع ${b.full_name}`}
                                title="استرجاع"
                                disabled={restore.isPending}
                                onClick={() => restore.mutate(b.id)}
                              >
                                <ArchiveRestore size={14} aria-hidden="true" />
                              </button>
                            )}
                            {canDelete && (
                              <DeleteButton
                                label={`حذف ${b.full_name}`}
                                title="حذف المستفيد نهائياً"
                                message={`سيُحذف ${b.full_name} (${b.code}) ومرفقاته نهائياً ولا يمكن التراجع. إن أردت الاحتفاظ بالسجل فاستخدم الأرشفة بدلاً من ذلك.`}
                                successText="تم حذف المستفيد."
                                mutationFn={() => deleteBeneficiary(b.id)}
                                onDone={refresh}
                              />
                            )}
                          </span>
                        </td>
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

      <ConfirmDialog
        open={Boolean(toArchive)}
        title="أرشفة المستفيد"
        message={toArchive ? `سيُخرج ${toArchive.full_name} من القوائم الجارية مع الاحتفاظ بسجله ومرفقاته، ويمكن استرجاعه لاحقاً.` : ""}
        confirmLabel="أرشفة"
        tone="primary"
        busy={archive.isPending}
        onConfirm={() => archive.mutate(toArchive.id)}
        onClose={() => setToArchive(null)}
      />

      {open && <BeneficiaryFormModal open onClose={() => setOpen(null)} projectId={open.project.id} beneficiary={open} canEdit={canEdit} />}
    </main>
  );
}

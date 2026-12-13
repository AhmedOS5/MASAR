"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, PackageOpen, Plus, Search, UserMinus } from "lucide-react";
import QueryState from "@/components/ui/QueryState";
import PageHeader from "@/components/ui/PageHeader";
import Pagination from "@/components/ui/Pagination";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import DeleteButton from "@/components/ui/DeleteButton";
import StatCard from "@/components/ui/StatCard";
import ui from "@/components/ui/ui.module.css";
import kit from "@/components/ui/kit.module.css";
import DistributionFormModal from "@/features/field-ops/DistributionFormModal";
import AddRecipientsModal from "@/features/field-ops/AddRecipientsModal";
import { useToast } from "@/components/Toast/ToastProvider";
import usePermissions from "@/hooks/usePermissions";
import useDebounce from "@/hooks/useDebounce";
import { deleteDistribution, getDistribution, listRecipients, removeRecipient, setDistributionStatus, setRecipient } from "@/services/fieldops.service";
import { DISTRIBUTION_STATUS, RECIPIENT_STATUS } from "@/lib/labels";
import { formatDate, formatDateTime, formatNumber } from "@/lib/format";
import dashboardStyles from "../../../dashboard.module.css";

const STATUS_ACTIONS = {
  planned: [{ to: "in_progress", label: "بدء التنفيذ" }],
  in_progress: [],
};

export default function DistributionPage() {
  const { id } = useParams();
  const router = useRouter();
  const { can } = usePermissions();
  const manage = can("field_ops.manage");
  const toast = useToast();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState(null); // "completed" | "cancelled"
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const debounced = useDebounce(search);

  const query = useQuery({ queryKey: ["distribution", id], queryFn: () => getDistribution(id) });
  const params = { status, search: debounced, page, per_page: 20 };
  const recipients = useQuery({ queryKey: ["distribution", id, "recipients", params], queryFn: () => listRecipients(id, params), placeholderData: keepPreviousData });
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["distribution", id] });
    queryClient.invalidateQueries({ queryKey: ["distributions"] });
    queryClient.invalidateQueries({ queryKey: ["stock"] });
    queryClient.invalidateQueries({ queryKey: ["field-ops"] });
  };

  const move = useMutation({
    mutationFn: (to) => setDistributionStatus(id, to),
    onSuccess: () => {
      toast.success("تم تحديث حالة التوزيع.");
      refresh();
    },
    onSettled: () => setConfirm(null),
  });
  const mark = useMutation({
    mutationFn: ({ rid, body }) => setRecipient(id, rid, body),
    onSuccess: refresh,
  });
  const drop = useMutation({
    mutationFn: (rid) => removeRecipient(id, rid),
    onSuccess: refresh,
  });

  return (
    <main className={dashboardStyles.mainContainer}>
      <Link href="/dashboard/field-ops?tab=distributions" className={ui.tableLink}>
        <ArrowRight size={14} aria-hidden="true" /> كل التوزيعات
      </Link>
      <QueryState query={query}>
        {(d) => {
          const st = DISTRIBUTION_STATUS[d.status];
          const open = d.status === "planned" || d.status === "in_progress";
          return (
            <>
              <PageHeader
                icon={PackageOpen}
                title={d.title}
                subtitle={`${d.code} — ${d.project.name} — ${d.aid_type}${d.region ? ` — ${d.region}` : ""}`}
                badge={<span className={`${ui.badge} ${ui[`badge_${st.tone}`]}`}>{st.label}</span>}
                secondary={
                  manage && (
                    <span className={kit.row}>
                      {open && (STATUS_ACTIONS[d.status] ?? []).map((a) => (
                        <button key={a.to} type="button" className={ui.primaryBtn} disabled={move.isPending} onClick={() => move.mutate(a.to)}>{a.label}</button>
                      ))}
                      {open && <button type="button" className={ui.successBtn} onClick={() => setConfirm("completed")}>إنهاء التوزيع</button>}
                      {open && d.counts.received === 0 && <button type="button" className={ui.secondaryBtn} onClick={() => setConfirm("cancelled")}>إلغاء التوزيع</button>}
                      {open && <button type="button" className={ui.secondaryBtn} onClick={() => setEditing(true)}>تعديل</button>}
                      {d.counts.received === 0 && (
                        <DeleteButton
                          label="حذف التوزيع"
                          text="حذف"
                          title="حذف التوزيع"
                          message={`سيُحذف التوزيع ${d.code} وقائمة مستفيديه.`}
                          successText="تم حذف التوزيع."
                          mutationFn={() => deleteDistribution(d.id)}
                          onDone={() => {
                            refresh();
                            router.push("/dashboard/field-ops?tab=distributions");
                          }}
                        />
                      )}
                    </span>
                  )
                }
              />

              <div className={kit.cards}>
                <StatCard label="المدرجون" value={d.counts.total} hint={d.planned_count != null ? `المتوقع ${formatNumber(d.planned_count)}` : undefined} />
                <StatCard label="استلموا" value={d.counts.received} />
                <StatCard label="غائبون" value={d.counts.absent} />
                <StatCard label="بانتظار" value={d.counts.pending} />
                <StatCard label="الكمية الموزّعة" value={d.distributed_quantity} hint={d.stock_item ? `من «${d.stock_item.name}»` : "غير مرتبط بالمخزون"} />
              </div>
              <p className={ui.mutedText}>
                {formatDate(d.scheduled_date)}{d.location ? ` — ${d.location}` : ""} — الكمية لكل مستفيد: {formatNumber(d.quantity_per_recipient)}
                {d.notes ? ` — ${d.notes}` : ""}
              </p>

              <div className={kit.spread}>
                <h2 className={kit.sectionTitle}>قائمة المستفيدين</h2>
                {manage && open && (
                  <button type="button" className={ui.primaryBtn} onClick={() => setAdding(true)}>
                    <Plus size={16} aria-hidden="true" /> إضافة مستفيدين
                  </button>
                )}
              </div>
              <div className={ui.toolbar}>
                <label className={ui.searchBox}>
                  <Search size={16} aria-hidden="true" />
                  <input className={ui.input} type="search" aria-label="بحث في قائمة التوزيع" placeholder="الاسم أو رقم الهوية أو الرمز" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
                </label>
                <select className={ui.control} aria-label="حالة الاستلام" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
                  <option value="all">كل الحالات</option>
                  {Object.entries(RECIPIENT_STATUS).map(([k, { label }]) => (
                    <option key={k} value={k}>{label}</option>
                  ))}
                </select>
              </div>

              <QueryState query={recipients} isEmpty={(r) => r.items.length === 0} emptyText={open ? "لا يوجد مستفيدون في هذا التوزيع بعد. أضف من يستحقون." : "لا يوجد مستفيدون مطابقون."}>
                {({ items, meta }) => (
                  <div className={ui.tableCard}>
                    <div className={ui.tableWrap}>
                      <table className={ui.table}>
                        <thead>
                          <tr>
                            <th scope="col">الرمز</th>
                            <th scope="col">الاسم</th>
                            <th scope="col">المنطقة</th>
                            <th scope="col">الحالة</th>
                            <th scope="col">الكمية</th>
                            <th scope="col">وقت الاستلام</th>
                            {manage && open && <th scope="col"><span className={kit.srOnly}>إجراءات</span></th>}
                          </tr>
                        </thead>
                        <tbody>
                          {items.map((r) => {
                            const rs = RECIPIENT_STATUS[r.status];
                            const name = r.beneficiary.full_name;
                            const set = (body) => mark.mutate({ rid: r.id, body });
                            return (
                              <tr key={r.id}>
                                <td className={ui.num}>{r.beneficiary.code}</td>
                                <td>
                                  <span className={ui.cellMain}>{name}</span>
                                  {r.beneficiary.national_id && <span className={ui.cellSub}>{r.beneficiary.national_id}</span>}
                                </td>
                                <td>{r.beneficiary.region ?? "—"}</td>
                                <td><span className={`${ui.badge} ${ui[`badge_${rs.tone}`]}`}>{rs.label}</span></td>
                                <td className={ui.num}>{r.status === "received" ? formatNumber(r.quantity) : "—"}</td>
                                <td>{r.received_at ? formatDateTime(r.received_at) : "—"}</td>
                                {manage && open && (
                                  <td>
                                    <span className={kit.actionsCell}>
                                      {r.status !== "received" && <button type="button" className={ui.ghostBtn} disabled={mark.isPending} aria-label={`تسجيل استلام ${name}`} onClick={() => set({ status: "received" })}>تسليم</button>}
                                      {r.status === "pending" && <button type="button" className={ui.ghostBtn} disabled={mark.isPending} aria-label={`تسجيل غياب ${name}`} onClick={() => set({ status: "absent" })}>غائب</button>}
                                      {r.status !== "pending" && <button type="button" className={ui.ghostBtn} disabled={mark.isPending} aria-label={`إعادة ${name} إلى الانتظار`} onClick={() => set({ status: "pending" })}>تراجع</button>}
                                      {r.status !== "received" && (
                                        <button type="button" className={ui.ghostBtn} disabled={drop.isPending} aria-label={`إزالة ${name} من القائمة`} title="إزالة من القائمة" onClick={() => drop.mutate(r.id)}>
                                          <UserMinus size={14} aria-hidden="true" />
                                        </button>
                                      )}
                                    </span>
                                  </td>
                                )}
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

              {editing && <DistributionFormModal open onClose={() => setEditing(false)} distribution={d} />}
              {adding && <AddRecipientsModal distribution={d} onClose={() => setAdding(false)} />}
              <ConfirmDialog
                open={Boolean(confirm)}
                title={confirm === "completed" ? "إنهاء التوزيع" : "إلغاء التوزيع"}
                message={
                  confirm === "completed"
                    ? `سيُغلق التوزيع ويُسجَّل ${formatNumber(d.counts.pending)} من المنتظرين غائبين، ولا يمكن تعديله بعد ذلك.`
                    : "سيُلغى التوزيع ولن يقبل أي تعديل بعد ذلك."
                }
                confirmLabel={confirm === "completed" ? "إنهاء" : "إلغاء التوزيع"}
                tone={confirm === "completed" ? "success" : "danger"}
                busy={move.isPending}
                onConfirm={() => move.mutate(confirm)}
                onClose={() => setConfirm(null)}
              />
            </>
          );
        }}
      </QueryState>
    </main>
  );
}

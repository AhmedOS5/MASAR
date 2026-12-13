"use client";

import { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Plus } from "lucide-react";
import QueryState from "@/components/ui/QueryState";
import Pagination from "@/components/ui/Pagination";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import Modal from "@/components/ui/Modal";
import StatCard from "@/components/ui/StatCard";
import { Field, FormActions, Input, Select, Textarea } from "@/components/ui/Form";
import ui from "@/components/ui/ui.module.css";
import kit from "@/components/ui/kit.module.css";
import { useToast } from "@/components/Toast/ToastProvider";
import usePermissions from "@/hooks/usePermissions";
import { cancelLeave, getLeaveBalance, listLeaveRequests, listLeaveTypes, requestLeave } from "@/services/hr.service";
import { LEAVE_STATUS } from "@/lib/labels";
import { formatDate, formatNumber } from "@/lib/format";

/** My leave: what I have left per type, my requests, and a way to ask for more. */
export default function LeavePanel() {
  const { can } = usePermissions();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [page, setPage] = useState(1);
  const [asking, setAsking] = useState(false);
  const [cancelling, setCancelling] = useState(null);
  const balance = useQuery({ queryKey: ["hr", "balance"], queryFn: () => getLeaveBalance() });
  const params = { scope: "mine", page, per_page: 10 };
  const requests = useQuery({ queryKey: ["hr", "leave", params], queryFn: () => listLeaveRequests(params), placeholderData: keepPreviousData });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["hr"] });
  const cancel = useMutation({
    mutationFn: (id) => cancelLeave(id),
    onSuccess: () => {
      toast.success("أُلغي الطلب.");
      refresh();
    },
    onSettled: () => setCancelling(null),
  });

  return (
    <>
      <div className={kit.spread}>
        <h2 className={kit.sectionTitle}>رصيدي من الإجازات{balance.data ? ` لعام ${balance.data.year}` : ""}</h2>
        {can("leave.create") && (
          <button type="button" className={ui.primaryBtn} onClick={() => setAsking(true)}>
            <Plus size={16} aria-hidden="true" /> طلب إجازة
          </button>
        )}
      </div>
      <QueryState query={balance} rows={1}>
        {(b) => (
          <div className={kit.cards}>
            {b.balances.map((x) => (
              <StatCard
                key={x.leave_type.id}
                label={x.leave_type.name}
                value={x.remaining ?? x.used}
                hint={x.allowance == null ? `بلا سقف — استُخدم ${formatNumber(x.used)} يوماً` : `من ${formatNumber(x.allowance)} — استُخدم ${formatNumber(x.used)}${x.pending ? `، بانتظار ${formatNumber(x.pending)}` : ""}`}
              />
            ))}
          </div>
        )}
      </QueryState>

      <h2 className={kit.sectionTitle}>طلباتي</h2>
      <QueryState query={requests} isEmpty={(d) => d.items.length === 0} emptyIcon={CalendarDays} emptyText="لم تقدّم أي طلب إجازة بعد.">
        {({ items, meta }) => (
          <div className={ui.tableCard}>
            <div className={ui.tableWrap}>
              <table className={ui.table}>
                <thead>
                  <tr>
                    <th scope="col">النوع</th>
                    <th scope="col">الفترة</th>
                    <th scope="col">الأيام</th>
                    <th scope="col">الحالة</th>
                    <th scope="col">القرار</th>
                    <th scope="col"><span className={kit.srOnly}>إجراءات</span></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((r) => {
                    const st = LEAVE_STATUS[r.status];
                    return (
                      <tr key={r.id}>
                        <td>{r.leave_type.name}</td>
                        <td>{formatDate(r.start_date)} — {formatDate(r.end_date)}</td>
                        <td className={ui.num}>{formatNumber(r.days)}</td>
                        <td><span className={`${ui.badge} ${ui[`badge_${st.tone}`]}`}>{st.label}</span></td>
                        <td>{r.decided_by ? `${r.decided_by.name}${r.decision_note ? ` — ${r.decision_note}` : ""}` : "—"}</td>
                        <td>
                          {r.can_cancel && (
                            <button type="button" className={ui.ghostBtn} aria-label={`إلغاء طلب ${r.leave_type.name} من ${formatDate(r.start_date)}`} onClick={() => setCancelling(r)}>إلغاء</button>
                          )}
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

      {asking && <RequestModal onClose={() => setAsking(false)} onDone={refresh} />}
      <ConfirmDialog
        open={Boolean(cancelling)}
        title="إلغاء طلب الإجازة"
        message="سيُلغى الطلب ويعود الرصيد المحجوز إليك."
        confirmLabel="إلغاء الطلب"
        busy={cancel.isPending}
        onConfirm={() => cancel.mutate(cancelling.id)}
        onClose={() => setCancelling(null)}
      />
    </>
  );
}

function RequestModal({ onClose, onDone }) {
  const [form, setForm] = useState({ leave_type_id: "", start_date: "", end_date: "", reason: "" });
  const [errors, setErrors] = useState({});
  const toast = useToast();
  const types = useQuery({ queryKey: ["hr", "leave-types"], queryFn: listLeaveTypes });
  const set = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setErrors((er) => ({ ...er, [k]: undefined }));
  };
  const save = useMutation({
    mutationFn: (body) => requestLeave(body),
    meta: { silent: true },
    onSuccess: () => {
      toast.success("أُرسل الطلب إلى المسؤولين للموافقة.");
      onDone();
      onClose();
    },
    onError: (err) => {
      setErrors(err.fieldErrors || {});
      toast.error(err.message);
    },
  });
  const submit = (e) => {
    e.preventDefault();
    const missing = {};
    if (!form.leave_type_id) missing.leave_type_id = "نوع الإجازة مطلوب";
    if (!form.start_date) missing.start_date = "تاريخ البداية مطلوب";
    if (!form.end_date) missing.end_date = "تاريخ النهاية مطلوب";
    if (form.start_date && form.end_date && form.end_date < form.start_date) missing.end_date = "تاريخ النهاية يجب ألا يسبق البداية";
    if (Object.keys(missing).length) return setErrors(missing);
    save.mutate({ ...form, leave_type_id: Number(form.leave_type_id) });
  };
  return (
    <Modal open onClose={onClose} title="طلب إجازة">
      <form onSubmit={submit} noValidate style={{ display: "grid", gap: 14 }}>
        <Field label="نوع الإجازة" required error={errors.leave_type_id}>
          <Select value={form.leave_type_id} onChange={set("leave_type_id")} placeholder="اختر النوع" options={(types.data ?? []).map((t) => ({ value: String(t.id), label: t.name }))} />
        </Field>
        <Field label="من" required error={errors.start_date}>
          <Input type="date" value={form.start_date} onChange={set("start_date")} />
        </Field>
        <Field label="إلى" required error={errors.end_date}>
          <Input type="date" value={form.end_date} onChange={set("end_date")} />
        </Field>
        <p className={ui.mutedText}>تُحتسب أيام العمل فقط؛ الجمعة والسبت عطلة أسبوعية.</p>
        <Field label="السبب (اختياري)" error={errors.reason}>
          <Textarea value={form.reason} onChange={set("reason")} />
        </Field>
        <FormActions onCancel={onClose} submitting={save.isPending} submitLabel="إرسال الطلب" />
      </form>
    </Modal>
  );
}

"use client";

import { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardCheck } from "lucide-react";
import QueryState from "@/components/ui/QueryState";
import Pagination from "@/components/ui/Pagination";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import Modal from "@/components/ui/Modal";
import { Field, FormActions, Textarea } from "@/components/ui/Form";
import ui from "@/components/ui/ui.module.css";
import kit from "@/components/ui/kit.module.css";
import { useToast } from "@/components/Toast/ToastProvider";
import { approveLeave, listLeaveRequests, rejectLeave } from "@/services/hr.service";
import { LEAVE_STATUS } from "@/lib/labels";
import { formatDate, formatNumber } from "@/lib/format";

/** Requests waiting for a decision from the people allowed to approve (never one's own). */
export default function ApprovalsPanel() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState("pending");
  const [page, setPage] = useState(1);
  const [approving, setApproving] = useState(null);
  const [rejecting, setRejecting] = useState(null);
  const params = { scope: "approvals", status, page, per_page: 15 };
  const query = useQuery({ queryKey: ["hr", "approvals", params], queryFn: () => listLeaveRequests(params), placeholderData: keepPreviousData });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["hr"] });
  const approve = useMutation({
    mutationFn: (id) => approveLeave(id),
    onSuccess: () => {
      toast.success("تمت الموافقة على الطلب.");
      refresh();
    },
    onSettled: () => setApproving(null),
  });

  return (
    <>
      <div className={ui.toolbar}>
        <select className={ui.control} aria-label="حالة الطلبات" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="pending">بانتظار القرار</option>
          <option value="all">كل الطلبات</option>
          <option value="approved">الموافق عليها</option>
          <option value="rejected">المرفوضة</option>
        </select>
      </div>
      <QueryState query={query} isEmpty={(d) => d.items.length === 0} emptyIcon={ClipboardCheck} emptyText={status === "pending" ? "لا توجد طلبات بانتظار قرارك." : "لا توجد طلبات مطابقة."}>
        {({ items, meta }) => (
          <div className={ui.tableCard}>
            <div className={ui.tableWrap}>
              <table className={ui.table}>
                <thead>
                  <tr>
                    <th scope="col">الموظف</th>
                    <th scope="col">النوع</th>
                    <th scope="col">الفترة</th>
                    <th scope="col">الأيام</th>
                    <th scope="col">السبب</th>
                    <th scope="col">الحالة</th>
                    <th scope="col"><span className={kit.srOnly}>إجراءات</span></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((r) => {
                    const st = LEAVE_STATUS[r.status];
                    return (
                      <tr key={r.id}>
                        <td><span className={ui.cellMain}>{r.user.name}</span><span className={ui.cellSub}>{r.user.department ?? ""}</span></td>
                        <td>{r.leave_type.name}</td>
                        <td>{formatDate(r.start_date)} — {formatDate(r.end_date)}</td>
                        <td className={ui.num}>{formatNumber(r.days)}</td>
                        <td>{r.reason || "—"}</td>
                        <td><span className={`${ui.badge} ${ui[`badge_${st.tone}`]}`}>{st.label}</span></td>
                        <td>
                          {r.can_decide && (
                            <span className={kit.actionsCell}>
                              <button type="button" className={ui.ghostBtn} aria-label={`موافقة على إجازة ${r.user.name}`} onClick={() => setApproving(r)}>موافقة</button>
                              <button type="button" className={ui.ghostBtn} aria-label={`رفض إجازة ${r.user.name}`} onClick={() => setRejecting(r)}>رفض</button>
                            </span>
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

      <ConfirmDialog
        open={Boolean(approving)}
        title="الموافقة على الإجازة"
        message={approving ? `ستُعتمد إجازة ${approving.user.name} لمدة ${formatNumber(approving.days)} يوم عمل.` : ""}
        confirmLabel="موافقة"
        tone="success"
        busy={approve.isPending}
        onConfirm={() => approve.mutate(approving.id)}
        onClose={() => setApproving(null)}
      />
      {rejecting && <RejectModal request={rejecting} onClose={() => setRejecting(null)} onDone={refresh} />}
    </>
  );
}

function RejectModal({ request, onClose, onDone }) {
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const toast = useToast();
  const save = useMutation({
    mutationFn: () => rejectLeave(request.id, note),
    meta: { silent: true },
    onSuccess: () => {
      toast.success("تم رفض الطلب.");
      onDone();
      onClose();
    },
    onError: (err) => setError(err.fieldErrors?.note || err.message),
  });
  const submit = (e) => {
    e.preventDefault();
    if (!note.trim()) return setError("اكتب سبب الرفض ليعرفه الموظف.");
    save.mutate();
  };
  return (
    <Modal open onClose={onClose} title={`رفض إجازة ${request.user.name}`}>
      <form onSubmit={submit} noValidate style={{ display: "grid", gap: 14 }}>
        <Field label="سبب الرفض" required error={error}>
          <Textarea value={note} onChange={(e) => { setNote(e.target.value); setError(""); }} />
        </Field>
        <FormActions onCancel={onClose} submitting={save.isPending} submitLabel="رفض الطلب" />
      </form>
    </Modal>
  );
}

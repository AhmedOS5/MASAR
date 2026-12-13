"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import QueryState from "@/components/ui/QueryState";
import DeleteButton from "@/components/ui/DeleteButton";
import Modal from "@/components/ui/Modal";
import { Field, FormActions, Input } from "@/components/ui/Form";
import ui from "@/components/ui/ui.module.css";
import kit from "@/components/ui/kit.module.css";
import { useToast } from "@/components/Toast/ToastProvider";
import { createLeaveType, deleteLeaveType, listLeaveTypes, updateLeaveType } from "@/services/hr.service";
import { formatNumber } from "@/lib/format";

/** The organization's leave types and their yearly allowance (empty = no ceiling). */
export default function LeaveTypesPanel() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(null); // null | "new" | type
  const query = useQuery({ queryKey: ["hr", "leave-types"], queryFn: listLeaveTypes });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["hr"] });
  return (
    <>
      <div className={kit.spread}>
        <h2 className={kit.sectionTitle}>أنواع الإجازات</h2>
        <button type="button" className={ui.primaryBtn} onClick={() => setEditing("new")}>
          <Plus size={16} aria-hidden="true" /> نوع جديد
        </button>
      </div>
      <QueryState query={query}>
        {(types) => (
          <div className={ui.tableCard}>
            <div className={ui.tableWrap}>
              <table className={ui.table}>
                <thead>
                  <tr>
                    <th scope="col">النوع</th>
                    <th scope="col">الرصيد السنوي (أيام)</th>
                    <th scope="col"><span className={kit.srOnly}>إجراءات</span></th>
                  </tr>
                </thead>
                <tbody>
                  {types.map((t) => (
                    <tr key={t.id}>
                      <td>{t.name}</td>
                      <td className={ui.num}>{t.days_per_year == null ? "بلا سقف" : formatNumber(t.days_per_year)}</td>
                      <td>
                        <span className={kit.actionsCell}>
                          <button type="button" className={ui.ghostBtn} aria-label={`تعديل ${t.name}`} onClick={() => setEditing(t)}>تعديل</button>
                          <DeleteButton label={`حذف ${t.name}`} title="حذف نوع الإجازة" message={`سيُحذف النوع «${t.name}». لا يمكن حذف نوع استُخدم في طلبات.`} mutationFn={() => deleteLeaveType(t.id)} onDone={refresh} />
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </QueryState>
      {editing && <TypeModal type={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDone={refresh} />}
    </>
  );
}

function TypeModal({ type, onClose, onDone }) {
  const [form, setForm] = useState({ name: type?.name ?? "", days_per_year: type?.days_per_year ?? "" });
  const [errors, setErrors] = useState({});
  const toast = useToast();
  const save = useMutation({
    mutationFn: (body) => (type ? updateLeaveType(type.id, body) : createLeaveType(body)),
    meta: { silent: true },
    onSuccess: () => {
      toast.success("تم الحفظ.");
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
    if (!form.name.trim()) return setErrors({ name: "الاسم مطلوب" });
    save.mutate({ name: form.name.trim(), days_per_year: form.days_per_year });
  };
  return (
    <Modal open onClose={onClose} title={type ? "تعديل نوع الإجازة" : "نوع إجازة جديد"}>
      <form onSubmit={submit} noValidate style={{ display: "grid", gap: 14 }}>
        <Field label="الاسم" required error={errors.name}>
          <Input value={form.name} onChange={(e) => { setForm((f) => ({ ...f, name: e.target.value })); setErrors({}); }} />
        </Field>
        <Field label="الرصيد السنوي بالأيام (اتركه فارغاً لعدم وضع سقف)" error={errors.days_per_year}>
          <Input type="number" min="0" max="365" value={form.days_per_year} onChange={(e) => setForm((f) => ({ ...f, days_per_year: e.target.value }))} />
        </Field>
        <FormActions onCancel={onClose} submitting={save.isPending} submitLabel="حفظ" />
      </form>
    </Modal>
  );
}

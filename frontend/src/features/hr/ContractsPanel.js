"use client";

import { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileSignature, Plus, Search } from "lucide-react";
import QueryState from "@/components/ui/QueryState";
import Pagination from "@/components/ui/Pagination";
import DeleteButton from "@/components/ui/DeleteButton";
import Modal from "@/components/ui/Modal";
import { Field, FormActions, Input, Select, Textarea } from "@/components/ui/Form";
import ui from "@/components/ui/ui.module.css";
import kit from "@/components/ui/kit.module.css";
import { useToast } from "@/components/Toast/ToastProvider";
import usePermissions from "@/hooks/usePermissions";
import useDebounce from "@/hooks/useDebounce";
import useOptions from "@/hooks/useOptions";
import { createContract, deleteContract, listContracts, updateContract } from "@/services/hr.service";
import { listProjects } from "@/services/projects.service";
import { CONTRACT_STATE, CONTRACT_TYPE } from "@/lib/labels";
import { formatDate } from "@/lib/format";

export default function ContractsPanel() {
  const { can } = usePermissions();
  const manage = can("hr.manage");
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({ type: "all", state: "all" });
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(null); // null | "new" | contract
  const debounced = useDebounce(search);
  const params = { search: debounced, ...filters, page, per_page: 15 };
  const query = useQuery({ queryKey: ["hr", "contracts", params], queryFn: () => listContracts(params), placeholderData: keepPreviousData });
  const filter = (key) => (e) => {
    setFilters((f) => ({ ...f, [key]: e.target.value }));
    setPage(1);
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["hr"] });

  return (
    <>
      <div className={ui.toolbar}>
        <label className={ui.searchBox}>
          <Search size={16} aria-hidden="true" />
          <input className={ui.input} type="search" aria-label="بحث في العقود" placeholder="اسم الموظف أو المسمى" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        </label>
        <div className={kit.row}>
          <select className={ui.control} aria-label="نوع العقد" value={filters.type} onChange={filter("type")}>
            <option value="all">كل الأنواع</option>
            {Object.entries(CONTRACT_TYPE).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          <select className={ui.control} aria-label="حالة العقد" value={filters.state} onChange={filter("state")}>
            <option value="all">كل الحالات</option>
            {Object.entries(CONTRACT_STATE).map(([k, { label }]) => <option key={k} value={k}>{label}</option>)}
          </select>
          {manage && (
            <button type="button" className={ui.primaryBtn} onClick={() => setEditing("new")}>
              <Plus size={16} aria-hidden="true" /> عقد جديد
            </button>
          )}
        </div>
      </div>

      <QueryState query={query} isEmpty={(d) => d.items.length === 0} emptyIcon={FileSignature} emptyText="لا توجد عقود مطابقة.">
        {({ items, meta }) => (
          <div className={ui.tableCard}>
            <div className={ui.tableWrap}>
              <table className={ui.table}>
                <thead>
                  <tr>
                    <th scope="col">الموظف</th>
                    <th scope="col">النوع</th>
                    <th scope="col">المدة</th>
                    <th scope="col">المشروع</th>
                    <th scope="col">الحالة</th>
                    {manage && <th scope="col"><span className={kit.srOnly}>إجراءات</span></th>}
                  </tr>
                </thead>
                <tbody>
                  {items.map((c) => {
                    const st = CONTRACT_STATE[c.state];
                    return (
                      <tr key={c.id}>
                        <td><span className={ui.cellMain}>{c.user.name}</span><span className={ui.cellSub}>{c.position || c.user.job_title || c.user.department || ""}</span></td>
                        <td>{CONTRACT_TYPE[c.contract_type]}</td>
                        <td>{formatDate(c.start_date)} — {c.end_date ? formatDate(c.end_date) : "مفتوح"}</td>
                        <td>{c.project?.name ?? "—"}</td>
                        <td><span className={`${ui.badge} ${ui[`badge_${st.tone}`]}`}>{st.label}</span></td>
                        {manage && (
                          <td>
                            <span className={kit.actionsCell}>
                              <button type="button" className={ui.ghostBtn} aria-label={`تعديل عقد ${c.user.name}`} onClick={() => setEditing(c)}>تعديل</button>
                              <DeleteButton label={`حذف عقد ${c.user.name}`} title="حذف العقد" message="سيُحذف سجل العقد نهائياً." mutationFn={() => deleteContract(c.id)} onDone={refresh} />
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

      {editing && <ContractModal contract={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDone={refresh} />}
    </>
  );
}

function ContractModal({ contract, onClose, onDone }) {
  const editing = Boolean(contract);
  const [form, setForm] = useState({
    user_id: contract ? String(contract.user.id) : "",
    contract_type: contract?.contract_type ?? "fixed_term",
    start_date: contract?.start_date ?? "",
    end_date: contract?.end_date ?? "",
    position: contract?.position ?? "",
    project_id: contract?.project ? String(contract.project.id) : "",
    notes: contract?.notes ?? "",
  });
  const [errors, setErrors] = useState({});
  const toast = useToast();
  const { list } = useOptions();
  const projects = useQuery({ queryKey: ["projects", "picker"], queryFn: () => listProjects({ per_page: 100 }) });
  const set = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setErrors((er) => ({ ...er, [k]: undefined }));
  };
  const save = useMutation({
    mutationFn: (body) => (editing ? updateContract(contract.id, body) : createContract(body)),
    meta: { silent: true },
    onSuccess: () => {
      toast.success(editing ? "تم تحديث العقد." : "تمت إضافة العقد.");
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
    if (!editing && !form.user_id) missing.user_id = "الموظف مطلوب";
    if (!form.start_date) missing.start_date = "تاريخ البداية مطلوب";
    if (form.contract_type !== "permanent" && !form.end_date) missing.end_date = "هذا النوع يحتاج تاريخ نهاية";
    if (Object.keys(missing).length) return setErrors(missing);
    const body = { contract_type: form.contract_type, start_date: form.start_date, end_date: form.end_date || null, position: form.position, project_id: form.project_id || null, notes: form.notes };
    save.mutate(editing ? body : { ...body, user_id: Number(form.user_id) });
  };
  return (
    <Modal open onClose={onClose} title={editing ? `تعديل عقد ${contract.user.name}` : "عقد جديد"}>
      <form onSubmit={submit} noValidate style={{ display: "grid", gap: 14 }}>
        {!editing && (
          <Field label="الموظف" required error={errors.user_id}>
            <Select value={form.user_id} onChange={set("user_id")} placeholder="اختر الموظف" options={list("employees")} />
          </Field>
        )}
        <Field label="نوع العقد" required error={errors.contract_type}>
          <Select value={form.contract_type} onChange={set("contract_type")} options={Object.entries(CONTRACT_TYPE).map(([value, label]) => ({ value, label }))} />
        </Field>
        <Field label="تاريخ البداية" required error={errors.start_date}>
          <Input type="date" value={form.start_date} onChange={set("start_date")} />
        </Field>
        <Field label="تاريخ النهاية" required={form.contract_type !== "permanent"} error={errors.end_date}>
          <Input type="date" value={form.end_date} onChange={set("end_date")} />
        </Field>
        <Field label="المسمى في العقد" error={errors.position}>
          <Input value={form.position} onChange={set("position")} />
        </Field>
        <Field label="المشروع الممول" error={errors.project_id}>
          <Select value={form.project_id} onChange={set("project_id")} placeholder="بدون" options={(projects.data?.items ?? []).map((p) => ({ value: String(p.id), label: p.name }))} />
        </Field>
        <Field label="ملاحظات" error={errors.notes}>
          <Textarea value={form.notes} onChange={set("notes")} />
        </Field>
        <FormActions onCancel={onClose} submitting={save.isPending} submitLabel={editing ? "حفظ" : "إضافة"} />
      </form>
    </Modal>
  );
}

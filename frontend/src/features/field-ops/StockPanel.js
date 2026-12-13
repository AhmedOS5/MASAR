"use client";

import { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Boxes, Plus, Search } from "lucide-react";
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
import { addStockMovement, createStockItem, deleteStockItem, listStock, listStockMovements } from "@/services/fieldops.service";
import { listProjects } from "@/services/projects.service";
import { formatDateTime, formatNumber } from "@/lib/format";

const KIND = { in: "وارد", out: "صادر (توزيع)", adjust: "تسوية" };

export default function StockPanel() {
  const { can } = usePermissions();
  const manage = can("field_ops.manage");
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [project, setProject] = useState("all");
  const [low, setLow] = useState(false);
  const [page, setPage] = useState(1);
  const [modal, setModal] = useState(null); // { type: "new" } | { type: "in" | "adjust" | "history", item }
  const debounced = useDebounce(search);
  const params = { search: debounced, project_id: project, low: low ? "1" : undefined, page, per_page: 15 };
  const query = useQuery({ queryKey: ["stock", params], queryFn: () => listStock(params), placeholderData: keepPreviousData });
  const projects = useQuery({ queryKey: ["projects", "picker"], queryFn: () => listProjects({ per_page: 100 }) });
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["stock"] });
    queryClient.invalidateQueries({ queryKey: ["field-ops"] });
  };

  return (
    <>
      <div className={ui.toolbar}>
        <label className={ui.searchBox}>
          <Search size={16} aria-hidden="true" />
          <input
            className={ui.input}
            type="search"
            aria-label="بحث في المخزون"
            placeholder="اسم الصنف"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <div className={kit.row}>
          <select className={ui.control} aria-label="المشروع" value={project} onChange={(e) => { setProject(e.target.value); setPage(1); }}>
            <option value="all">كل المشاريع</option>
            {(projects.data?.items ?? []).map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <label className={kit.row}>
            <input type="checkbox" checked={low} onChange={(e) => { setLow(e.target.checked); setPage(1); }} />
            <span>تحت الحد الأدنى فقط</span>
          </label>
          {manage && (
            <button type="button" className={ui.primaryBtn} onClick={() => setModal({ type: "new" })}>
              <Plus size={16} aria-hidden="true" /> صنف جديد
            </button>
          )}
        </div>
      </div>

      <QueryState query={query} isEmpty={(d) => d.items.length === 0} emptyIcon={Boxes} emptyText="لا توجد أصناف في المخزون بعد.">
        {({ items, meta }) => (
          <div className={ui.tableCard}>
            <div className={ui.tableWrap}>
              <table className={ui.table}>
                <thead>
                  <tr>
                    <th scope="col">الصنف</th>
                    <th scope="col">المشروع</th>
                    <th scope="col">الرصيد</th>
                    <th scope="col">الحد الأدنى</th>
                    <th scope="col"><span className={kit.srOnly}>إجراءات</span></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((i) => (
                    <tr key={i.id}>
                      <td><span className={ui.cellMain}>{i.name}</span><span className={ui.cellSub}>{i.unit}</span></td>
                      <td>{i.project.name}</td>
                      <td className={ui.num}>
                        {formatNumber(i.balance)} {i.low && <span className={`${ui.badge} ${ui.badge_warning}`}>منخفض</span>}
                      </td>
                      <td className={ui.num}>{i.min_level == null ? "—" : formatNumber(i.min_level)}</td>
                      <td>
                        <span className={kit.actionsCell}>
                          {manage && <button type="button" className={ui.ghostBtn} onClick={() => setModal({ type: "in", item: i })}>استلام وارد</button>}
                          {manage && <button type="button" className={ui.ghostBtn} onClick={() => setModal({ type: "adjust", item: i })}>تسوية</button>}
                          <button type="button" className={ui.ghostBtn} onClick={() => setModal({ type: "history", item: i })}>الحركات</button>
                          {manage && (
                            <DeleteButton
                              label={`حذف ${i.name}`}
                              title="حذف الصنف"
                              message={`سيُحذف الصنف «${i.name}». لا يمكن حذف صنف له حركات أو مرتبط بتوزيع.`}
                              mutationFn={() => deleteStockItem(i.id)}
                              onDone={refresh}
                            />
                          )}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={meta.current_page ?? page} lastPage={meta.last_page ?? 1} onChange={setPage} />
          </div>
        )}
      </QueryState>

      {modal?.type === "new" && <NewItemModal onClose={() => setModal(null)} onDone={refresh} />}
      {(modal?.type === "in" || modal?.type === "adjust") && <MovementModal kind={modal.type} item={modal.item} onClose={() => setModal(null)} onDone={refresh} />}
      {modal?.type === "history" && <HistoryModal item={modal.item} onClose={() => setModal(null)} />}
    </>
  );
}

function NewItemModal({ onClose, onDone }) {
  const [form, setForm] = useState({ project_id: "", name: "", unit: "", min_level: "" });
  const [errors, setErrors] = useState({});
  const toast = useToast();
  const projects = useQuery({ queryKey: ["projects", "picker"], queryFn: () => listProjects({ per_page: 100 }) });
  const save = useMutation({
    mutationFn: (body) => createStockItem(body),
    meta: { silent: true },
    onSuccess: () => {
      toast.success("تمت إضافة الصنف.");
      onDone();
      onClose();
    },
    onError: (err) => {
      setErrors(err.fieldErrors || {});
      toast.error(err.message);
    },
  });
  const set = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setErrors((er) => ({ ...er, [k]: undefined }));
  };
  const submit = (e) => {
    e.preventDefault();
    const missing = {};
    if (!form.project_id) missing.project_id = "المشروع مطلوب";
    if (!form.name.trim()) missing.name = "اسم الصنف مطلوب";
    if (Object.keys(missing).length) return setErrors(missing);
    save.mutate({ project_id: Number(form.project_id), name: form.name.trim(), unit: form.unit.trim() || undefined, min_level: form.min_level });
  };
  return (
    <Modal open onClose={onClose} title="صنف جديد في المخزون">
      <form onSubmit={submit} noValidate style={{ display: "grid", gap: 14 }}>
        <Field label="المشروع" required error={errors.project_id}>
          <Select value={form.project_id} onChange={set("project_id")} placeholder="اختر المشروع" options={(projects.data?.items ?? []).map((p) => ({ value: String(p.id), label: p.name }))} />
        </Field>
        <Field label="اسم الصنف" required error={errors.name}>
          <Input value={form.name} onChange={set("name")} />
        </Field>
        <Field label="وحدة القياس" error={errors.unit}>
          <Input value={form.unit} onChange={set("unit")} placeholder="طرد، قطعة، لتر…" />
        </Field>
        <Field label="الحد الأدنى (للتنبيه)" error={errors.min_level}>
          <Input type="number" min="0" value={form.min_level} onChange={set("min_level")} />
        </Field>
        <FormActions onCancel={onClose} submitting={save.isPending} submitLabel="إضافة" />
      </form>
    </Modal>
  );
}

function MovementModal({ kind, item, onClose, onDone }) {
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState({});
  const toast = useToast();
  const save = useMutation({
    mutationFn: (body) => addStockMovement(item.id, body),
    meta: { silent: true },
    onSuccess: () => {
      toast.success(kind === "in" ? "سُجّل الوارد." : "سُجّلت التسوية.");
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
    const n = Number(quantity);
    if (!quantity || !Number.isInteger(n) || n === 0) return setErrors({ quantity: "أدخل عدداً صحيحاً غير صفر" });
    save.mutate({ kind, quantity: n, note });
  };
  return (
    <Modal open onClose={onClose} title={kind === "in" ? `استلام وارد — ${item.name}` : `تسوية الرصيد — ${item.name}`}>
      <form onSubmit={submit} noValidate style={{ display: "grid", gap: 14 }}>
        <p className={ui.bodyText}>الرصيد الحالي: {formatNumber(item.balance)} {item.unit}</p>
        <Field label={kind === "in" ? "الكمية الواردة" : "فرق الرصيد (سالب للنقص)"} required error={errors.quantity}>
          <Input type="number" value={quantity} onChange={(e) => { setQuantity(e.target.value); setErrors({}); }} />
        </Field>
        <Field label={kind === "in" ? "ملاحظة (رقم الفاتورة أو المورّد)" : "سبب التسوية"} required={kind === "adjust"} error={errors.note}>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <FormActions onCancel={onClose} submitting={save.isPending} submitLabel="تسجيل" />
      </form>
    </Modal>
  );
}

function HistoryModal({ item, onClose }) {
  const [page, setPage] = useState(1);
  const query = useQuery({ queryKey: ["stock", "movements", item.id, page], queryFn: () => listStockMovements(item.id, { page, per_page: 10 }), placeholderData: keepPreviousData });
  return (
    <Modal open onClose={onClose} title={`حركات ${item.name}`}>
      <QueryState query={query} isEmpty={(d) => d.items.length === 0} emptyText="لا توجد حركات بعد.">
        {({ items, meta }) => (
          <>
            <div className={ui.tableWrap}>
              <table className={ui.table}>
                <thead>
                  <tr>
                    <th scope="col">النوع</th>
                    <th scope="col">الكمية</th>
                    <th scope="col">التفاصيل</th>
                    <th scope="col">التاريخ</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((m) => (
                    <tr key={m.id}>
                      <td>{KIND[m.kind] ?? m.kind}</td>
                      <td className={ui.num}>{m.delta > 0 ? `+${formatNumber(m.delta)}` : formatNumber(m.delta)}</td>
                      <td>{[m.distribution?.code, m.note, m.created_by].filter(Boolean).join(" — ") || "—"}</td>
                      <td>{formatDateTime(m.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={meta.current_page ?? page} lastPage={meta.last_page ?? 1} onChange={setPage} />
          </>
        )}
      </QueryState>
    </Modal>
  );
}

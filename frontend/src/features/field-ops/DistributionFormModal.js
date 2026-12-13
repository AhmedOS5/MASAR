"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Modal from "@/components/ui/Modal";
import { Field, FormActions, Input, Select, Textarea } from "@/components/ui/Form";
import { useToast } from "@/components/Toast/ToastProvider";
import useOptions from "@/hooks/useOptions";
import { createDistribution, listStock, updateDistribution } from "@/services/fieldops.service";
import { listProjects } from "@/services/projects.service";

const today = () => new Date().toISOString().slice(0, 10);

const fromDistribution = (d) => ({
  project_id: d?.project?.id ? String(d.project.id) : "",
  title: d?.title ?? "",
  aid_type: d?.aid_type ?? "",
  region: d?.region ?? "",
  location: d?.location ?? "",
  scheduled_date: d?.scheduled_date ?? today(),
  planned_count: d?.planned_count ?? "",
  quantity_per_recipient: d?.quantity_per_recipient ?? 1,
  stock_item_id: d?.stock_item?.id ? String(d.stock_item.id) : "",
  notes: d?.notes ?? "",
});

/** New distribution (no `distribution`) or edit one that is still open. The project is chosen once and never changes. */
export default function DistributionFormModal({ open, onClose, distribution, onSaved }) {
  const editing = Boolean(distribution);
  const [form, setForm] = useState(() => fromDistribution(distribution));
  const [errors, setErrors] = useState({});
  const toast = useToast();
  const queryClient = useQueryClient();
  const { list } = useOptions();
  const projects = useQuery({ queryKey: ["projects", "picker"], queryFn: () => listProjects({ per_page: 100 }), enabled: !editing });
  const stock = useQuery({
    queryKey: ["stock", "picker", form.project_id],
    queryFn: () => listStock({ project_id: form.project_id, per_page: 100 }),
    enabled: Boolean(form.project_id),
  });

  const set = (k) => (e) => {
    setForm((f) => ({ ...f, [k]: e.target.value, ...(k === "project_id" ? { stock_item_id: "" } : {}) }));
    setErrors((er) => ({ ...er, [k]: undefined }));
  };

  const save = useMutation({
    mutationFn: (body) => (editing ? updateDistribution(distribution.id, body) : createDistribution(body)),
    meta: { silent: true },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["distributions"] });
      queryClient.invalidateQueries({ queryKey: ["distribution"] });
      queryClient.invalidateQueries({ queryKey: ["field-ops"] });
      toast.success(editing ? "تم تحديث التوزيع." : "تم إنشاء التوزيع.");
      onSaved?.(res?.data);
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
    if (!editing && !form.project_id) missing.project_id = "المشروع مطلوب";
    if (!form.title.trim()) missing.title = "عنوان التوزيع مطلوب";
    if (!form.aid_type.trim()) missing.aid_type = "نوع المساعدة مطلوب";
    if (!form.scheduled_date) missing.scheduled_date = "التاريخ مطلوب";
    if (Object.keys(missing).length) return setErrors(missing);
    const body = {
      title: form.title.trim(),
      aid_type: form.aid_type.trim(),
      region: form.region,
      location: form.location,
      scheduled_date: form.scheduled_date,
      planned_count: form.planned_count,
      quantity_per_recipient: Number(form.quantity_per_recipient) || 1,
      stock_item_id: form.stock_item_id || null,
      notes: form.notes,
    };
    save.mutate(editing ? body : { ...body, project_id: Number(form.project_id) });
  };

  return (
    <Modal open={open} onClose={onClose} title={editing ? "تعديل التوزيع" : "توزيع جديد"}>
      <form onSubmit={submit} noValidate style={{ display: "grid", gap: 14 }}>
        {!editing && (
          <Field label="المشروع" required error={errors.project_id}>
            <Select value={form.project_id} onChange={set("project_id")} placeholder="اختر المشروع" options={(projects.data?.items ?? []).map((p) => ({ value: String(p.id), label: p.name }))} />
          </Field>
        )}
        <Field label="عنوان التوزيع" required error={errors.title}>
          <Input value={form.title} onChange={set("title")} />
        </Field>
        <Field label="نوع المساعدة" required error={errors.aid_type}>
          <Input value={form.aid_type} onChange={set("aid_type")} placeholder="طرود غذائية، قسائم، بطانيات…" />
        </Field>
        <Field label="التاريخ" required error={errors.scheduled_date}>
          <Input type="date" value={form.scheduled_date} onChange={set("scheduled_date")} />
        </Field>
        <Field label="المنطقة" error={errors.region}>
          <Select value={form.region} onChange={set("region")} placeholder="اختر المنطقة" options={list("regions")} />
        </Field>
        <Field label="موقع التوزيع" error={errors.location}>
          <Input value={form.location} onChange={set("location")} />
        </Field>
        <Field label="عدد الأسر المتوقع" error={errors.planned_count}>
          <Input type="number" min="0" value={form.planned_count} onChange={set("planned_count")} />
        </Field>
        <Field label="الكمية لكل مستفيد" error={errors.quantity_per_recipient}>
          <Input type="number" min="1" value={form.quantity_per_recipient} onChange={set("quantity_per_recipient")} />
        </Field>
        <Field label="صنف المخزون الذي تخرج منه المواد" error={errors.stock_item_id}>
          <Select
            value={form.stock_item_id}
            onChange={set("stock_item_id")}
            placeholder={form.project_id ? "بدون ربط بالمخزون" : "اختر المشروع أولاً"}
            options={(stock.data?.items ?? []).map((i) => ({ value: String(i.id), label: `${i.name} (المتاح ${i.balance} ${i.unit})` }))}
            disabled={!form.project_id}
          />
        </Field>
        <Field label="ملاحظات" error={errors.notes}>
          <Textarea value={form.notes} onChange={set("notes")} />
        </Field>
        <FormActions onCancel={onClose} submitting={save.isPending} submitLabel={editing ? "حفظ التعديلات" : "إنشاء التوزيع"} />
      </form>
    </Modal>
  );
}

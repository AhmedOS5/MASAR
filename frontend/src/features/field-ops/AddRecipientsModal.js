"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Modal from "@/components/ui/Modal";
import QueryState from "@/components/ui/QueryState";
import { Field, FormActions, Select } from "@/components/ui/Form";
import ui from "@/components/ui/ui.module.css";
import kit from "@/components/ui/kit.module.css";
import { useToast } from "@/components/Toast/ToastProvider";
import useDebounce from "@/hooks/useDebounce";
import useOptions from "@/hooks/useOptions";
import { addRecipients } from "@/services/fieldops.service";
import { listBeneficiaries } from "@/services/projects.service";

/** Put beneficiaries of the distribution's project on its list: everyone active (optionally one region), or hand-picked. */
export default function AddRecipientsModal({ distribution, onClose }) {
  const [mode, setMode] = useState("all");
  const [region, setRegion] = useState("");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState(new Set());
  const [error, setError] = useState("");
  const debounced = useDebounce(search);
  const toast = useToast();
  const queryClient = useQueryClient();
  const { list } = useOptions();
  const candidates = useQuery({
    queryKey: ["beneficiaries", "picker", distribution.project.id, debounced],
    queryFn: () => listBeneficiaries(distribution.project.id, { search: debounced, status: "active", per_page: 50 }),
    enabled: mode === "pick",
  });

  const save = useMutation({
    mutationFn: (body) => addRecipients(distribution.id, body),
    meta: { silent: true },
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: ["distribution", distribution.id] });
      queryClient.invalidateQueries({ queryKey: ["distributions"] });
      toast.success(`أُضيف ${r.added} مستفيداً${r.already_listed ? ` (${r.already_listed} مدرجون مسبقاً)` : ""}.`);
      onClose();
    },
    onError: (err) => setError(err.message),
  });

  const toggle = (id) =>
    setPicked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const submit = (e) => {
    e.preventDefault();
    setError("");
    if (mode === "all") return save.mutate({ all: true, region: region || undefined });
    if (picked.size === 0) return setError("اختر مستفيداً واحداً على الأقل.");
    save.mutate({ beneficiary_ids: [...picked] });
  };

  return (
    <Modal open onClose={onClose} title="إضافة مستفيدين إلى التوزيع">
      <form onSubmit={submit} noValidate style={{ display: "grid", gap: 14 }}>
        <fieldset style={{ border: "none", padding: 0, margin: 0, display: "grid", gap: 8 }}>
          <legend className={ui.label}>من يُضاف؟</legend>
          <label className={kit.pick}>
            <input type="radio" name="mode" checked={mode === "all"} onChange={() => setMode("all")} />
            <span>كل المستفيدين النشطين في المشروع</span>
          </label>
          <label className={kit.pick}>
            <input type="radio" name="mode" checked={mode === "pick"} onChange={() => setMode("pick")} />
            <span>اختيار مستفيدين بأسمائهم</span>
          </label>
        </fieldset>

        {mode === "all" && (
          <Field label="حصر الإضافة في منطقة (اختياري)">
            <Select value={region} onChange={(e) => setRegion(e.target.value)} placeholder="كل المناطق" options={list("regions")} />
          </Field>
        )}

        {mode === "pick" && (
          <>
            <input className={ui.input} type="search" aria-label="بحث في مستفيدي المشروع" placeholder="الاسم أو رقم الهوية أو الرمز" value={search} onChange={(e) => setSearch(e.target.value)} />
            <QueryState query={candidates} isEmpty={(d) => d.items.length === 0} emptyText="لا يوجد مستفيدون نشطون مطابقون.">
              {({ items }) => (
                <div className={kit.pickList} role="group" aria-label="مستفيدو المشروع">
                  {items.map((b) => (
                    <label key={b.id} className={kit.pick}>
                      <input type="checkbox" checked={picked.has(b.id)} onChange={() => toggle(b.id)} />
                      <span>{b.full_name} <span className={ui.cellSub}>{b.code}{b.region ? ` — ${b.region}` : ""}</span></span>
                    </label>
                  ))}
                </div>
              )}
            </QueryState>
          </>
        )}

        {error && <span className={ui.fieldError} role="alert">{error}</span>}
        <FormActions onCancel={onClose} submitting={save.isPending} submitLabel={mode === "pick" ? `إضافة (${picked.size})` : "إضافة الكل"} />
      </form>
    </Modal>
  );
}

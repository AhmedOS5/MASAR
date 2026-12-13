import { z, dateOnly, id, nullableDate, nullableId, nullableText, text } from "../../lib/validate.js";

export const CONTRACT_TYPES = ["permanent", "fixed_term", "project_funded", "consultant"];
/** Types that must say when they end. */
export const FIXED_END = ["fixed_term", "project_funded", "consultant"];
export const LEAVE_STATUSES = ["pending", "approved", "rejected", "cancelled"];

const requiredDate = () => dateOnly().refine((v) => v !== undefined, { message: "الحقل مطلوب." });

export const contractSchema = z.object({
  user_id: id(),
  contract_type: z.enum(CONTRACT_TYPES),
  start_date: requiredDate(),
  end_date: nullableDate().optional(),
  position: nullableText(150).optional(),
  project_id: nullableId().optional(),
  notes: nullableText(5000).optional(),
});
export const updateContractSchema = z.object({
  contract_type: z.enum(CONTRACT_TYPES).optional(),
  start_date: requiredDate().optional(),
  end_date: nullableDate().optional(),
  position: nullableText(150).optional(),
  project_id: nullableId().optional(),
  notes: nullableText(5000).optional(),
});

const allowance = () => z.preprocess((v) => (v === "" || v === null ? null : v), z.coerce.number().int().min(0).max(365).nullable());
export const leaveTypeSchema = z.object({ name: text(100), days_per_year: allowance().optional() });
export const updateLeaveTypeSchema = z.object({ name: text(100).optional(), days_per_year: allowance().optional() });

export const leaveRequestSchema = z.object({
  leave_type_id: id(),
  start_date: requiredDate(),
  end_date: requiredDate(),
  reason: nullableText(1000).optional(),
});

export const decisionSchema = z.object({ note: nullableText(500).optional() });

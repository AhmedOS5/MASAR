import { z, dateOnly, id, nullableId, nullableText, optId, text } from "../../lib/validate.js";

export const DISTRIBUTION_STATUSES = ["planned", "in_progress", "completed", "cancelled"];
export const RECIPIENT_STATUSES = ["pending", "received", "absent"];

const requiredDate = () => dateOnly().refine((v) => v !== undefined, { message: "الحقل مطلوب." });
const count = (min = 0, max = 1_000_000) => z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number().int().min(min).max(max));
const nullableCount = () => z.preprocess((v) => (v === "" || v === null ? null : v), z.coerce.number().int().min(0).max(1_000_000).nullable());

export const createDistributionSchema = z.object({
  project_id: id(),
  title: text(255),
  aid_type: text(120),
  region: nullableText(100).optional(),
  location: nullableText(255).optional(),
  scheduled_date: requiredDate(),
  planned_count: nullableCount().optional(),
  quantity_per_recipient: count(1).optional(),
  stock_item_id: nullableId().optional(),
  notes: nullableText(5000).optional(),
});

// PUT merges: only what is present changes. The project never changes.
export const updateDistributionSchema = z.object({
  title: text(255).optional(),
  aid_type: text(120).optional(),
  region: nullableText(100).optional(),
  location: nullableText(255).optional(),
  scheduled_date: requiredDate().optional(),
  planned_count: nullableCount().optional(),
  quantity_per_recipient: count(1).optional(),
  stock_item_id: nullableId().optional(),
  notes: nullableText(5000).optional(),
});

export const statusSchema = z.object({ status: z.enum(["in_progress", "completed", "cancelled"]) });

export const addRecipientsSchema = z
  .object({
    beneficiary_ids: z.array(id()).max(500).optional(),
    all: z.boolean().optional(), // every active, unarchived beneficiary of the project
    region: nullableText(100).optional(), // narrows `all`
  })
  .refine((v) => v.all === true || (v.beneficiary_ids?.length ?? 0) > 0, { message: "اختر مستفيداً واحداً على الأقل.", path: ["beneficiary_ids"] });

export const recipientPatchSchema = z.object({
  status: z.enum(RECIPIENT_STATUSES),
  quantity: optId().optional(),
  note: nullableText(500).optional(),
});

export const stockItemSchema = z.object({
  project_id: id(),
  name: text(150),
  unit: text(40).optional(),
  min_level: nullableCount().optional(),
});
export const updateStockItemSchema = z.object({ name: text(150).optional(), unit: text(40).optional(), min_level: nullableCount().optional() });

export const movementSchema = z.object({
  kind: z.enum(["in", "adjust"]),
  quantity: z.coerce.number().int().min(-1_000_000).max(1_000_000),
  note: nullableText(500).optional(),
});

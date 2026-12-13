// Leave: types with a yearly allowance (working days, weekend excluded), requests, approvals and balances.
//   anyone with leave.create asks; anyone with leave.approve decides — never on their own request;
//   hr.view sees everybody's leave; hr.manage edits the leave types.
// A request counts against the allowance of the year it STARTS in; pending requests already reserve their days.
import { ValidationError, conflict, forbidden, notFound } from "../../lib/errors.js";
import { writeAudit } from "../../lib/audit.js";
import { hasFilter, pageParams, paginate } from "../../lib/pagination.js";
import { iso, nowIso } from "../../lib/time.js";
import { paramId, parse } from "../../lib/validate.js";
import { usersWithPermission } from "../auth/members.js";
import { notifyUsers } from "../notifications/service.js";
import { unitGuard } from "../units/guard.js";
import { decisionSchema, leaveRequestSchema, leaveTypeSchema, updateLeaveTypeSchema } from "./schema.js";
import { todayUtc, workingDays } from "./leave-days.js";

const DEFAULT_TYPES = [
  { name: "إجازة سنوية", days_per_year: 14 },
  { name: "إجازة مرضية", days_per_year: 14 },
  { name: "إجازة طارئة", days_per_year: 3 },
  { name: "إجازة بدون راتب", days_per_year: null },
];
const isUnique = (err) => /unique|duplicate/i.test(String(err?.message));

export default async function leaveRoutes(app) {
  const { db } = app;
  const can = unitGuard(app, "hr", "الموارد البشرية");

  /** Every organization starts with the usual types (editable); created on first use. */
  async function ensureTypes(organizationId) {
    const any = await db("leave_types").where({ organization_id: organizationId }).first("id");
    if (any) return;
    await db("leave_types").insert(DEFAULT_TYPES.map((t, i) => ({ organization_id: organizationId, ...t, sort_order: i }))).onConflict(["organization_id", "name"]).ignore();
  }
  const typesOf = async (organizationId) => {
    await ensureTypes(organizationId);
    return db("leave_types").where({ organization_id: organizationId }).orderBy(["sort_order", "id"]);
  };
  const toType = (t) => ({ id: t.id, name: t.name, days_per_year: t.days_per_year });

  /** [{ leave_type, allowance, used, pending, remaining }] for one person and year. */
  async function balances(organizationId, userId, year) {
    const types = await typesOf(organizationId);
    const rows = await db("leave_requests")
      .where({ organization_id: organizationId, user_id: userId })
      .whereIn("status", ["approved", "pending"])
      .whereBetween("start_date", [`${year}-01-01`, `${year}-12-31`])
      .groupBy("leave_type_id", "status")
      .select("leave_type_id", "status")
      .sum({ days: "days" });
    const sum = (typeId, status) => Number(rows.find((r) => r.leave_type_id === typeId && r.status === status)?.days ?? 0);
    return types.map((t) => {
      const used = sum(t.id, "approved");
      const pending = sum(t.id, "pending");
      return { leave_type: toType(t), allowance: t.days_per_year, used, pending, remaining: t.days_per_year == null ? null : Math.max(0, t.days_per_year - used - pending) };
    });
  }

  const query = () =>
    db("leave_requests as l")
      .join("users as u", "u.id", "l.user_id")
      .join("leave_types as t", "t.id", "l.leave_type_id")
      .leftJoin("users as d", "d.id", "l.decided_by")
      .select("l.*", "u.name as user_name", "u.department as user_department", "t.name as type_name", "d.name as decided_by_name");

  const toRequest = (l, auth) => ({
    id: l.id,
    user: { id: l.user_id, name: l.user_name, department: l.user_department },
    leave_type: { id: l.leave_type_id, name: l.type_name },
    start_date: l.start_date,
    end_date: l.end_date,
    days: l.days,
    reason: l.reason,
    status: l.status,
    decided_by: l.decided_by ? { id: l.decided_by, name: l.decided_by_name } : null,
    decided_at: iso(l.decided_at),
    decision_note: l.decision_note,
    created_at: iso(l.created_at),
    // what the caller may do with it (the buttons follow this; the routes enforce it)
    can_decide: l.status === "pending" && l.user_id !== auth.userId && auth.can("leave.approve"),
    can_cancel: l.user_id === auth.userId && (l.status === "pending" || (l.status === "approved" && l.start_date >= todayUtc())),
  });

  async function findRequest(auth, id) {
    const l = await query().where({ "l.id": id, "l.organization_id": auth.organizationId }).first();
    if (!l) throw notFound("الطلب غير موجود.");
    return l;
  }

  // ------------------------------------------------------------------------------------------ types
  app.get("/leave/types", can("leave.view"), async (request) => ({ data: (await typesOf(request.auth.organizationId)).map(toType) }));

  app.post("/leave/types", can("hr.manage"), async (request, reply) => {
    const { auth } = request;
    const input = parse(leaveTypeSchema, request.body);
    await ensureTypes(auth.organizationId);
    const last = await db("leave_types").where({ organization_id: auth.organizationId }).max({ m: "sort_order" }).first();
    try {
      const [{ id }] = await db("leave_types").insert({ organization_id: auth.organizationId, name: input.name, days_per_year: input.days_per_year ?? null, sort_order: Number(last?.m ?? 0) + 1 }, ["id"]);
      return reply.status(201).send({ data: toType(await db("leave_types").where({ id }).first()) });
    } catch (err) {
      if (isUnique(err)) throw new ValidationError({ name: ["يوجد نوع إجازة بهذا الاسم."] });
      throw err;
    }
  });

  app.put("/leave/types/:id", can("hr.manage"), async (request) => {
    const { auth } = request;
    const t = await db("leave_types").where({ id: paramId(request.params.id), organization_id: auth.organizationId }).first();
    if (!t) throw notFound("نوع الإجازة غير موجود.");
    const input = parse(updateLeaveTypeSchema, request.body);
    const patch = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.days_per_year !== undefined) patch.days_per_year = input.days_per_year;
    try {
      if (Object.keys(patch).length) await db("leave_types").where({ id: t.id }).update({ ...patch, updated_at: nowIso() });
    } catch (err) {
      if (isUnique(err)) throw new ValidationError({ name: ["يوجد نوع إجازة بهذا الاسم."] });
      throw err;
    }
    return { data: toType(await db("leave_types").where({ id: t.id }).first()) };
  });

  app.delete("/leave/types/:id", can("hr.manage"), async (request, reply) => {
    const { auth } = request;
    const t = await db("leave_types").where({ id: paramId(request.params.id), organization_id: auth.organizationId }).first();
    if (!t) throw notFound("نوع الإجازة غير موجود.");
    if (await db("leave_requests").where({ leave_type_id: t.id }).first("id")) throw conflict("لا يمكن حذف نوع استُخدم في طلبات.");
    await db("leave_types").where({ id: t.id }).del();
    return reply.status(204).send();
  });

  // ------------------------------------------------------------------------------------------ balances
  // ?year (default: this year) &user_id (someone else: needs hr.view)
  app.get("/leave/balance", can("leave.view"), async (request) => {
    const { auth } = request;
    const year = Number(request.query.year) || new Date().getUTCFullYear();
    let userId = auth.userId;
    if (hasFilter(request.query.user_id) && Number(request.query.user_id) !== auth.userId) {
      if (!auth.can("hr.view")) throw forbidden();
      userId = Number(request.query.user_id) || 0;
      if (!(await db("users").where({ id: userId, organization_id: auth.organizationId }).first("id"))) throw notFound("الموظف غير موجود.");
    }
    return { data: { year, user_id: userId, balances: await balances(auth.organizationId, userId, year) } };
  });

  // ------------------------------------------------------------------------------------------ requests
  // ?scope=mine (default) | approvals (others' requests, needs leave.approve) | all (needs hr.view)  &status &user_id
  app.get("/leave/requests", can("leave.view"), async (request) => {
    const { auth } = request;
    const q = request.query;
    const scope = q.scope ?? "mine";
    const qb = query().where("l.organization_id", auth.organizationId);
    if (scope === "mine") qb.where("l.user_id", auth.userId);
    else if (scope === "approvals") {
      if (!auth.can("leave.approve")) throw forbidden();
      qb.whereNot("l.user_id", auth.userId);
    } else if (scope === "all") {
      if (!auth.can("hr.view")) throw forbidden();
    } else throw new ValidationError({ scope: ["قيمة غير صالحة."] });
    if (hasFilter(q.status)) qb.where("l.status", String(q.status));
    if (scope !== "mine" && hasFilter(q.user_id)) qb.where("l.user_id", Number(q.user_id) || 0);
    qb.orderBy([{ column: "l.created_at", order: "desc" }, { column: "l.id", order: "desc" }]);
    return paginate(qb, pageParams(q), (rows) => rows.map((r) => toRequest(r, auth)));
  });

  app.post("/leave/requests", can("leave.create"), async (request, reply) => {
    const { auth } = request;
    const input = parse(leaveRequestSchema, request.body);
    if (input.end_date < input.start_date) throw new ValidationError({ end_date: ["تاريخ النهاية يجب ألا يسبق تاريخ البداية."] });
    const type = await db("leave_types").where({ id: input.leave_type_id, organization_id: auth.organizationId }).first();
    if (!type) throw new ValidationError({ leave_type_id: ["نوع الإجازة غير موجود."] });
    const days = workingDays(input.start_date, input.end_date);
    if (days < 1) throw new ValidationError({ end_date: ["المدة المختارة كلها عطلة نهاية أسبوع."] });
    const clash = await db("leave_requests")
      .where({ organization_id: auth.organizationId, user_id: auth.userId })
      .whereIn("status", ["pending", "approved"])
      .where("start_date", "<=", input.end_date)
      .where("end_date", ">=", input.start_date)
      .first("id");
    if (clash) throw new ValidationError({ start_date: ["لديك طلب إجازة آخر يتداخل مع هذه الفترة."] });
    if (type.days_per_year != null) {
      const row = (await balances(auth.organizationId, auth.userId, Number(input.start_date.slice(0, 4)))).find((b) => b.leave_type.id === type.id);
      if (days > row.remaining) throw new ValidationError({ leave_type_id: [`رصيدك المتبقي من «${type.name}» ${row.remaining} يوماً فقط، والطلب ${days}.`] });
    }
    let id;
    await db.transaction(async (trx) => {
      [{ id }] = await trx("leave_requests").insert(
        { organization_id: auth.organizationId, user_id: auth.userId, leave_type_id: type.id, start_date: input.start_date, end_date: input.end_date, days, reason: input.reason ?? null },
        ["id"],
      );
      await writeAudit(trx, { organizationId: auth.organizationId, actorId: auth.userId, action: "leave.requested", entityType: "leave", entityId: id, meta: { type: type.name, days } });
      const approvers = (await usersWithPermission(trx, auth.organizationId, "leave.approve")).filter((u) => u !== auth.userId);
      await notifyUsers(trx, { organizationId: auth.organizationId, userIds: approvers, title: "طلب إجازة جديد", message: `${days} يوماً (${type.name}) بانتظار قرارك.`, type: "leave", link: "/dashboard/hr?tab=approvals" });
    });
    return reply.status(201).send({ data: toRequest(await findRequest(auth, id), auth) });
  });

  async function decide(request, status) {
    const { auth } = request;
    const l = await findRequest(auth, paramId(request.params.id));
    if (l.user_id === auth.userId) throw forbidden("لا يمكنك البت في طلبك أنت.");
    if (l.status !== "pending") throw conflict("تم البت في هذا الطلب مسبقاً.");
    const { note } = parse(decisionSchema, request.body);
    if (status === "rejected" && !note) throw new ValidationError({ note: ["اذكر سبب الرفض."] });
    await db.transaction(async (trx) => {
      await trx("leave_requests").where({ id: l.id }).update({ status, decided_by: auth.userId, decided_at: nowIso(), decision_note: note ?? null, updated_at: nowIso() });
      await writeAudit(trx, { organizationId: auth.organizationId, actorId: auth.userId, action: `leave.${status}`, entityType: "leave", entityId: l.id, meta: { user_id: l.user_id, days: l.days, ...(note ? { note } : {}) } });
      await notifyUsers(trx, {
        organizationId: auth.organizationId, userIds: [l.user_id], title: status === "approved" ? "تمت الموافقة على إجازتك" : "تم رفض طلب إجازتك",
        message: status === "approved" ? `${l.type_name}: ${l.start_date} إلى ${l.end_date}.` : note, type: "leave", link: "/dashboard/hr?tab=leave",
      });
    });
    return { data: toRequest(await findRequest(auth, l.id), auth) };
  }
  app.post("/leave/requests/:id/approve", can("leave.approve"), (request) => decide(request, "approved"));
  app.post("/leave/requests/:id/reject", can("leave.approve"), (request) => decide(request, "rejected"));

  // The requester withdraws a pending request, or an approved one that has not started yet.
  app.post("/leave/requests/:id/cancel", can("leave.create"), async (request) => {
    const { auth } = request;
    const l = await findRequest(auth, paramId(request.params.id));
    if (l.user_id !== auth.userId) throw notFound("الطلب غير موجود."); // somebody else's request does not exist for you
    const cancellable = l.status === "pending" || (l.status === "approved" && l.start_date >= todayUtc());
    if (!cancellable) throw conflict("لا يمكن إلغاء هذا الطلب.");
    await db.transaction(async (trx) => {
      await trx("leave_requests").where({ id: l.id }).update({ status: "cancelled", updated_at: nowIso() });
      await writeAudit(trx, { organizationId: auth.organizationId, actorId: auth.userId, action: "leave.cancelled", entityType: "leave", entityId: l.id, meta: { from: l.status } });
    });
    return { data: toRequest(await findRequest(auth, l.id), auth) };
  });
}

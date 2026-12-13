// Distributions: aid handed out at a place and a date to beneficiaries of a project. A distribution has a list of recipients
// (one line per beneficiary — nobody is listed twice), and each line ends up received (with the quantity) or absent.
// When the distribution points at a stock item, every receipt takes from it and undoing a receipt puts it back.
//
//   planned -> in_progress -> completed        (cancelled from planned / in_progress while nothing was handed out)
// Completing closes the list: whoever is still pending becomes absent. A completed or cancelled distribution is read-only.
import { ValidationError, conflict, notFound } from "../../lib/errors.js";
import { writeAudit } from "../../lib/audit.js";
import { applySearch, hasFilter, pageParams, paginate } from "../../lib/pagination.js";
import { nextCode } from "../../lib/sequence.js";
import { iso, nowIso } from "../../lib/time.js";
import { paramId, parse } from "../../lib/validate.js";
import { assertMayRemove, assertProjectAccess, filterProject, resolveProjectField, scopeIds, visibleProjectIds } from "../projects/access.js";
import { unitGuard } from "../units/guard.js";
import { balancesOf, moveStock } from "./stock-core.js";
import { DISTRIBUTION_STATUSES, addRecipientsSchema, createDistributionSchema, recipientPatchSchema, statusSchema, updateDistributionSchema } from "./schema.js";

const OPEN = ["planned", "in_progress"];
const closed = () => conflict("التوزيع منتهٍ أو ملغى ولا يقبل تعديلاً.");

export default async function distributionRoutes(app) {
  const { db } = app;
  const can = unitGuard(app, "field_ops", "العمليات الميدانية");

  const query = () =>
    db("distributions as d")
      .join("projects as p", "p.id", "d.project_id")
      .leftJoin("stock_items as s", "s.id", "d.stock_item_id")
      .select("d.*", "p.code as project_code", "p.name as project_name", "s.name as stock_name", "s.unit as stock_unit");

  /** { total, received, absent, pending, quantity } per distribution id. */
  async function countsFor(ids) {
    const out = new Map(ids.map((i) => [i, { total: 0, received: 0, absent: 0, pending: 0, quantity: 0 }]));
    if (!ids.length) return out;
    const rows = await db("distribution_recipients").whereIn("distribution_id", ids).groupBy("distribution_id", "status").select("distribution_id", "status").count({ n: "*" }).sum({ qty: "quantity" });
    for (const r of rows) {
      const c = out.get(r.distribution_id);
      c[r.status] = Number(r.n);
      c.total += Number(r.n);
      c.quantity += Number(r.qty ?? 0);
    }
    return out;
  }

  const toDistribution = (d, counts) => ({
    id: d.id,
    code: d.code,
    project: { id: d.project_id, code: d.project_code, name: d.project_name },
    title: d.title,
    aid_type: d.aid_type,
    region: d.region,
    location: d.location,
    scheduled_date: d.scheduled_date,
    status: d.status,
    planned_count: d.planned_count,
    quantity_per_recipient: d.quantity_per_recipient,
    stock_item: d.stock_item_id ? { id: d.stock_item_id, name: d.stock_name, unit: d.stock_unit } : null,
    notes: d.notes,
    completed_at: iso(d.completed_at),
    created_at: iso(d.created_at),
    counts: { total: counts.total, received: counts.received, absent: counts.absent, pending: counts.pending },
    distributed_quantity: counts.quantity,
  });

  async function find(auth, id, opts) {
    const d = await query().where({ "d.id": id, "d.organization_id": auth.organizationId }).first();
    if (!d) throw notFound("التوزيع غير موجود.");
    await assertProjectAccess(db, auth, d.project_id, opts);
    return d;
  }
  const present = async (id) => {
    const d = await query().where("d.id", id).first();
    return toDistribution(d, (await countsFor([id])).get(id));
  };

  /** A stock item must belong to the distribution's project (422 on the field otherwise). */
  async function checkStockItem(auth, projectId, itemId) {
    if (itemId == null) return;
    const item = await db("stock_items").where({ id: itemId, organization_id: auth.organizationId, project_id: projectId }).first("id");
    if (!item) throw new ValidationError({ stock_item_id: ["الصنف المحدد غير موجود في مخزون هذا المشروع."] });
  }

  // ?project_id &status &search (title, code, aid type, region) &from &to (scheduled date)
  app.get("/distributions", can("field_ops.view"), async (request) => {
    const { auth } = request;
    const q = request.query;
    const qb = query().where("d.organization_id", auth.organizationId);
    scopeIds(qb, await visibleProjectIds(db, auth), "d.project_id");
    if (hasFilter(q.project_id)) filterProject(qb, q.project_id, "d.project_id");
    if (hasFilter(q.status)) qb.where("d.status", String(q.status));
    if (hasFilter(q.from)) qb.where("d.scheduled_date", ">=", String(q.from).slice(0, 10));
    if (hasFilter(q.to)) qb.where("d.scheduled_date", "<=", String(q.to).slice(0, 10));
    applySearch(qb, q.search, ["d.title", "d.code", "d.aid_type", "d.region"]);
    qb.orderBy([{ column: "d.scheduled_date", order: "desc" }, { column: "d.id", order: "desc" }]);
    return paginate(qb, pageParams(q), async (rows) => {
      const counts = await countsFor(rows.map((r) => r.id));
      return rows.map((r) => toDistribution(r, counts.get(r.id)));
    });
  });

  app.post("/distributions", can("field_ops.manage"), async (request, reply) => {
    const { auth } = request;
    const input = parse(createDistributionSchema, request.body);
    await resolveProjectField(db, auth, input.project_id);
    await checkStockItem(auth, input.project_id, input.stock_item_id);
    let id;
    await db.transaction(async (trx) => {
      const code = await nextCode(trx, auth.organizationId, "distribution", "DST", { pad: 4 });
      [{ id }] = await trx("distributions").insert(
        {
          organization_id: auth.organizationId, project_id: input.project_id, code, title: input.title, aid_type: input.aid_type, region: input.region ?? null, location: input.location ?? null,
          scheduled_date: input.scheduled_date, planned_count: input.planned_count ?? null, quantity_per_recipient: input.quantity_per_recipient ?? 1,
          stock_item_id: input.stock_item_id ?? null, notes: input.notes ?? null, created_by: auth.userId,
        },
        ["id"],
      );
      await writeAudit(trx, { organizationId: auth.organizationId, actorId: auth.userId, action: "distribution.created", entityType: "distribution", entityId: id, meta: { code, project_id: input.project_id } });
    });
    return reply.status(201).send({ data: await present(id) });
  });

  app.get("/distributions/:id", can("field_ops.view"), async (request) => {
    const d = await find(request.auth, paramId(request.params.id));
    return { data: toDistribution(d, (await countsFor([d.id])).get(d.id)) };
  });

  app.put("/distributions/:id", can("field_ops.manage"), async (request) => {
    const { auth } = request;
    const d = await find(auth, paramId(request.params.id));
    if (!OPEN.includes(d.status)) throw closed();
    const input = parse(updateDistributionSchema, request.body);
    if (input.stock_item_id !== undefined && input.stock_item_id !== d.stock_item_id) {
      const handed = await db("distribution_recipients").where({ distribution_id: d.id, status: "received" }).first("id");
      if (handed) throw conflict("لا يمكن تغيير صنف المخزون بعد تسليم مواد.");
      await checkStockItem(auth, d.project_id, input.stock_item_id);
    }
    const patch = {};
    for (const k of ["title", "aid_type", "region", "location", "scheduled_date", "planned_count", "quantity_per_recipient", "stock_item_id", "notes"]) if (input[k] !== undefined) patch[k] = input[k];
    if (Object.keys(patch).length) await db("distributions").where({ id: d.id }).update({ ...patch, updated_at: nowIso() });
    return { data: await present(d.id) };
  });

  // start / complete / cancel
  app.post("/distributions/:id/status", can("field_ops.manage"), async (request) => {
    const { auth } = request;
    const d = await find(auth, paramId(request.params.id));
    const { status } = parse(statusSchema, request.body);
    if (!OPEN.includes(d.status)) throw closed();
    if (status === "in_progress" && d.status !== "planned") throw conflict("التوزيع قيد التنفيذ مسبقاً.");
    const counts = (await countsFor([d.id])).get(d.id);
    if (status === "cancelled" && counts.received > 0) throw conflict("سُلّمت مواد في هذا التوزيع: أنهِه بدلاً من إلغائه.");
    const now = nowIso();
    await db.transaction(async (trx) => {
      if (status === "completed") {
        await trx("distribution_recipients").where({ distribution_id: d.id, status: "pending" }).update({ status: "absent", updated_at: now });
      }
      await trx("distributions").where({ id: d.id }).update({ status, completed_at: status === "completed" ? now : null, updated_at: now });
      await writeAudit(trx, {
        organizationId: auth.organizationId, actorId: auth.userId, action: `distribution.${status}`, entityType: "distribution", entityId: d.id,
        meta: { code: d.code, from: d.status, received: counts.received },
      });
    });
    return { data: await present(d.id) };
  });

  // Only a distribution nothing was handed out in; whoever created it, a supervisor or the admin.
  app.delete("/distributions/:id", can("field_ops.manage"), async (request, reply) => {
    const { auth } = request;
    const d = await find(auth, paramId(request.params.id));
    await assertMayRemove(db, auth, d.project_id, d.created_by);
    if ((await countsFor([d.id])).get(d.id).received > 0) throw conflict("سُلّمت مواد في هذا التوزيع ولا يمكن حذفه.");
    await db.transaction(async (trx) => {
      await trx("distributions").where({ id: d.id }).del();
      await writeAudit(trx, { organizationId: auth.organizationId, actorId: auth.userId, action: "distribution.deleted", entityType: "distribution", entityId: d.id, meta: { code: d.code, project_id: d.project_id } });
    });
    return reply.status(204).send();
  });

  // ---------------------------------------------------------------------------------------------------- recipients
  // Personal data (national id, phone) only for people who may see beneficiaries; the others see name and code.
  const toRecipient = (r, full) => ({
    id: r.id,
    beneficiary: {
      id: r.beneficiary_id,
      code: r.b_code,
      full_name: r.b_name,
      region: r.b_region,
      household_size: r.b_household,
      ...(full ? { national_id: r.b_national_id, phone: r.b_phone } : {}),
    },
    status: r.status,
    quantity: r.quantity,
    received_at: iso(r.received_at),
    recorded_by: r.recorded_by_name ?? null,
    note: r.note,
  });
  const recipientQuery = () =>
    db("distribution_recipients as r")
      .join("beneficiaries as b", "b.id", "r.beneficiary_id")
      .leftJoin("users as u", "u.id", "r.recorded_by")
      .select("r.*", "b.code as b_code", "b.full_name as b_name", "b.region as b_region", "b.household_size as b_household", "b.national_id as b_national_id", "b.phone as b_phone", "u.name as recorded_by_name");

  app.get("/distributions/:id/recipients", can("field_ops.view"), async (request) => {
    const { auth } = request;
    const d = await find(auth, paramId(request.params.id));
    const q = request.query;
    const qb = recipientQuery().where("r.distribution_id", d.id);
    if (hasFilter(q.status)) qb.where("r.status", String(q.status));
    applySearch(qb, q.search, ["b.full_name", "b.code", "b.national_id", "b.phone"]);
    qb.orderBy([{ column: "b.full_name" }, { column: "r.id" }]);
    const full = auth.can("beneficiaries.view");
    return paginate(qb, pageParams(q), (rows) => rows.map((r) => toRecipient(r, full)));
  });

  // Add beneficiaries of the same project (active, not archived). Already listed ones are skipped, not duplicated.
  app.post("/distributions/:id/recipients", can("field_ops.manage"), async (request, reply) => {
    const { auth } = request;
    const d = await find(auth, paramId(request.params.id));
    if (!OPEN.includes(d.status)) throw closed();
    const input = parse(addRecipientsSchema, request.body);
    const candidates = db("beneficiaries").where({ organization_id: auth.organizationId, project_id: d.project_id, status: "active" }).whereNull("archived_at");
    if (input.all) {
      if (input.region) candidates.where({ region: input.region });
    } else {
      candidates.whereIn("id", input.beneficiary_ids);
    }
    const ids = await candidates.pluck("id");
    const existing = new Set(await db("distribution_recipients").where({ distribution_id: d.id }).whereIn("beneficiary_id", ids.length ? ids : [0]).pluck("beneficiary_id"));
    const fresh = ids.filter((i) => !existing.has(i));
    if (!input.all && ids.length === 0) throw new ValidationError({ beneficiary_ids: ["لا يوجد بين المحددين مستفيد نشط في هذا المشروع."] });
    await db.transaction(async (trx) => {
      for (let i = 0; i < fresh.length; i += 200) {
        await trx("distribution_recipients").insert(fresh.slice(i, i + 200).map((beneficiary_id) => ({ organization_id: auth.organizationId, distribution_id: d.id, beneficiary_id })));
      }
      if (fresh.length) {
        await writeAudit(trx, { organizationId: auth.organizationId, actorId: auth.userId, action: "distribution.recipients_added", entityType: "distribution", entityId: d.id, meta: { code: d.code, added: fresh.length } });
      }
    });
    const requested = input.all ? ids.length : input.beneficiary_ids.length;
    return reply.status(201).send({ data: { added: fresh.length, already_listed: ids.length - fresh.length, ignored: requested - ids.length } });
  });

  /** Put back what a receipt took from the stock (used when a receipt is undone or changed). */
  async function reverseReceipt(trx, auth, d, r) {
    if (r.status !== "received" || !d.stock_item_id || r.quantity <= 0) return;
    await moveStock(trx, {
      organizationId: auth.organizationId, itemId: d.stock_item_id, kind: "in", delta: r.quantity, note: "تراجع عن تسليم", userId: auth.userId, distributionId: d.id, recipientId: r.id,
    });
  }

  // Mark a line received (quantity defaults to the distribution's), absent or pending again.
  app.patch("/distributions/:id/recipients/:rid", can("field_ops.manage"), async (request) => {
    const { auth } = request;
    const d = await find(auth, paramId(request.params.id));
    if (!OPEN.includes(d.status)) throw closed();
    const rid = paramId(request.params.rid);
    const r = await db("distribution_recipients").where({ id: rid, distribution_id: d.id }).first();
    if (!r) throw notFound("المستفيد غير مدرج في هذا التوزيع.");
    const input = parse(recipientPatchSchema, request.body);
    const now = nowIso();
    await db.transaction(async (trx) => {
      await reverseReceipt(trx, auth, d, r);
      const patch = { status: input.status, quantity: 0, received_at: null, recorded_by: auth.userId, updated_at: now };
      if (input.note !== undefined) patch.note = input.note;
      if (input.status === "received") {
        const quantity = input.quantity ?? d.quantity_per_recipient;
        patch.quantity = quantity;
        patch.received_at = now;
        if (d.stock_item_id) {
          await moveStock(trx, {
            organizationId: auth.organizationId, itemId: d.stock_item_id, kind: "out", delta: -quantity, note: d.code, userId: auth.userId, distributionId: d.id, recipientId: r.id,
          });
        }
        if (d.status === "planned") await trx("distributions").where({ id: d.id }).update({ status: "in_progress", updated_at: now });
      }
      await trx("distribution_recipients").where({ id: r.id }).update(patch);
    });
    const row = await recipientQuery().where("r.id", r.id).first();
    return { data: toRecipient(row, auth.can("beneficiaries.view")) };
  });

  // A line that was never received can be taken off the list.
  app.delete("/distributions/:id/recipients/:rid", can("field_ops.manage"), async (request, reply) => {
    const { auth } = request;
    const d = await find(auth, paramId(request.params.id));
    if (!OPEN.includes(d.status)) throw closed();
    const r = await db("distribution_recipients").where({ id: paramId(request.params.rid), distribution_id: d.id }).first();
    if (!r) throw notFound("المستفيد غير مدرج في هذا التوزيع.");
    if (r.status === "received") throw conflict("سُلّمت مواد لهذا المستفيد: أعده إلى «بانتظار» أولاً.");
    await db("distribution_recipients").where({ id: r.id }).del();
    return reply.status(204).send();
  });

  // ---------------------------------------------------------------------------------------------------- overview
  app.get("/field-ops/overview", can("field_ops.view"), async (request) => {
    const { auth } = request;
    const ids = await visibleProjectIds(db, auth);
    const scoped = (table, col) => scopeIds(db(table).where(`${table}.organization_id`, auth.organizationId), ids, col);
    const today = new Date().toISOString().slice(0, 10);
    const monthStart = `${today.slice(0, 7)}-01`;

    const byStatus = Object.fromEntries(DISTRIBUTION_STATUSES.map((s) => [s, 0]));
    for (const r of await scoped("distributions", "distributions.project_id").groupBy("status").select("status").count({ n: "*" })) byStatus[r.status] = Number(r.n);

    const received = await scopeIds(
      db("distribution_recipients as r").join("distributions as d", "d.id", "r.distribution_id").where({ "r.organization_id": auth.organizationId, "r.status": "received" }).where("r.received_at", ">=", `${monthStart}T00:00:00.000Z`),
      ids,
      "d.project_id",
    )
      .count({ households: "*" })
      .sum({ quantity: "r.quantity" })
      .first();

    const upcoming = await query()
      .where("d.organization_id", auth.organizationId)
      .whereIn("d.status", OPEN)
      .where("d.scheduled_date", ">=", today)
      .modify((qb) => scopeIds(qb, ids, "d.project_id"))
      .orderBy([{ column: "d.scheduled_date" }, { column: "d.id" }])
      .limit(5);
    const upcomingCounts = await countsFor(upcoming.map((u) => u.id));

    const items = await db("stock_items as s")
      .join("projects as p", "p.id", "s.project_id")
      .where("s.organization_id", auth.organizationId)
      .modify((qb) => scopeIds(qb, ids, "s.project_id"))
      .select("s.*", "p.code as project_code", "p.name as project_name");
    const balances = await balancesOf(db, items.map((i) => i.id));
    const lowStock = items.filter((i) => i.min_level != null && balances.get(i.id) <= i.min_level).map((i) => ({ id: i.id, name: i.name, unit: i.unit, project: { id: i.project_id, name: i.project_name }, balance: balances.get(i.id), min_level: i.min_level }));

    return {
      data: {
        distributions: byStatus,
        this_month: { households_reached: Number(received?.households ?? 0), quantity: Number(received?.quantity ?? 0) },
        upcoming: upcoming.map((u) => toDistribution(u, upcomingCounts.get(u.id))),
        low_stock: lowStock,
        stock_items: items.length,
      },
    };
  });
}

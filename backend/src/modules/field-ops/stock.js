// Stock of a project: items (food parcels, blankets …) and their movements. Handing aid out of a distribution that points at
// an item takes from it automatically (distributions.js); here people receive stock in and correct it.
import { ValidationError, conflict, notFound } from "../../lib/errors.js";
import { writeAudit } from "../../lib/audit.js";
import { applySearch, hasFilter, pageParams, paginate } from "../../lib/pagination.js";
import { iso, nowIso } from "../../lib/time.js";
import { paramId, parse } from "../../lib/validate.js";
import { assertProjectAccess, filterProject, resolveProjectField, scopeIds, visibleProjectIds } from "../projects/access.js";
import { unitGuard } from "../units/guard.js";
import { balanceOf, balancesOf, moveStock } from "./stock-core.js";
import { movementSchema, stockItemSchema, updateStockItemSchema } from "./schema.js";

const isUnique = (err) => /unique|duplicate/i.test(String(err?.message));
const nameTaken = () => new ValidationError({ name: ["يوجد صنف بهذا الاسم في المشروع."] });

export function toItem(i, balance) {
  return {
    id: i.id,
    project: { id: i.project_id, code: i.project_code, name: i.project_name },
    name: i.name,
    unit: i.unit,
    min_level: i.min_level,
    balance,
    low: i.min_level != null && balance <= i.min_level,
    created_at: iso(i.created_at),
  };
}

export default async function stockRoutes(app) {
  const { db } = app;
  const can = unitGuard(app, "field_ops", "العمليات الميدانية");

  const itemQuery = () => db("stock_items as s").join("projects as p", "p.id", "s.project_id").select("s.*", "p.code as project_code", "p.name as project_name");

  async function findItem(auth, id, opts) {
    const item = await itemQuery().where({ "s.id": id, "s.organization_id": auth.organizationId }).first();
    if (!item) throw notFound("الصنف غير موجود.");
    await assertProjectAccess(db, auth, item.project_id, opts);
    return item;
  }

  // ?project_id &search &low=1 (only items at or under their minimum)
  app.get("/stock", can("field_ops.view"), async (request) => {
    const { auth } = request;
    const q = request.query;
    const qb = itemQuery().where("s.organization_id", auth.organizationId);
    scopeIds(qb, await visibleProjectIds(db, auth), "s.project_id");
    if (hasFilter(q.project_id)) filterProject(qb, q.project_id, "s.project_id");
    applySearch(qb, q.search, ["s.name"]);
    qb.orderBy([{ column: "p.name" }, { column: "s.name" }]);
    // "low" needs the balance, so it is filtered after the page is built only when asked: load all ids of the scope first
    if (q.low === "1" || q.low === "true") {
      const rows = await qb.clone();
      const balances = await balancesOf(db, rows.map((r) => r.id));
      const low = rows.filter((r) => r.min_level != null && balances.get(r.id) <= r.min_level).map((r) => toItem(r, balances.get(r.id)));
      const { page, perPage } = pageParams(q);
      return { data: low.slice((page - 1) * perPage, page * perPage), meta: { total: low.length, current_page: page, per_page: perPage, last_page: Math.max(1, Math.ceil(low.length / perPage)) } };
    }
    return paginate(qb, pageParams(q), async (rows) => {
      const balances = await balancesOf(db, rows.map((r) => r.id));
      return rows.map((r) => toItem(r, balances.get(r.id)));
    });
  });

  app.post("/stock", can("field_ops.manage"), async (request, reply) => {
    const { auth } = request;
    const input = parse(stockItemSchema, request.body);
    await resolveProjectField(db, auth, input.project_id);
    let id;
    try {
      await db.transaction(async (trx) => {
        [{ id }] = await trx("stock_items").insert(
          { organization_id: auth.organizationId, project_id: input.project_id, name: input.name, unit: input.unit ?? "وحدة", min_level: input.min_level ?? null, created_by: auth.userId },
          ["id"],
        );
        await writeAudit(trx, { organizationId: auth.organizationId, actorId: auth.userId, action: "stock_item.created", entityType: "stock_item", entityId: id, meta: { name: input.name, project_id: input.project_id } });
      });
    } catch (err) {
      if (isUnique(err)) throw nameTaken();
      throw err;
    }
    return reply.status(201).send({ data: toItem(await itemQuery().where("s.id", id).first(), 0) });
  });

  app.get("/stock/:id", can("field_ops.view"), async (request) => {
    const item = await findItem(request.auth, paramId(request.params.id));
    return { data: toItem(item, await balanceOf(db, item.id)) };
  });

  app.put("/stock/:id", can("field_ops.manage"), async (request) => {
    const { auth } = request;
    const item = await findItem(auth, paramId(request.params.id));
    const input = parse(updateStockItemSchema, request.body);
    const patch = {};
    for (const k of ["name", "unit", "min_level"]) if (input[k] !== undefined) patch[k] = input[k];
    if (Object.keys(patch).length) {
      try {
        await db("stock_items").where({ id: item.id }).update({ ...patch, updated_at: nowIso() });
      } catch (err) {
        if (isUnique(err)) throw nameTaken();
        throw err;
      }
    }
    return { data: toItem(await itemQuery().where("s.id", item.id).first(), await balanceOf(db, item.id)) };
  });

  // Receive stock in, or correct the count (a signed difference with a reason). Never below zero.
  app.post("/stock/:id/movements", can("field_ops.manage"), async (request, reply) => {
    const { auth } = request;
    const item = await findItem(auth, paramId(request.params.id));
    const input = parse(movementSchema, request.body);
    if (input.kind === "in" && input.quantity <= 0) throw new ValidationError({ quantity: ["كمية الوارد يجب أن تكون أكبر من صفر."] });
    if (input.kind === "adjust" && !input.note) throw new ValidationError({ note: ["اذكر سبب التسوية."] });
    await db.transaction(async (trx) => {
      await moveStock(trx, { organizationId: auth.organizationId, itemId: item.id, kind: input.kind, delta: input.quantity, note: input.note ?? null, userId: auth.userId });
      await writeAudit(trx, {
        organizationId: auth.organizationId, actorId: auth.userId, action: `stock.${input.kind === "in" ? "received" : "adjusted"}`, entityType: "stock_item", entityId: item.id,
        meta: { delta: input.quantity, name: item.name },
      });
    });
    return reply.status(201).send({ data: toItem(item, await balanceOf(db, item.id)) });
  });

  app.get("/stock/:id/movements", can("field_ops.view"), async (request) => {
    const item = await findItem(request.auth, paramId(request.params.id));
    const qb = db("stock_movements as m")
      .leftJoin("distributions as d", "d.id", "m.distribution_id")
      .leftJoin("users as u", "u.id", "m.created_by")
      .where("m.stock_item_id", item.id)
      .select("m.*", "d.code as distribution_code", "u.name as created_by_name")
      .orderBy([{ column: "m.created_at", order: "desc" }, { column: "m.id", order: "desc" }]);
    return paginate(qb, pageParams(request.query), (rows) =>
      rows.map((m) => ({
        id: m.id,
        kind: m.kind,
        delta: m.delta,
        note: m.note,
        distribution: m.distribution_id ? { id: m.distribution_id, code: m.distribution_code } : null,
        created_by: m.created_by_name ?? null,
        created_at: iso(m.created_at),
      })),
    );
  });

  // Only an item nobody ever used can be removed; supervisors and the admin decide.
  app.delete("/stock/:id", can("field_ops.manage"), async (request, reply) => {
    const { auth } = request;
    const item = await findItem(auth, paramId(request.params.id), { supervisor: true });
    const used = await db("stock_movements").where({ stock_item_id: item.id }).first("id");
    const linked = await db("distributions").where({ stock_item_id: item.id }).first("id");
    if (used || linked) throw conflict("لا يمكن حذف صنف له حركات أو مرتبط بتوزيع.");
    await db.transaction(async (trx) => {
      await trx("stock_items").where({ id: item.id }).del();
      await writeAudit(trx, { organizationId: auth.organizationId, actorId: auth.userId, action: "stock_item.deleted", entityType: "stock_item", entityId: item.id, meta: { name: item.name, project_id: item.project_id } });
    });
    return reply.status(204).send();
  });
}

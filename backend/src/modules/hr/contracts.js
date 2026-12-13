// Employment contracts: who works under which contract, until when, funded by which project. No pay figures — payroll is
// outside MASAR. The point is to see contracts that end soon and people who have none. Viewing needs hr.view (it covers
// everyone), changing needs hr.manage.
import { ValidationError, notFound } from "../../lib/errors.js";
import { writeAudit } from "../../lib/audit.js";
import { applySearch, hasFilter, pageParams, paginate } from "../../lib/pagination.js";
import { iso, nowIso } from "../../lib/time.js";
import { paramId, parse } from "../../lib/validate.js";
import { unitGuard } from "../units/guard.js";
import { CONTRACT_TYPES, FIXED_END, contractSchema, updateContractSchema } from "./schema.js";
import { addDays, todayUtc } from "./leave-days.js";

export const EXPIRY_WINDOW_DAYS = 60;

/** active | upcoming | ended, plus `expiring` (active and ending within the window) */
export function contractState(c, today = todayUtc()) {
  if (c.end_date && c.end_date < today) return "ended";
  if (c.start_date > today) return "upcoming";
  return c.end_date && c.end_date <= addDays(today, EXPIRY_WINDOW_DAYS) ? "expiring" : "active";
}

export default async function contractRoutes(app) {
  const { db } = app;
  const can = unitGuard(app, "hr", "الموارد البشرية");

  const query = () =>
    db("employment_contracts as c")
      .join("users as u", "u.id", "c.user_id")
      .leftJoin("projects as p", "p.id", "c.project_id")
      .select("c.*", "u.name as user_name", "u.department as user_department", "u.job_title as user_job_title", "p.code as project_code", "p.name as project_name");

  const toContract = (c) => ({
    id: c.id,
    user: { id: c.user_id, name: c.user_name, department: c.user_department, job_title: c.user_job_title ?? null },
    contract_type: c.contract_type,
    start_date: c.start_date,
    end_date: c.end_date,
    position: c.position,
    project: c.project_id ? { id: c.project_id, code: c.project_code, name: c.project_name } : null,
    notes: c.notes,
    state: contractState(c),
    created_at: iso(c.created_at),
  });

  async function find(auth, id) {
    const c = await query().where({ "c.id": id, "c.organization_id": auth.organizationId }).first();
    if (!c) throw notFound("العقد غير موجود.");
    return c;
  }

  /** The employee must belong to the organization; the project too; the dates must make sense and not overlap another contract. */
  async function check(auth, c, exceptId = null) {
    const errors = {};
    const user = await db("users").where({ id: c.user_id, organization_id: auth.organizationId }).first("id");
    if (!user) errors.user_id = ["الموظف غير موجود."];
    if (c.project_id != null && !(await db("projects").where({ id: c.project_id, organization_id: auth.organizationId }).first("id"))) errors.project_id = ["المشروع غير موجود."];
    if (FIXED_END.includes(c.contract_type) && !c.end_date) errors.end_date = ["هذا النوع من العقود يحتاج تاريخ نهاية."];
    if (c.end_date && c.end_date < c.start_date) errors.end_date = ["تاريخ النهاية يجب ألا يسبق تاريخ البداية."];
    if (!errors.user_id && !errors.end_date) {
      const clash = db("employment_contracts").where({ user_id: c.user_id }).where((w) => w.whereNull("end_date").orWhere("end_date", ">=", c.start_date));
      if (c.end_date) clash.where("start_date", "<=", c.end_date);
      if (exceptId) clash.whereNot({ id: exceptId });
      if (await clash.first("id")) errors.start_date = ["يتداخل مع عقد آخر لهذا الموظف."];
    }
    if (Object.keys(errors).length) throw new ValidationError(errors);
  }

  // ?user_id &type &state=active|expiring|upcoming|ended &search (employee name) &project_id
  app.get("/hr/contracts", can("hr.view"), async (request) => {
    const q = request.query;
    const today = todayUtc();
    const qb = query().where("c.organization_id", request.auth.organizationId);
    if (hasFilter(q.user_id)) qb.where("c.user_id", Number(q.user_id) || 0);
    if (hasFilter(q.project_id)) qb.where("c.project_id", Number(q.project_id) || 0);
    if (hasFilter(q.type) && CONTRACT_TYPES.includes(q.type)) qb.where("c.contract_type", q.type);
    if (q.state === "ended") qb.where("c.end_date", "<", today);
    else if (q.state === "upcoming") qb.where("c.start_date", ">", today);
    else if (q.state === "active" || q.state === "expiring") {
      qb.where("c.start_date", "<=", today).where((w) => w.whereNull("c.end_date").orWhere("c.end_date", ">=", today));
      const edge = addDays(today, EXPIRY_WINDOW_DAYS);
      if (q.state === "expiring") qb.where("c.end_date", "<=", edge);
      else qb.where((w) => w.whereNull("c.end_date").orWhere("c.end_date", ">", edge));
    }
    applySearch(qb, q.search, ["u.name", "c.position"]);
    qb.orderBy([{ column: "c.start_date", order: "desc" }, { column: "c.id", order: "desc" }]);
    return paginate(qb, pageParams(q), (rows) => rows.map(toContract));
  });

  app.post("/hr/contracts", can("hr.manage"), async (request, reply) => {
    const { auth } = request;
    const input = parse(contractSchema, request.body);
    const row = { user_id: input.user_id, contract_type: input.contract_type, start_date: input.start_date, end_date: input.end_date ?? null, position: input.position ?? null, project_id: input.project_id ?? null, notes: input.notes ?? null };
    await check(auth, row);
    let id;
    await db.transaction(async (trx) => {
      [{ id }] = await trx("employment_contracts").insert({ organization_id: auth.organizationId, ...row, created_by: auth.userId }, ["id"]);
      await writeAudit(trx, { organizationId: auth.organizationId, actorId: auth.userId, action: "contract.created", entityType: "contract", entityId: id, meta: { user_id: row.user_id, type: row.contract_type } });
    });
    return reply.status(201).send({ data: toContract(await find(auth, id)) });
  });

  app.put("/hr/contracts/:id", can("hr.manage"), async (request) => {
    const { auth } = request;
    const current = await find(auth, paramId(request.params.id));
    const input = parse(updateContractSchema, request.body);
    const next = { ...current };
    for (const k of ["contract_type", "start_date", "end_date", "position", "project_id", "notes"]) if (input[k] !== undefined) next[k] = input[k];
    await check(auth, next, current.id);
    await db.transaction(async (trx) => {
      await trx("employment_contracts").where({ id: current.id }).update({
        contract_type: next.contract_type, start_date: next.start_date, end_date: next.end_date, position: next.position, project_id: next.project_id, notes: next.notes, updated_at: nowIso(),
      });
      await writeAudit(trx, { organizationId: auth.organizationId, actorId: auth.userId, action: "contract.updated", entityType: "contract", entityId: current.id, meta: { user_id: current.user_id } });
    });
    return { data: toContract(await find(auth, current.id)) };
  });

  app.delete("/hr/contracts/:id", can("hr.manage"), async (request, reply) => {
    const { auth } = request;
    const current = await find(auth, paramId(request.params.id));
    await db.transaction(async (trx) => {
      await trx("employment_contracts").where({ id: current.id }).del();
      await writeAudit(trx, { organizationId: auth.organizationId, actorId: auth.userId, action: "contract.deleted", entityType: "contract", entityId: current.id, meta: { user_id: current.user_id } });
    });
    return reply.status(204).send();
  });
}

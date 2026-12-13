// The beneficiaries unit: an organization-wide directory over the registries of the projects the caller reaches.
// Registering and editing a beneficiary still happens inside the project (projects module); here people browse, search and
// filter, archive and restore, and delete. Every route needs its permission AND the unit switched on for the organization.
//   archive: keeps the record and its files, takes it out of the working lists (reversible)   — beneficiaries.archive
//   delete:  removes the record, its attachments and their files for good                      — beneficiaries.delete
import { conflict, forbidden, notFound } from "../../lib/errors.js";
import { writeAudit } from "../../lib/audit.js";
import { applySearch, hasFilter, pageParams, paginate } from "../../lib/pagination.js";
import { iso, nowIso } from "../../lib/time.js";
import { paramId } from "../../lib/validate.js";
import { assertProjectAccess, filterProject, scopeIds, visibleProjectIds } from "../projects/access.js";
import { unitsFor, unitStatus } from "../units/routes.js";

const toRow = (b) => ({
  id: b.id,
  code: b.code,
  project: { id: b.project_id, code: b.project_code, name: b.project_name },
  full_name: b.full_name,
  national_id: b.national_id,
  gender: b.gender,
  birth_date: b.birth_date,
  phone: b.phone,
  region: b.region,
  household_size: b.household_size,
  status: b.status,
  archived_at: b.archived_at ? iso(b.archived_at) : null,
  created_at: iso(b.created_at),
  updated_at: iso(b.updated_at),
});

export default async function beneficiaryRoutes(app) {
  const { db, storage } = app;

  function guard(permission) {
    const base = app.guard({ permission });
    return {
      preHandler: async function beneficiariesGuard(request) {
        await base(request);
        const [unit] = await unitsFor(db, request.auth.organizationId, { key: "beneficiaries" });
        if (!unit || !["active", "setup_required"].includes(unitStatus(unit))) throw forbidden("وحدة المستفيدين غير مفعّلة لمؤسستك.");
      },
    };
  }

  /**
   * The caller's beneficiaries (organization + the projects in `ids`, from visibleProjectIds). Deliberately NOT async:
   * a knex builder is thenable, so returning it from an async function would run the query.
   */
  function scoped(auth, ids, projectId) {
    const qb = db("beneficiaries as b").join("projects as p", "p.id", "b.project_id").where("b.organization_id", auth.organizationId);
    scopeIds(qb, ids, "b.project_id");
    if (hasFilter(projectId)) filterProject(qb, projectId, "b.project_id");
    return qb;
  }
  const withProject = (qb) => qb.select("b.*", "p.code as project_code", "p.name as project_name");

  async function find(auth, id) {
    const b = await db("beneficiaries").where({ id, organization_id: auth.organizationId }).first();
    if (!b) throw notFound("المستفيد غير موجود.");
    await assertProjectAccess(db, auth, b.project_id); // 404 for someone outside the project's team
    return b;
  }

  // ?search= (name, national id, code, phone) &project_id= &status=active|inactive &gender= &region=
  // &archived=no (default) | only | all   -> meta.counts = { active, archived } and meta.regions for the filter boxes
  app.get("/beneficiaries", guard("beneficiaries.view"), async (request) => {
    const { auth } = request;
    const q = request.query;
    const ids = await visibleProjectIds(db, auth);
    const qb = withProject(scoped(auth, ids, q.project_id));
    if (hasFilter(q.status)) qb.where("b.status", String(q.status));
    if (hasFilter(q.gender)) qb.where("b.gender", String(q.gender));
    if (hasFilter(q.region)) qb.where("b.region", String(q.region));
    if (q.archived === "only") qb.whereNotNull("b.archived_at");
    else if (q.archived !== "all") qb.whereNull("b.archived_at");
    applySearch(qb, q.search, ["b.full_name", "b.national_id", "b.code", "b.phone"]);
    qb.orderBy([{ column: "b.created_at", order: "desc" }, { column: "b.id", order: "desc" }]);

    const count = async (archived) => {
      const c = await scoped(auth, ids, q.project_id)[archived ? "whereNotNull" : "whereNull"]("b.archived_at").count({ n: "*" }).first();
      return Number(c.n);
    };
    const regions = (await scoped(auth, ids, q.project_id).whereNotNull("b.region").distinct("b.region as region").orderBy("region")).map((r) => r.region);
    return paginate(qb, pageParams(q), (rows) => rows.map(toRow), { counts: { active: await count(false), archived: await count(true) }, regions });
  });

  async function setArchived(request, archived) {
    const { auth } = request;
    const id = paramId(request.params.id);
    const b = await find(auth, id);
    if (Boolean(b.archived_at) === archived) throw conflict(archived ? "المستفيد مؤرشف مسبقاً." : "المستفيد غير مؤرشف.");
    const now = nowIso();
    await db.transaction(async (trx) => {
      await trx("beneficiaries").where({ id }).update({ archived_at: archived ? now : null, archived_by: archived ? auth.userId : null, updated_at: now });
      await writeAudit(trx, {
        organizationId: auth.organizationId, actorId: auth.userId, action: archived ? "beneficiary.archived" : "beneficiary.restored", entityType: "beneficiary", entityId: id,
        meta: { code: b.code, project_id: b.project_id },
      });
    });
    return { data: toRow(await withProject(db("beneficiaries as b").join("projects as p", "p.id", "b.project_id").where("b.id", id)).first()) };
  }

  app.post("/beneficiaries/:id/archive", guard("beneficiaries.archive"), (request) => setArchived(request, true));
  app.post("/beneficiaries/:id/restore", guard("beneficiaries.archive"), (request) => setArchived(request, false));

  // The record, its attachments (rows and stored files) go; the audit row keeps only the code, never the person's data.
  app.delete("/beneficiaries/:id", guard("beneficiaries.delete"), async (request, reply) => {
    const { auth } = request;
    const id = paramId(request.params.id);
    const b = await find(auth, id);
    const owned = { organization_id: auth.organizationId, attachable_type: "beneficiary", attachable_id: id };
    const files = await db("attachments").where(owned).select("storage_key");
    await db.transaction(async (trx) => {
      await trx("attachments").where(owned).del();
      await trx("beneficiaries").where({ id }).del();
      await writeAudit(trx, {
        organizationId: auth.organizationId, actorId: auth.userId, action: "beneficiary.deleted", entityType: "beneficiary", entityId: id,
        meta: { code: b.code, project_id: b.project_id, attachments_deleted: files.length },
      });
    });
    for (const f of files) await storage.remove(f.storage_key);
    return reply.status(204).send();
  });
}

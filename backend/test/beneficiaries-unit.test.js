// The beneficiaries unit: an optional, per-organization directory with search, filters, archive/restore and delete.
import { afterEach, describe, expect, it } from "vitest";
import { testApp, signedInAdmin, member, makeProject, multipart, filesOnDisk, PNG } from "./helpers.js";
import { nextCode } from "../src/lib/sequence.js";

let app;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const get = (url, headers) => app.inject({ url, headers });
const send = (method, url, payload, headers) => app.inject({ method, url, payload, headers });
const otherOrg = () => signedInAdmin(app, { admin_email: "boss@other.org", organization_name: "B", organization_email: "x@other.org" });
const enable = (admin, enabled = true) => send("PATCH", "/units/4", { enabled }, admin.headers);

const VIEW = ["projects.view", "beneficiaries.view"];
const KEEPER = [...VIEW, "beneficiaries.edit", "beneficiaries.archive"];

async function beneficiary(admin, project, over = {}) {
  const code = await nextCode(app.db, admin.organizationId, "beneficiary", "BEN", { pad: 4 });
  const [{ id }] = await app.db("beneficiaries").insert(
    { organization_id: admin.organizationId, project_id: project, code, full_name: "أمل خليل", status: "active", created_by: admin.userId, ...over },
    ["id"],
  );
  return id;
}

async function setup() {
  app = await testApp();
  const admin = await signedInAdmin(app);
  await enable(admin);
  return admin;
}

describe("the unit switch", () => {
  it("is off by default: every route answers 403 until the admin switches it on, and again once it is switched off", async () => {
    app = await testApp();
    const admin = await signedInAdmin(app);
    const p = await makeProject(app, admin);
    const id = await beneficiary(admin, p);
    const calls = () => [get("/beneficiaries", admin.headers), send("POST", `/beneficiaries/${id}/archive`, undefined, admin.headers), send("DELETE", `/beneficiaries/${id}`, undefined, admin.headers)];
    for (const r of await Promise.all(calls())) expect(r.statusCode).toBe(403);
    const unit = (await get("/units", admin.headers)).json().data.find((u) => u.id === 4);
    expect(unit).toMatchObject({ key: "beneficiaries", status: "inactive", tier: "optional", href: "/dashboard/beneficiaries" });

    expect((await enable(admin)).json().data.status).toBe("active");
    expect((await get("/beneficiaries", admin.headers)).statusCode).toBe(200);
    expect((await get("/dashboard/summary", admin.headers)).json().data.active_units.map((u) => u.key)).toContain("beneficiaries");

    await enable(admin, false);
    expect((await get("/beneficiaries", admin.headers)).statusCode).toBe(403);
    expect(await app.db("beneficiaries").where({ id }).first()).toBeTruthy(); // switching off hides, it never deletes
  });

  it("is per organization", async () => {
    const a = await setup();
    const b = await otherOrg();
    expect((await get("/beneficiaries", a.headers)).statusCode).toBe(200);
    expect((await get("/beneficiaries", b.headers)).statusCode).toBe(403);
  });

  it("needs a signed-in user with beneficiaries.view", async () => {
    const admin = await setup();
    expect((await get("/beneficiaries")).statusCode).toBe(401);
    const nobody = await member(app, admin, { permissions: ["projects.view"] });
    expect((await get("/beneficiaries", nobody.headers)).statusCode).toBe(403);
  });
});

describe("GET /beneficiaries", () => {
  it("lists the beneficiaries of the projects the caller works in (the admin: all), with the project, newest first", async () => {
    const admin = await setup();
    const sara = await member(app, admin, { permissions: VIEW });
    const mine = await makeProject(app, admin, [{ user: sara }], { name: "مشروع المياه" });
    const other = await makeProject(app, admin, [], { name: "مشروع الصحة" });
    const a = await beneficiary(admin, mine, { full_name: "أمل" });
    const b = await beneficiary(admin, other, { full_name: "بسام" });

    const asSara = (await get("/beneficiaries", sara.headers)).json();
    expect(asSara.data.map((x) => x.id)).toEqual([a]);
    expect(asSara.data[0]).toMatchObject({ code: "BEN-0001", full_name: "أمل", project: { id: mine, name: "مشروع المياه" }, archived_at: null });
    expect(asSara.meta).toMatchObject({ total: 1, counts: { active: 1, archived: 0 } });

    const asAdmin = (await get("/beneficiaries", admin.headers)).json();
    expect(asAdmin.data.map((x) => x.id)).toEqual([b, a]);
    // asking for a project outside the team finds nothing instead of leaking it
    expect((await get(`/beneficiaries?project_id=${other}`, sara.headers)).json().meta.total).toBe(0);
    expect((await get(`/beneficiaries?project_id=${other}`, admin.headers)).json().data.map((x) => x.id)).toEqual([b]);
  });

  it("never shows another organization's beneficiaries", async () => {
    const a = await setup();
    const b = await otherOrg();
    await enable(b);
    await beneficiary(a, await makeProject(app, a));
    expect((await get("/beneficiaries", b.headers)).json().meta.total).toBe(0);
  });

  it("searches name, national id, code and phone; filters by status, gender, region and project; paginates", async () => {
    const admin = await setup();
    const p1 = await makeProject(app, admin);
    const p2 = await makeProject(app, admin);
    await beneficiary(admin, p1, { full_name: "أمل خليل", national_id: "400111", phone: "0599000111", gender: "female", region: "غزة" });
    await beneficiary(admin, p1, { full_name: "سعيد", national_id: "400222", gender: "male", region: "رفح", status: "inactive" });
    await beneficiary(admin, p2, { full_name: "منى", national_id: "400333", gender: "female", region: "غزة" });
    const names = async (qs) => (await get(`/beneficiaries?${qs}`, admin.headers)).json().data.map((x) => x.full_name).sort();

    expect(await names("search=أمل")).toEqual(["أمل خليل"]);
    expect(await names("search=400222")).toEqual(["سعيد"]);
    expect(await names("search=0599000111")).toEqual(["أمل خليل"]);
    expect(await names("search=BEN-0003")).toEqual(["منى"]);
    expect(await names("search=لا-أحد")).toEqual([]);
    expect(await names("status=inactive")).toEqual(["سعيد"]);
    expect(await names("gender=female")).toEqual(["أمل خليل", "منى"]);
    expect(await names("region=غزة")).toEqual(["أمل خليل", "منى"]);
    expect(await names(`project_id=${p2}`)).toEqual(["منى"]);
    expect(await names("status=all&gender=all")).toHaveLength(3);

    const page = (await get("/beneficiaries?per_page=2&page=2", admin.headers)).json();
    expect(page.data).toHaveLength(1);
    expect(page.meta).toMatchObject({ total: 3, current_page: 2, last_page: 2, per_page: 2, regions: ["رفح", "غزة"].sort() });
  });

  it("hides archived beneficiaries by default; ?archived=only / all shows them; counts cover both", async () => {
    const admin = await setup();
    const p = await makeProject(app, admin);
    const live = await beneficiary(admin, p, { full_name: "حي" });
    const old = await beneficiary(admin, p, { full_name: "مؤرشف", archived_at: new Date().toISOString() });
    const ids = async (qs = "") => (await get(`/beneficiaries${qs}`, admin.headers)).json().data.map((x) => x.id);
    expect(await ids()).toEqual([live]);
    expect(await ids("?archived=only")).toEqual([old]);
    expect((await ids("?archived=all")).sort()).toEqual([live, old]);
    expect((await get("/beneficiaries", admin.headers)).json().meta.counts).toEqual({ active: 1, archived: 1 });
    // the project's own registry follows the same rule
    expect((await get(`/projects/${p}/beneficiaries`, admin.headers)).json().data.map((x) => x.id)).toEqual([live]);
    expect((await get(`/projects/${p}/beneficiaries?archived=only`, admin.headers)).json().data.map((x) => x.id)).toEqual([old]);
  });
});

describe("archive and restore", () => {
  it("needs beneficiaries.archive; keeps the record, files and a trail; restore brings it back", async () => {
    const admin = await setup();
    const clerk = await member(app, admin, { email: "clerk@org.org", permissions: VIEW });
    const keeper = await member(app, admin, { email: "keeper@org.org", permissions: KEEPER });
    const p = await makeProject(app, admin, [{ user: clerk }, { user: keeper }]);
    const id = await beneficiary(admin, p);

    expect((await send("POST", `/beneficiaries/${id}/archive`, undefined, clerk.headers)).statusCode).toBe(403);
    expect((await get("/beneficiaries?archived=only", clerk.headers)).json().meta.total).toBe(0);

    const res = await send("POST", `/beneficiaries/${id}/archive`, undefined, keeper.headers);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ id, archived_at: expect.any(String) });
    expect((await app.db("beneficiaries").where({ id }).first()).archived_by).toBe(keeper.userId);
    expect((await get("/beneficiaries", keeper.headers)).json().meta.total).toBe(0);
    expect((await send("POST", `/beneficiaries/${id}/archive`, undefined, keeper.headers)).statusCode).toBe(409); // already archived

    const back = await send("POST", `/beneficiaries/${id}/restore`, undefined, keeper.headers);
    expect(back.json().data.archived_at).toBeNull();
    expect((await app.db("beneficiaries").where({ id }).first()).archived_by).toBeNull();
    expect((await send("POST", `/beneficiaries/${id}/restore`, undefined, keeper.headers)).statusCode).toBe(409); // not archived
    expect((await get("/beneficiaries", keeper.headers)).json().meta.total).toBe(1);

    const trail = await app.db("audit_logs").where({ entity_type: "beneficiary", entity_id: id }).orderBy("id");
    expect(trail.map((a) => [a.action, a.actor_id])).toEqual([["beneficiary.archived", keeper.userId], ["beneficiary.restored", keeper.userId]]);
  });

  it("someone outside the project's team, or in another organization, gets 404 (even with the permission)", async () => {
    const admin = await setup();
    const outsider = await member(app, admin, { permissions: KEEPER });
    const p = await makeProject(app, admin);
    const id = await beneficiary(admin, p);
    expect((await send("POST", `/beneficiaries/${id}/archive`, undefined, outsider.headers)).statusCode).toBe(404);

    const b = await otherOrg();
    await enable(b);
    expect((await send("POST", `/beneficiaries/${id}/archive`, undefined, b.headers)).statusCode).toBe(404);
    expect((await send("POST", "/beneficiaries/9999/archive", undefined, admin.headers)).statusCode).toBe(404);
    expect((await app.db("beneficiaries").where({ id }).first()).archived_at).toBeNull();
  });
});

describe("DELETE /beneficiaries/:id", () => {
  it("is allowed only with beneficiaries.delete, which no job package carries", async () => {
    const admin = await setup();
    const keeper = await member(app, admin, { email: "keeper@org.org", permissions: KEEPER });
    const cleaner = await member(app, admin, { email: "cleaner@org.org", permissions: [...VIEW, "beneficiaries.delete"] });
    const p = await makeProject(app, admin, [{ user: keeper }, { user: cleaner }]);
    const id = await beneficiary(admin, p);

    expect((await send("DELETE", `/beneficiaries/${id}`, undefined, keeper.headers)).statusCode).toBe(403);
    expect(await app.db("beneficiaries").where({ id }).first()).toBeTruthy();

    const res = await send("DELETE", `/beneficiaries/${id}`, undefined, cleaner.headers);
    expect(res.statusCode).toBe(204);
    expect(await app.db("beneficiaries").where({ id }).first()).toBeUndefined();
    expect((await send("DELETE", `/beneficiaries/${id}`, undefined, cleaner.headers)).statusCode).toBe(404);

    const { PERMISSIONS } = await import("../src/modules/auth/permissions.js");
    const { JOB_CATEGORIES } = await import("../src/modules/people/job-roles.js");
    expect(PERMISSIONS.map((x) => x.key)).toEqual(expect.arrayContaining(["beneficiaries.archive", "beneficiaries.delete"]));
    for (const c of JOB_CATEGORIES) expect(c.permissions).not.toContain("beneficiaries.delete");
  });

  it("removes the attachments (rows and stored files); the audit row holds the code, never personal data", async () => {
    const admin = await setup();
    const p = await makeProject(app, admin);
    const id = await beneficiary(admin, p, { full_name: "اسم حساس", national_id: "999888777" });
    const keep = await beneficiary(admin, p, { full_name: "آخر" });
    const m = multipart([{ name: "file", filename: "هوية.png", type: "image/png", content: PNG }]);
    const up = (to) => app.inject({ method: "POST", url: `/beneficiaries/${to}/attachments`, payload: m.payload, headers: { ...admin.headers, ...m.headers } });
    expect((await up(id)).statusCode).toBe(201);
    const m2 = multipart([{ name: "file", filename: "باقي.png", type: "image/png", content: PNG }]);
    expect((await app.inject({ method: "POST", url: `/beneficiaries/${keep}/attachments`, payload: m2.payload, headers: { ...admin.headers, ...m2.headers } })).statusCode).toBe(201);
    expect(filesOnDisk(app)).toHaveLength(2);

    expect((await send("DELETE", `/beneficiaries/${id}`, undefined, admin.headers)).statusCode).toBe(204);
    expect(filesOnDisk(app)).toHaveLength(1); // only the other beneficiary's file is left
    expect(await app.db("attachments").where({ attachable_type: "beneficiary", attachable_id: id })).toHaveLength(0);
    expect(await app.db("attachments").where({ attachable_type: "beneficiary", attachable_id: keep })).toHaveLength(1);

    const [row] = await app.db("audit_logs").where({ action: "beneficiary.deleted" });
    expect(row).toMatchObject({ entity_type: "beneficiary", entity_id: id, actor_id: admin.userId });
    const meta = JSON.parse(typeof row.meta === "string" ? row.meta : JSON.stringify(row.meta));
    expect(meta).toEqual({ code: "BEN-0001", project_id: p, attachments_deleted: 1 });
    expect(JSON.stringify(row)).not.toMatch(/اسم حساس|999888777/);
  });

  it("cannot delete another organization's beneficiary or one outside the caller's team (404)", async () => {
    const admin = await setup();
    const cleaner = await member(app, admin, { permissions: [...VIEW, "beneficiaries.delete"] });
    const id = await beneficiary(admin, await makeProject(app, admin));
    expect((await send("DELETE", `/beneficiaries/${id}`, undefined, cleaner.headers)).statusCode).toBe(404);
    const b = await otherOrg();
    await enable(b);
    expect((await send("DELETE", `/beneficiaries/${id}`, undefined, b.headers)).statusCode).toBe(404);
    expect(await app.db("beneficiaries").where({ id }).first()).toBeTruthy();
  });
});

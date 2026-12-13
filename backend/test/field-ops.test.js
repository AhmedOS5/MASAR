// Field operations: distributions with recipients, and the stock they take from.
import { afterEach, describe, expect, it } from "vitest";
import { testApp, signedInAdmin, member, makeProject } from "./helpers.js";
import { nextCode } from "../src/lib/sequence.js";

let app;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const get = (url, headers) => app.inject({ url, headers });
const send = (method, url, payload, headers) => app.inject({ method, url, payload, headers });
const otherOrg = () => signedInAdmin(app, { admin_email: "boss@other.org", organization_name: "B", organization_email: "x@other.org" });

const VIEW = ["projects.view", "field_ops.view", "beneficiaries.view"];
const WORK = [...VIEW, "field_ops.manage"];
const today = () => new Date().toISOString().slice(0, 10);

async function beneficiary(admin, project, over = {}) {
  const code = await nextCode(app.db, admin.organizationId, "beneficiary", "BEN", { pad: 4 });
  const [{ id }] = await app.db("beneficiaries").insert({ organization_id: admin.organizationId, project_id: project, code, full_name: `مستفيد ${code}`, national_id: `9${code}`, phone: "0599", status: "active", ...over }, ["id"]);
  return id;
}
const newItem = async (admin, project, over = {}) => (await send("POST", "/stock", { project_id: project, name: "طرد غذائي", unit: "طرد", min_level: 10, ...over }, admin.headers)).json().data;
const stockIn = (admin, item, quantity, note) => send("POST", `/stock/${item.id}/movements`, { kind: "in", quantity, note }, admin.headers);
const newDistribution = async (admin, project, over = {}) => {
  const res = await send("POST", "/distributions", { project_id: project, title: "توزيع الطرود", aid_type: "طرود غذائية", scheduled_date: today(), ...over }, admin.headers);
  if (res.statusCode !== 201) throw new Error(res.body);
  return res.json().data;
};
const balance = async (admin, item) => (await get(`/stock/${item.id}`, admin.headers)).json().data.balance;

async function setup() {
  app = await testApp();
  const admin = await signedInAdmin(app);
  const project = await makeProject(app, admin);
  return { admin, project };
}

describe("the unit switch and permissions", () => {
  it("is on by default; switched off it answers 403; needs field_ops.view", async () => {
    const { admin } = await setup();
    expect((await get("/distributions", admin.headers)).statusCode).toBe(200);
    expect((await get("/distributions")).statusCode).toBe(401);
    const nobody = await member(app, admin, { permissions: ["projects.view"] });
    expect((await get("/distributions", nobody.headers)).statusCode).toBe(403);
    expect((await get("/stock", nobody.headers)).statusCode).toBe(403);

    await send("PATCH", "/units/2", { enabled: false }, admin.headers);
    for (const url of ["/distributions", "/stock", "/field-ops/overview"]) expect((await get(url, admin.headers)).statusCode, url).toBe(403);
    expect((await send("POST", "/distributions", {}, admin.headers)).statusCode).toBe(403);
  });

  it("viewing is not managing: a viewer cannot create anything", async () => {
    const { admin, project } = await setup();
    const viewer = await member(app, admin, { permissions: VIEW });
    await app.db("project_members").insert({ project_id: project, user_id: viewer.userId, project_role: "member" });
    expect((await get("/distributions", viewer.headers)).statusCode).toBe(200);
    expect((await send("POST", "/distributions", { project_id: project, title: "x", aid_type: "y", scheduled_date: today() }, viewer.headers)).statusCode).toBe(403);
    expect((await send("POST", "/stock", { project_id: project, name: "x" }, viewer.headers)).statusCode).toBe(403);
  });
});

describe("distributions", () => {
  it("creates with a code, validates, and lists with filters and counts", async () => {
    const { admin, project } = await setup();
    const d = await newDistribution(admin, project, { region: "غزة", planned_count: 10, quantity_per_recipient: 2 });
    expect(d).toMatchObject({ code: "DST-0001", status: "planned", region: "غزة", planned_count: 10, quantity_per_recipient: 2, counts: { total: 0, received: 0, absent: 0, pending: 0 }, stock_item: null });
    await newDistribution(admin, project, { title: "بطانيات", aid_type: "بطانيات", region: "رفح", scheduled_date: "2026-01-05" });

    const bad = await send("POST", "/distributions", { project_id: project, aid_type: "x" }, admin.headers);
    expect(bad.statusCode).toBe(422);
    expect(Object.keys(bad.json().errors).sort()).toEqual(["scheduled_date", "title"]);
    expect((await send("POST", "/distributions", { project_id: 9999, title: "x", aid_type: "y", scheduled_date: today() }, admin.headers)).json().errors.project_id).toBeTruthy();

    const ids = async (qs) => (await get(`/distributions?${qs}`, admin.headers)).json().data.map((x) => x.code);
    expect(await ids("")).toEqual(["DST-0001", "DST-0002"]); // newest scheduled date first
    expect(await ids("search=بطانيات")).toEqual(["DST-0002"]);
    expect(await ids("status=planned")).toHaveLength(2);
    expect(await ids("status=completed")).toEqual([]);
    expect(await ids("to=2026-02-01")).toEqual(["DST-0002"]);
    expect(await ids(`project_id=${project}`)).toHaveLength(2);
  });

  it("only the projects the caller works in; other organizations see nothing", async () => {
    const { admin, project } = await setup();
    const other = await makeProject(app, admin);
    const sara = await member(app, admin, { permissions: WORK });
    await app.db("project_members").insert({ project_id: project, user_id: sara.userId, project_role: "member" });
    const mine = await newDistribution(admin, project);
    const theirs = await newDistribution(admin, other);

    expect((await get("/distributions", sara.headers)).json().data.map((x) => x.id)).toEqual([mine.id]);
    expect((await get(`/distributions/${theirs.id}`, sara.headers)).statusCode).toBe(404);
    expect((await send("POST", "/distributions", { project_id: other, title: "x", aid_type: "y", scheduled_date: today() }, sara.headers)).statusCode).toBe(422);
    expect((await send("POST", `/distributions/${theirs.id}/status`, { status: "completed" }, sara.headers)).statusCode).toBe(404);

    const b = await otherOrg();
    expect((await get("/distributions", b.headers)).json().meta.total).toBe(0);
    expect((await get(`/distributions/${mine.id}`, b.headers)).statusCode).toBe(404);
  });

  it("recipients: add by ids or all; only active beneficiaries of the project; nobody twice", async () => {
    const { admin, project } = await setup();
    const other = await makeProject(app, admin);
    const a = await beneficiary(admin, project, { region: "غزة" });
    const b = await beneficiary(admin, project, { region: "رفح" });
    const archived = await beneficiary(admin, project, { archived_at: new Date().toISOString() });
    const inactive = await beneficiary(admin, project, { status: "inactive" });
    const foreign = await beneficiary(admin, other);
    const d = await newDistribution(admin, project);

    const first = await send("POST", `/distributions/${d.id}/recipients`, { beneficiary_ids: [a, archived, foreign, inactive] }, admin.headers);
    expect(first.statusCode).toBe(201);
    expect(first.json().data).toEqual({ added: 1, already_listed: 0, ignored: 3 });
    expect((await send("POST", `/distributions/${d.id}/recipients`, { beneficiary_ids: [a] }, admin.headers)).json().data).toEqual({ added: 0, already_listed: 1, ignored: 0 });
    expect((await send("POST", `/distributions/${d.id}/recipients`, { all: true }, admin.headers)).json().data).toMatchObject({ added: 1, already_listed: 1 });
    expect((await send("POST", `/distributions/${d.id}/recipients`, { beneficiary_ids: [archived] }, admin.headers)).statusCode).toBe(422);
    expect((await send("POST", `/distributions/${d.id}/recipients`, {}, admin.headers)).statusCode).toBe(422);

    const list = (await get(`/distributions/${d.id}/recipients`, admin.headers)).json();
    expect(list.data.map((r) => r.beneficiary.id).sort()).toEqual([a, b].sort());
    expect(list.data[0]).toMatchObject({ status: "pending", quantity: 0 });
    expect((await get(`/distributions/${d.id}`, admin.headers)).json().data.counts).toEqual({ total: 2, received: 0, absent: 0, pending: 2 });
  });

  it("personal data (national id, phone) only for those who may see beneficiaries", async () => {
    const { admin, project } = await setup();
    const fieldOnly = await member(app, admin, { permissions: ["projects.view", "field_ops.view"] });
    await app.db("project_members").insert({ project_id: project, user_id: fieldOnly.userId, project_role: "member" });
    const d = await newDistribution(admin, project);
    await send("POST", `/distributions/${d.id}/recipients`, { beneficiary_ids: [await beneficiary(admin, project)] }, admin.headers);
    const asAdmin = (await get(`/distributions/${d.id}/recipients`, admin.headers)).json().data[0].beneficiary;
    expect(asAdmin).toMatchObject({ national_id: expect.any(String), phone: "0599" });
    const masked = (await get(`/distributions/${d.id}/recipients`, fieldOnly.headers)).json().data[0].beneficiary;
    expect(masked.full_name).toBeTruthy();
    expect(masked).not.toHaveProperty("national_id");
    expect(masked).not.toHaveProperty("phone");
  });

  it("receiving takes from the stock, undoing puts it back, and the stock never goes negative", async () => {
    const { admin, project } = await setup();
    const item = await newItem(admin, project);
    await stockIn(admin, item, 5, "استلام");
    const d = await newDistribution(admin, project, { stock_item_id: item.id, quantity_per_recipient: 2 });
    const ids = [await beneficiary(admin, project), await beneficiary(admin, project), await beneficiary(admin, project)];
    await send("POST", `/distributions/${d.id}/recipients`, { beneficiary_ids: ids }, admin.headers);
    const rows = (await get(`/distributions/${d.id}/recipients`, admin.headers)).json().data;
    const patch = (r, body) => send("PATCH", `/distributions/${d.id}/recipients/${r.id}`, body, admin.headers);

    expect((await patch(rows[0], { status: "received" })).json().data).toMatchObject({ status: "received", quantity: 2, received_at: expect.any(String) });
    expect(await balance(admin, item)).toBe(3);
    expect((await get(`/distributions/${d.id}`, admin.headers)).json().data.status).toBe("in_progress"); // the first receipt starts it
    expect((await patch(rows[1], { status: "received" })).statusCode).toBe(200);
    expect(await balance(admin, item)).toBe(1);

    const over = await patch(rows[2], { status: "received" }); // needs 2, only 1 left
    expect(over.statusCode).toBe(422);
    expect(over.json().errors.quantity[0]).toMatch(/1/);
    expect(await balance(admin, item)).toBe(1);
    expect((await patch(rows[2], { status: "received", quantity: 1 })).statusCode).toBe(200);
    expect(await balance(admin, item)).toBe(0);

    expect((await patch(rows[0], { status: "pending" })).json().data).toMatchObject({ status: "pending", quantity: 0, received_at: null });
    expect(await balance(admin, item)).toBe(2);
    // changing the quantity of a receipt re-takes it
    expect((await patch(rows[1], { status: "received", quantity: 1 })).statusCode).toBe(200);
    expect(await balance(admin, item)).toBe(3);

    const moves = (await get(`/stock/${item.id}/movements`, admin.headers)).json().data;
    expect(moves.some((m) => m.distribution?.code === "DST-0001" && m.delta < 0)).toBe(true);
    expect(moves.some((m) => m.note === "تراجع عن تسليم" && m.delta > 0)).toBe(true);
  });

  it("completing closes the list (pending becomes absent) and makes it read-only; cancelling needs nothing handed out", async () => {
    const { admin, project } = await setup();
    const d = await newDistribution(admin, project);
    const [x, y] = [await beneficiary(admin, project), await beneficiary(admin, project)];
    await send("POST", `/distributions/${d.id}/recipients`, { beneficiary_ids: [x, y] }, admin.headers);
    const rows = (await get(`/distributions/${d.id}/recipients`, admin.headers)).json().data;
    await send("PATCH", `/distributions/${d.id}/recipients/${rows[0].id}`, { status: "received" }, admin.headers);

    expect((await send("POST", `/distributions/${d.id}/status`, { status: "cancelled" }, admin.headers)).statusCode).toBe(409); // something was handed out
    const done = await send("POST", `/distributions/${d.id}/status`, { status: "completed" }, admin.headers);
    expect(done.json().data).toMatchObject({ status: "completed", completed_at: expect.any(String), counts: { total: 2, received: 1, absent: 1, pending: 0 } });

    for (const [method, url, body] of [
      ["PUT", `/distributions/${d.id}`, { title: "x" }],
      ["POST", `/distributions/${d.id}/status`, { status: "in_progress" }],
      ["POST", `/distributions/${d.id}/recipients`, { all: true }],
      ["PATCH", `/distributions/${d.id}/recipients/${rows[1].id}`, { status: "received" }],
    ]) expect((await send(method, url, body, admin.headers)).statusCode, `${method} ${url}`).toBe(409);
    expect((await send("POST", `/distributions/${d.id}/status`, { status: "bogus" }, admin.headers)).statusCode).toBe(422);

    const trail = await app.db("audit_logs").where({ entity_type: "distribution", entity_id: d.id }).orderBy("id");
    expect(trail.map((a) => a.action)).toEqual(["distribution.created", "distribution.recipients_added", "distribution.completed"]);
  });

  it("a distribution with nothing handed out can be cancelled, edited and deleted (creator, supervisor or admin)", async () => {
    const { admin, project } = await setup();
    const sara = await member(app, admin, { email: "s@org.org", permissions: WORK });
    const omar = await member(app, admin, { email: "o@org.org", permissions: WORK });
    await app.db("project_members").insert([{ project_id: project, user_id: sara.userId, project_role: "member" }, { project_id: project, user_id: omar.userId, project_role: "member" }]);
    const d = await send("POST", "/distributions", { project_id: project, title: "توزيع", aid_type: "طرود", scheduled_date: today() }, sara.headers).then((r) => r.json().data);
    expect((await send("PUT", `/distributions/${d.id}`, { title: "جديد", planned_count: "" }, omar.headers)).json().data).toMatchObject({ title: "جديد", planned_count: null });
    expect((await send("DELETE", `/distributions/${d.id}`, undefined, omar.headers)).statusCode).toBe(403); // not his, and he is no supervisor
    expect((await send("DELETE", `/distributions/${d.id}`, undefined, sara.headers)).statusCode).toBe(204);
    expect((await get(`/distributions/${d.id}`, admin.headers)).statusCode).toBe(404);

    const d2 = await newDistribution(admin, project);
    expect((await send("POST", `/distributions/${d2.id}/status`, { status: "cancelled" }, admin.headers)).json().data.status).toBe("cancelled");
  });

  it("a delivered distribution cannot be deleted; a stock item must belong to the project", async () => {
    const { admin, project } = await setup();
    const other = await makeProject(app, admin);
    const foreignItem = await newItem(admin, other, { name: "x" });
    expect((await send("POST", "/distributions", { project_id: project, title: "x", aid_type: "y", scheduled_date: today(), stock_item_id: foreignItem.id }, admin.headers)).json().errors.stock_item_id).toBeTruthy();
    const d = await newDistribution(admin, project);
    await send("POST", `/distributions/${d.id}/recipients`, { beneficiary_ids: [await beneficiary(admin, project)] }, admin.headers);
    const [row] = (await get(`/distributions/${d.id}/recipients`, admin.headers)).json().data;
    await send("PATCH", `/distributions/${d.id}/recipients/${row.id}`, { status: "received" }, admin.headers);
    expect((await send("DELETE", `/distributions/${d.id}`, undefined, admin.headers)).statusCode).toBe(409);
    expect((await send("DELETE", `/distributions/${d.id}/recipients/${row.id}`, undefined, admin.headers)).statusCode).toBe(409);
    await send("PATCH", `/distributions/${d.id}/recipients/${row.id}`, { status: "pending" }, admin.headers);
    expect((await send("DELETE", `/distributions/${d.id}/recipients/${row.id}`, undefined, admin.headers)).statusCode).toBe(204);
  });
});

describe("stock", () => {
  it("items are unique per project; the balance is the sum of movements; low stock is flagged", async () => {
    const { admin, project } = await setup();
    const item = await newItem(admin, project);
    expect(item).toMatchObject({ name: "طرد غذائي", unit: "طرد", min_level: 10, balance: 0, low: true });
    expect((await send("POST", "/stock", { project_id: project, name: "طرد غذائي" }, admin.headers)).json().errors.name).toBeTruthy();
    expect((await send("POST", "/stock", { project_id: await makeProject(app, admin), name: "طرد غذائي" }, admin.headers)).statusCode).toBe(201); // same name, another project

    expect((await stockIn(admin, item, 50, "دفعة")).json().data).toMatchObject({ balance: 50, low: false });
    const adj = await send("POST", `/stock/${item.id}/movements`, { kind: "adjust", quantity: -45, note: "جرد" }, admin.headers);
    expect(adj.json().data).toMatchObject({ balance: 5, low: true });
    expect((await get("/stock?low=1", admin.headers)).json().data.map((i) => i.id)).toContain(item.id);
    expect((await get("/stock?search=طرد", admin.headers)).json().meta.total).toBe(2);
  });

  it("validates movements: in must be positive, adjust needs a reason, never below zero", async () => {
    const { admin, project } = await setup();
    const item = await newItem(admin, project);
    await stockIn(admin, item, 5);
    const move = (body) => send("POST", `/stock/${item.id}/movements`, body, admin.headers);
    expect((await move({ kind: "in", quantity: 0 })).statusCode).toBe(422);
    expect((await move({ kind: "in", quantity: -3 })).statusCode).toBe(422);
    expect((await move({ kind: "adjust", quantity: -1 })).json().errors.note).toBeTruthy();
    expect((await move({ kind: "adjust", quantity: -6, note: "خطأ" })).json().errors.quantity[0]).toMatch(/5/);
    expect((await move({ kind: "out", quantity: 1 })).statusCode).toBe(422); // out only happens through a distribution
    expect(await balance(admin, item)).toBe(5);
  });

  it("an item with movements or a distribution cannot be deleted; an unused one can (supervisor or admin)", async () => {
    const { admin, project } = await setup();
    const sara = await member(app, admin, { permissions: WORK });
    await app.db("project_members").insert({ project_id: project, user_id: sara.userId, project_role: "member" });
    const used = await newItem(admin, project, { name: "مستخدم" });
    await stockIn(admin, used, 1);
    const fresh = await newItem(admin, project, { name: "جديد" });
    expect((await send("DELETE", `/stock/${used.id}`, undefined, admin.headers)).statusCode).toBe(409);
    expect((await send("DELETE", `/stock/${fresh.id}`, undefined, sara.headers)).statusCode).toBe(403); // a plain member
    expect((await send("DELETE", `/stock/${fresh.id}`, undefined, admin.headers)).statusCode).toBe(204);
    const trail = await app.db("audit_logs").where({ entity_type: "stock_item" }).orderBy("id");
    expect(trail.map((a) => a.action)).toEqual(["stock_item.created", "stock.received", "stock_item.created", "stock_item.deleted"]);
  });
});

describe("overview", () => {
  it("counts by status, this month's reach, upcoming distributions and low stock — only in the caller's projects", async () => {
    const { admin, project } = await setup();
    const sara = await member(app, admin, { permissions: VIEW });
    await app.db("project_members").insert({ project_id: project, user_id: sara.userId, project_role: "member" });
    const item = await newItem(admin, project, { min_level: 100 });
    await stockIn(admin, item, 10);
    const d = await newDistribution(admin, project, { stock_item_id: item.id });
    await send("POST", `/distributions/${d.id}/recipients`, { beneficiary_ids: [await beneficiary(admin, project)] }, admin.headers);
    const [row] = (await get(`/distributions/${d.id}/recipients`, admin.headers)).json().data;
    await send("PATCH", `/distributions/${d.id}/recipients/${row.id}`, { status: "received" }, admin.headers);
    await newDistribution(admin, await makeProject(app, admin)); // a project Sara is not in

    const asAdmin = (await get("/field-ops/overview", admin.headers)).json().data;
    expect(asAdmin.distributions).toEqual({ planned: 1, in_progress: 1, completed: 0, cancelled: 0 });
    expect(asAdmin.this_month).toEqual({ households_reached: 1, quantity: 1 });
    expect(asAdmin.upcoming).toHaveLength(2);
    expect(asAdmin.low_stock).toEqual([expect.objectContaining({ id: item.id, balance: 9, min_level: 100 })]);

    const asSara = (await get("/field-ops/overview", sara.headers)).json().data;
    expect(asSara.distributions).toEqual({ planned: 0, in_progress: 1, completed: 0, cancelled: 0 });
    expect(asSara.upcoming).toHaveLength(1);
  });
});

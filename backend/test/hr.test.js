// Human resources: contracts, leave (types, requests, approvals, balances) and the workforce overview.
import { afterEach, describe, expect, it } from "vitest";
import { testApp, signedInAdmin, member } from "./helpers.js";
import { workingDays, addDays } from "../src/modules/hr/leave-days.js";

let app;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const get = (url, headers) => app.inject({ url, headers });
const send = (method, url, payload, headers) => app.inject({ method, url, payload, headers });
const otherOrg = () => signedInAdmin(app, { admin_email: "boss@other.org", organization_name: "B", organization_email: "x@other.org" });

const STAFF = ["leave.view", "leave.create"];
const BOSS = [...STAFF, "leave.approve", "hr.view"];
const today = () => new Date().toISOString().slice(0, 10);
const nextWeekday = (from, dow) => {
  // the first date at or after `from` that falls on weekday `dow` (0 = Sunday)
  let d = from;
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== dow) d = addDays(d, 1);
  return d;
};
const SUNDAY = nextWeekday(addDays(today(), 14), 0); // a Sunday two or three weeks away
const THURSDAY = addDays(SUNDAY, 4);

describe("working days", () => {
  it("counts Sunday–Thursday and skips Friday and Saturday", () => {
    expect(workingDays("2026-03-01", "2026-03-05")).toBe(5); // Sun..Thu
    expect(workingDays("2026-03-01", "2026-03-08")).toBe(6); // Sun..Sun (Fri + Sat skipped)
    expect(workingDays("2026-03-06", "2026-03-07")).toBe(0); // Fri + Sat
    expect(workingDays("2026-03-02", "2026-03-02")).toBe(1);
    expect(workingDays("2026-03-05", "2026-03-01")).toBe(0); // backwards
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
  });
});

describe("the unit switch", () => {
  it("is on by default; off answers 403 everywhere; leave needs its own permissions", async () => {
    app = await testApp();
    const admin = await signedInAdmin(app);
    expect((await get("/leave/types", admin.headers)).statusCode).toBe(200);
    const nobody = await member(app, admin, { permissions: ["projects.view"] });
    for (const url of ["/leave/types", "/leave/requests", "/leave/balance", "/hr/overview", "/hr/contracts"]) expect((await get(url, nobody.headers)).statusCode, url).toBe(403);
    await send("PATCH", "/units/3", { enabled: false }, admin.headers);
    for (const url of ["/leave/types", "/hr/overview", "/hr/contracts"]) expect((await get(url, admin.headers)).statusCode, url).toBe(403);
  });
});

describe("contracts", () => {
  it("hr.manage creates, edits and deletes; hr.view only reads; states and filters follow the dates", async () => {
    app = await testApp();
    const admin = await signedInAdmin(app);
    const boss = await member(app, admin, { email: "b@org.org", permissions: BOSS });
    const sara = await member(app, admin, { email: "s@org.org", permissions: STAFF });
    const make = (body, who = admin) => send("POST", "/hr/contracts", { user_id: sara.userId, contract_type: "fixed_term", start_date: addDays(today(), -100), end_date: addDays(today(), 20), position: "باحثة", ...body }, who.headers);

    expect((await make({}, boss)).statusCode).toBe(403); // can read, cannot write
    const res = await make({});
    expect(res.statusCode).toBe(201);
    expect(res.json().data).toMatchObject({ contract_type: "fixed_term", state: "expiring", position: "باحثة", user: { id: sara.userId, name: "Member" } });
    expect((await get("/hr/contracts", sara.headers)).statusCode).toBe(403); // no hr.view

    const list = async (qs) => (await get(`/hr/contracts?${qs}`, boss.headers)).json().data;
    expect(await list("state=expiring")).toHaveLength(1);
    expect(await list("state=active")).toHaveLength(0);
    expect(await list("state=ended")).toHaveLength(0);
    expect(await list(`user_id=${sara.userId}`)).toHaveLength(1);
    expect(await list("search=باحثة")).toHaveLength(1);
    expect(await list("type=permanent")).toHaveLength(0);

    const id = res.json().data.id;
    const renewed = await send("PUT", `/hr/contracts/${id}`, { end_date: addDays(today(), 300) }, admin.headers);
    expect(renewed.json().data.state).toBe("active");
    expect((await send("DELETE", `/hr/contracts/${id}`, undefined, boss.headers)).statusCode).toBe(403);
    expect((await send("DELETE", `/hr/contracts/${id}`, undefined, admin.headers)).statusCode).toBe(204);
    const trail = await app.db("audit_logs").where({ entity_type: "contract" }).orderBy("id");
    expect(trail.map((a) => a.action)).toEqual(["contract.created", "contract.updated", "contract.deleted"]);
  });

  it("validates: fixed-term needs an end, the end cannot precede the start, no overlap, same organization", async () => {
    app = await testApp();
    const admin = await signedInAdmin(app);
    const sara = await member(app, admin, { permissions: STAFF });
    const post = (body) => send("POST", "/hr/contracts", { user_id: sara.userId, contract_type: "permanent", start_date: "2026-01-01", ...body }, admin.headers);

    expect((await post({ contract_type: "fixed_term" })).json().errors.end_date).toBeTruthy();
    expect((await post({ contract_type: "consultant", end_date: "2025-12-01" })).json().errors.end_date).toBeTruthy();
    expect((await post({ user_id: 9999 })).json().errors.user_id).toBeTruthy();
    expect((await post({ project_id: 9999 })).json().errors.project_id).toBeTruthy();
    expect((await post({ contract_type: "other" })).statusCode).toBe(422);

    expect((await post({ contract_type: "fixed_term", start_date: "2026-01-01", end_date: "2026-06-30" })).statusCode).toBe(201);
    expect((await post({ contract_type: "fixed_term", start_date: "2026-06-01", end_date: "2026-12-31" })).json().errors.start_date).toBeTruthy(); // overlaps
    const renewal = await post({ contract_type: "permanent", start_date: "2026-07-01" });
    expect(renewal.statusCode).toBe(201); // starts the day after
    expect((await post({ start_date: "2026-09-01" })).json().errors.start_date).toBeTruthy(); // open-ended one is running

    const b = await otherOrg();
    expect((await send("POST", "/hr/contracts", { user_id: sara.userId, contract_type: "permanent", start_date: "2026-01-01" }, b.headers)).json().errors.user_id).toBeTruthy();
    expect((await get(`/hr/contracts/${renewal.json().data.id}`, b.headers)).statusCode).toBe(404);
    expect((await send("PUT", `/hr/contracts/${renewal.json().data.id}`, { notes: "x" }, b.headers)).statusCode).toBe(404);
  });
});

describe("leave types and balances", () => {
  it("every organization starts with the usual types; hr.manage edits them; a used type cannot be deleted", async () => {
    app = await testApp();
    const admin = await signedInAdmin(app);
    const sara = await member(app, admin, { permissions: STAFF });
    const types = (await get("/leave/types", sara.headers)).json().data;
    expect(types.map((t) => [t.name, t.days_per_year])).toEqual([["إجازة سنوية", 14], ["إجازة مرضية", 14], ["إجازة طارئة", 3], ["إجازة بدون راتب", null]]);

    expect((await send("POST", "/leave/types", { name: "دراسية", days_per_year: 5 }, sara.headers)).statusCode).toBe(403);
    const created = await send("POST", "/leave/types", { name: "دراسية", days_per_year: 5 }, admin.headers);
    expect(created.statusCode).toBe(201);
    expect((await send("POST", "/leave/types", { name: "دراسية" }, admin.headers)).json().errors.name).toBeTruthy();
    expect((await send("PUT", `/leave/types/${created.json().data.id}`, { days_per_year: "" }, admin.headers)).json().data.days_per_year).toBeNull();

    await send("POST", "/leave/requests", { leave_type_id: types[0].id, start_date: SUNDAY, end_date: SUNDAY }, sara.headers);
    expect((await send("DELETE", `/leave/types/${types[0].id}`, undefined, admin.headers)).statusCode).toBe(409);
    expect((await send("DELETE", `/leave/types/${created.json().data.id}`, undefined, admin.headers)).statusCode).toBe(204);
  });

  it("the balance counts approved and pending days of the year; someone else's balance needs hr.view", async () => {
    app = await testApp();
    const admin = await signedInAdmin(app);
    const sara = await member(app, admin, { email: "s@org.org", permissions: STAFF });
    const boss = await member(app, admin, { email: "b@org.org", permissions: BOSS });
    const [annual] = (await get("/leave/types", sara.headers)).json().data;
    const year = Number(SUNDAY.slice(0, 4));
    const ask = (body) => send("POST", "/leave/requests", { leave_type_id: annual.id, ...body }, sara.headers);

    const first = await ask({ start_date: SUNDAY, end_date: THURSDAY }); // 5 working days
    expect(first.json().data).toMatchObject({ days: 5, status: "pending" });
    const bal = async (who = sara, qs = `year=${year}`) => (await get(`/leave/balance?${qs}`, who.headers)).json().data.balances.find((b) => b.leave_type.id === annual.id);
    expect(await bal()).toMatchObject({ allowance: 14, used: 0, pending: 5, remaining: 9 });
    await send("POST", `/leave/requests/${first.json().data.id}/approve`, {}, boss.headers);
    expect(await bal()).toMatchObject({ used: 5, pending: 0, remaining: 9 });

    expect((await get(`/leave/balance?user_id=${sara.userId}&year=${year}`, boss.headers)).statusCode).toBe(200);
    expect((await get(`/leave/balance?user_id=${boss.userId}`, sara.headers)).statusCode).toBe(403);
    expect((await get("/leave/balance?user_id=99999", boss.headers)).statusCode).toBe(404);
  });
});

describe("leave requests", () => {
  async function setup() {
    app = await testApp();
    const admin = await signedInAdmin(app);
    const sara = await member(app, admin, { email: "s@org.org", permissions: STAFF });
    const boss = await member(app, admin, { email: "b@org.org", permissions: BOSS });
    const [annual, sick] = (await get("/leave/types", sara.headers)).json().data;
    const ask = (body, who = sara) => send("POST", "/leave/requests", { leave_type_id: annual.id, start_date: SUNDAY, end_date: addDays(SUNDAY, 1), reason: "سفر", ...body }, who.headers);
    return { admin, sara, boss, annual, sick, ask };
  }

  it("a request counts working days, notifies the approvers and is audited", async () => {
    const { sara, boss, ask } = await setup();
    const res = await ask({});
    expect(res.statusCode).toBe(201);
    expect(res.json().data).toMatchObject({ days: 2, status: "pending", user: { id: sara.userId }, can_cancel: true, can_decide: false });
    const notes = await app.db("notifications").where({ user_id: boss.userId });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ title: "طلب إجازة جديد", type: "leave" });
    expect(await app.db("notifications").where({ user_id: sara.userId })).toHaveLength(0);
    expect((await app.db("audit_logs").where({ action: "leave.requested" }))).toHaveLength(1);
  });

  it("validates: end before start, all weekend, overlap, unknown type, allowance", async () => {
    const { ask, annual } = await setup();
    expect((await ask({ end_date: addDays(SUNDAY, -1) })).json().errors.end_date).toBeTruthy();
    const friday = addDays(SUNDAY, -2);
    expect((await ask({ start_date: friday, end_date: addDays(friday, 1) })).json().errors.end_date[0]).toMatch(/عطلة/);
    expect((await ask({ leave_type_id: 9999 })).json().errors.leave_type_id).toBeTruthy();
    expect((await ask({})).statusCode).toBe(201);
    expect((await ask({ start_date: addDays(SUNDAY, 1), end_date: addDays(SUNDAY, 2) })).json().errors.start_date).toBeTruthy(); // overlaps the first
    // 14 days a year, 2 are already reserved: three more weeks do not fit
    const far = nextWeekday(addDays(SUNDAY, 7), 0);
    const over = await ask({ start_date: far, end_date: addDays(far, 20) });
    expect(over.statusCode).toBe(422);
    expect(over.json().errors.leave_type_id[0]).toMatch(/رصيدك/);
    expect(annual.days_per_year).toBe(14);
  });

  it("approve / reject: leave.approve only, never your own request, a reason for rejecting, once", async () => {
    const { admin, sara, boss, ask } = await setup();
    const mine = (await ask({}, boss)).json().data;
    expect((await send("POST", `/leave/requests/${mine.id}/approve`, {}, boss.headers)).statusCode).toBe(403); // not your own
    expect((await send("POST", `/leave/requests/${mine.id}/approve`, {}, admin.headers)).json().data.status).toBe("approved");

    const hers = (await ask({ start_date: addDays(SUNDAY, 7), end_date: addDays(SUNDAY, 7) })).json().data;
    expect((await send("POST", `/leave/requests/${hers.id}/approve`, {}, sara.headers)).statusCode).toBe(403);
    expect((await send("POST", `/leave/requests/${hers.id}/reject`, {}, boss.headers)).json().errors.note).toBeTruthy();
    const rejected = await send("POST", `/leave/requests/${hers.id}/reject`, { note: "ضغط عمل" }, boss.headers);
    expect(rejected.json().data).toMatchObject({ status: "rejected", decision_note: "ضغط عمل", decided_by: { id: boss.userId } });
    expect((await send("POST", `/leave/requests/${hers.id}/approve`, {}, boss.headers)).statusCode).toBe(409);

    const told = await app.db("notifications").where({ user_id: sara.userId });
    expect(told.map((n) => n.title)).toEqual(["تم رفض طلب إجازتك"]);
    const trail = await app.db("audit_logs").where({ entity_type: "leave", entity_id: hers.id }).orderBy("id");
    expect(trail.map((a) => a.action)).toEqual(["leave.requested", "leave.rejected"]);
  });

  it("lists: mine by default; approvals only for approvers; all only with hr.view; filters by status", async () => {
    const { admin, sara, boss, ask } = await setup();
    const a = (await ask({})).json().data;
    await ask({ start_date: addDays(SUNDAY, 7), end_date: addDays(SUNDAY, 7) }, boss);
    await send("POST", `/leave/requests/${a.id}/approve`, {}, boss.headers);

    const ids = async (qs, who) => (await get(`/leave/requests?${qs}`, who.headers)).json().data.map((x) => x.id);
    expect(await ids("", sara)).toEqual([a.id]);
    expect((await get("/leave/requests?scope=approvals", sara.headers)).statusCode).toBe(403);
    expect((await get("/leave/requests?scope=all", sara.headers)).statusCode).toBe(403);
    expect((await get("/leave/requests?scope=nope", sara.headers)).statusCode).toBe(422);
    expect(await ids("scope=approvals", boss)).toEqual([a.id]); // others' requests only
    expect(await ids("scope=approvals&status=pending", boss)).toEqual([]);
    expect(await ids("scope=all", boss)).toHaveLength(2);
    expect(await ids(`scope=all&user_id=${sara.userId}`, admin)).toEqual([a.id]);
    expect((await get("/leave/requests?scope=approvals", boss.headers)).json().data[0]).toMatchObject({ can_decide: false, status: "approved" });
  });

  it("cancel: the requester only, pending (or approved and not started yet)", async () => {
    const { sara, boss, ask } = await setup();
    const r = (await ask({})).json().data;
    expect((await send("POST", `/leave/requests/${r.id}/cancel`, undefined, boss.headers)).statusCode).toBe(404);
    expect((await send("POST", `/leave/requests/${r.id}/cancel`, undefined, sara.headers)).json().data.status).toBe("cancelled");
    expect((await send("POST", `/leave/requests/${r.id}/cancel`, undefined, sara.headers)).statusCode).toBe(409);
    // the days are free again
    expect((await ask({})).statusCode).toBe(201);
    // approved but already started cannot be withdrawn
    const [{ id }] = await app.db("leave_requests").insert({ organization_id: sara.organizationId, user_id: sara.userId, leave_type_id: 1, start_date: addDays(today(), -3), end_date: addDays(today(), 1), days: 3, status: "approved" }, ["id"]);
    expect((await send("POST", `/leave/requests/${id}/cancel`, undefined, sara.headers)).statusCode).toBe(409);
  });

  it("other organizations see and decide nothing", async () => {
    const { ask, boss } = await setup();
    const r = (await ask({})).json().data;
    const b = await otherOrg();
    expect((await send("POST", `/leave/requests/${r.id}/approve`, {}, b.headers)).statusCode).toBe(404);
    expect((await get("/leave/requests?scope=all", b.headers)).json().meta.total).toBe(0);
    expect(boss.organizationId).not.toBe(b.organizationId);
  });
});

describe("overview", () => {
  it("headcount, people without a contract, contracts ending soon (not when renewed), who is on leave today, pending requests", async () => {
    app = await testApp();
    const admin = await signedInAdmin(app);
    const boss = await member(app, admin, { email: "b@org.org", permissions: BOSS });
    const a = await member(app, admin, { email: "a@org.org", name: "أحمد", permissions: STAFF });
    const c = await member(app, admin, { email: "c@org.org", name: "سلمى", permissions: STAFF });
    await app.db("users").where({ id: a.userId }).update({ department: "العمليات" });
    const contract = (user, body) => send("POST", "/hr/contracts", { user_id: user.userId, contract_type: "fixed_term", start_date: addDays(today(), -100), end_date: addDays(today(), 30), ...body }, admin.headers);
    await contract(a, {});
    await contract(c, {});
    await contract(c, { contract_type: "permanent", start_date: addDays(today(), 31), end_date: null }); // renewal: not expiring any more
    await app.db("leave_requests").insert({ organization_id: admin.organizationId, user_id: a.userId, leave_type_id: (await get("/leave/types", a.headers)).json().data[0].id, start_date: addDays(today(), -1), end_date: addDays(today(), 1), days: 2, status: "approved" });
    await send("POST", "/leave/requests", { leave_type_id: (await get("/leave/types", c.headers)).json().data[0].id, start_date: SUNDAY, end_date: SUNDAY }, c.headers);

    expect((await get("/hr/overview", a.headers)).statusCode).toBe(403);
    const { data } = (await get("/hr/overview", boss.headers)).json();
    expect(data.headcount.active).toBe(4); // admin, boss, a, c
    expect(data.headcount.by_department).toEqual(expect.arrayContaining([{ department: "العمليات", count: 1 }]));
    expect(data.without_contract.map((p) => p.id).sort()).toEqual([admin.userId, boss.userId].sort());
    expect(data.expiring_contracts.map((x) => x.user.id)).toEqual([a.userId]);
    expect(data.expiring_contracts[0].days_left).toBe(30);
    expect(data.on_leave_today).toEqual([{ user: { id: a.userId, name: "أحمد" }, leave_type: "إجازة سنوية", until: addDays(today(), 1) }]);
    expect(data.pending_leave).toBe(1);
    expect(data.expiry_window_days).toBe(60);
  });
});

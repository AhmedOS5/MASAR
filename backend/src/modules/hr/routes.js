// Human resources unit: contracts, leave, and a one-page overview of the workforce. Needs the unit switched on.
import { unitGuard } from "../units/guard.js";
import { addDays, todayUtc } from "./leave-days.js";
import contractRoutes, { EXPIRY_WINDOW_DAYS } from "./contracts.js";
import leaveRoutes from "./leave.js";

export default async function hrRoutes(app) {
  const { db } = app;
  const can = unitGuard(app, "hr", "الموارد البشرية");

  await app.register(contractRoutes);
  await app.register(leaveRoutes);

  app.get("/hr/overview", can("hr.view"), async (request) => {
    const orgId = request.auth.organizationId;
    const today = todayUtc();
    const edge = addDays(today, EXPIRY_WINDOW_DAYS);

    const people = await db("users").where({ organization_id: orgId, status: "active" }).select("id", "name", "department");
    const byDepartment = {};
    for (const p of people) byDepartment[p.department || "بدون قسم"] = (byDepartment[p.department || "بدون قسم"] ?? 0) + 1;

    // people whose contracts cover today
    const covered = new Set(
      await db("employment_contracts").where({ organization_id: orgId }).where("start_date", "<=", today).where((w) => w.whereNull("end_date").orWhere("end_date", ">=", today)).pluck("user_id"),
    );
    const expiring = await db("employment_contracts as c")
      .join("users as u", "u.id", "c.user_id")
      .where("c.organization_id", orgId)
      .where("c.end_date", ">=", today)
      .where("c.end_date", "<=", edge)
      // a renewal (a later contract of the same person) means it is not really expiring
      .whereNotExists(db("employment_contracts as n").whereRaw("n.user_id = c.user_id").whereRaw("n.start_date > c.start_date"))
      .select("c.id", "c.user_id", "c.contract_type", "c.end_date", "u.name as user_name")
      .orderBy("c.end_date");

    const onLeave = await db("leave_requests as l")
      .join("users as u", "u.id", "l.user_id")
      .join("leave_types as t", "t.id", "l.leave_type_id")
      .where({ "l.organization_id": orgId, "l.status": "approved" })
      .where("l.start_date", "<=", today)
      .where("l.end_date", ">=", today)
      .select("l.user_id", "u.name as user_name", "t.name as type_name", "l.end_date")
      .orderBy("u.name");
    const pending = await db("leave_requests").where({ organization_id: orgId, status: "pending" }).count({ n: "*" }).first();

    return {
      data: {
        headcount: { active: people.length, by_department: Object.entries(byDepartment).map(([department, count]) => ({ department, count })).sort((a, b) => b.count - a.count) },
        without_contract: people.filter((p) => !covered.has(p.id)).map((p) => ({ id: p.id, name: p.name, department: p.department })),
        expiring_contracts: expiring.map((c) => ({ id: c.id, user: { id: c.user_id, name: c.user_name }, contract_type: c.contract_type, end_date: c.end_date, days_left: Math.round((Date.parse(c.end_date) - Date.parse(today)) / 86_400_000) })),
        on_leave_today: onLeave.map((l) => ({ user: { id: l.user_id, name: l.user_name }, leave_type: l.type_name, until: l.end_date })),
        pending_leave: Number(pending?.n ?? 0),
        expiry_window_days: EXPIRY_WINDOW_DAYS,
      },
    };
  });
}

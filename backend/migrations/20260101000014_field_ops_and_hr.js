// Field operations and human resources become real units (both on by default, like MEAL).
//
// Field operations: distributions of aid (what, where, when, to which beneficiaries of a project, who actually received it)
// and the stock the aid comes from. HR: employment contracts and leave (types, requests, balances).
// Everything is scoped by organization; field operations additionally by project.
import { nowDefault, timestamps, tenant, userRef } from "../src/db/schema-helpers.js";

const BEFORE = {
  2: { description: "تخطيط الزيارات الميدانية ومتابعة الفرق في المواقع.", tier: "core", availability: "available", roles_count: 0, screens_count: 0, manager_roles: "مشرف ميداني", href: null },
  3: { description: "ملفات الموظفين والإجازات والتقييم الوظيفي.", tier: "optional", availability: "in_development", roles_count: 0, screens_count: 0, manager_roles: null, href: null },
};
const AFTER = {
  2: {
    description: "توزيعات المساعدات في المواقع: من يستلم وماذا وأين ومتى، مع متابعة المخزون الذي تخرج منه المواد.",
    tier: "core",
    availability: "available",
    roles_count: 2, // field_ops.view, field_ops.manage
    screens_count: 3, // overview, distributions (+ the distribution's page), stock
    manager_roles: "مشرف ميداني",
    href: "/dashboard/field-ops",
  },
  3: {
    description: "عقود الموظفين (وتنبيه انتهائها) وطلبات الإجازات وأرصدتها وملخص القوى العاملة.",
    tier: "core",
    availability: "available",
    roles_count: 5, // hr.view, hr.manage, leave.view, leave.create, leave.approve
    screens_count: 3, // overview, leave, contracts
    manager_roles: "مسؤول الموارد البشرية",
    href: "/dashboard/hr",
  },
};

export async function up(knex) {
  for (const [id, patch] of Object.entries(AFTER)) await knex("units").where({ id: Number(id) }).update(patch);

  // ------------------------------------------------------------------ stock
  await knex.schema.createTable("stock_items", (t) => {
    t.increments("id");
    tenant(t);
    t.integer("project_id").unsigned().notNullable().references("id").inTable("projects").onDelete("CASCADE");
    t.string("name", 150).notNullable();
    t.string("unit", 40).notNullable().defaultTo("وحدة"); // what one piece is: طرد، بطانية، لتر …
    t.integer("min_level").unsigned(); // below this the item shows up as low stock
    userRef(t, "created_by");
    timestamps(knex, t);
    t.unique(["project_id", "name"]);
  });

  // The balance of an item is the sum of its movements (never stored, so it cannot drift).
  await knex.schema.createTable("distributions", (t) => {
    t.increments("id");
    tenant(t);
    t.integer("project_id").unsigned().notNullable().references("id").inTable("projects").onDelete("CASCADE");
    t.string("code", 20).notNullable();
    t.string("title", 255).notNullable();
    t.string("aid_type", 120).notNullable(); // طرود غذائية، قسائم، بطانيات …
    t.string("region", 100);
    t.string("location", 255);
    t.date("scheduled_date").notNullable();
    t.string("status", 20).notNullable().defaultTo("planned"); // planned | in_progress | completed | cancelled
    t.integer("planned_count").unsigned(); // households expected
    t.integer("quantity_per_recipient").unsigned().notNullable().defaultTo(1);
    t.integer("stock_item_id").unsigned().references("id").inTable("stock_items").onDelete("SET NULL");
    t.text("notes");
    t.timestamp("completed_at");
    userRef(t, "created_by");
    timestamps(knex, t);
    t.unique(["organization_id", "code"]);
    t.index(["project_id", "status"]);
    t.index(["organization_id", "scheduled_date"]);
  });

  await knex.schema.createTable("distribution_recipients", (t) => {
    t.increments("id");
    tenant(t);
    t.integer("distribution_id").unsigned().notNullable().references("id").inTable("distributions").onDelete("CASCADE");
    t.integer("beneficiary_id").unsigned().notNullable().references("id").inTable("beneficiaries").onDelete("CASCADE");
    t.string("status", 20).notNullable().defaultTo("pending"); // pending | received | absent
    t.integer("quantity").unsigned().notNullable().defaultTo(0); // what was handed over (0 until received)
    t.timestamp("received_at");
    userRef(t, "recorded_by");
    t.string("note", 500);
    timestamps(knex, t);
    t.unique(["distribution_id", "beneficiary_id"]); // one line per household in a distribution: no double receipt
    t.index(["distribution_id", "status"]);
    t.index(["beneficiary_id"]);
  });

  await knex.schema.createTable("stock_movements", (t) => {
    t.increments("id");
    tenant(t);
    t.integer("stock_item_id").unsigned().notNullable().references("id").inTable("stock_items").onDelete("CASCADE");
    t.string("kind", 10).notNullable(); // in | out | adjust
    t.integer("delta").notNullable(); // signed: + adds to the stock, - takes from it
    t.integer("distribution_id").unsigned().references("id").inTable("distributions").onDelete("SET NULL");
    t.integer("recipient_id").unsigned().references("id").inTable("distribution_recipients").onDelete("SET NULL");
    t.string("note", 500);
    userRef(t, "created_by");
    t.timestamp("created_at").notNullable().defaultTo(nowDefault(knex));
    t.index(["stock_item_id"]);
  });

  // ------------------------------------------------------------------ HR
  await knex.schema.createTable("employment_contracts", (t) => {
    t.increments("id");
    tenant(t);
    t.integer("user_id").unsigned().notNullable().references("id").inTable("users").onDelete("CASCADE");
    t.string("contract_type", 20).notNullable(); // permanent | fixed_term | project_funded | consultant
    t.date("start_date").notNullable();
    t.date("end_date"); // null = open-ended (permanent)
    t.string("position", 150);
    t.integer("project_id").unsigned().references("id").inTable("projects").onDelete("SET NULL"); // the project that funds it
    t.text("notes");
    userRef(t, "created_by");
    timestamps(knex, t);
    t.index(["organization_id", "end_date"]);
    t.index(["user_id"]);
  });

  await knex.schema.createTable("leave_types", (t) => {
    t.increments("id");
    tenant(t);
    t.string("name", 100).notNullable();
    t.integer("days_per_year").unsigned(); // working days a year; null = no cap
    t.integer("sort_order").notNullable().defaultTo(0);
    timestamps(knex, t);
    t.unique(["organization_id", "name"]);
  });

  await knex.schema.createTable("leave_requests", (t) => {
    t.increments("id");
    tenant(t);
    t.integer("user_id").unsigned().notNullable().references("id").inTable("users").onDelete("CASCADE");
    t.integer("leave_type_id").unsigned().notNullable().references("id").inTable("leave_types");
    t.date("start_date").notNullable();
    t.date("end_date").notNullable();
    t.integer("days").unsigned().notNullable(); // working days (weekend excluded), counted when the request is made
    t.string("reason", 1000);
    t.string("status", 20).notNullable().defaultTo("pending"); // pending | approved | rejected | cancelled
    userRef(t, "decided_by");
    t.timestamp("decided_at");
    t.string("decision_note", 500);
    timestamps(knex, t);
    t.index(["organization_id", "status"]);
    t.index(["user_id", "start_date"]);
  });
}

export async function down(knex) {
  for (const table of ["leave_requests", "leave_types", "employment_contracts", "stock_movements", "distribution_recipients", "distributions", "stock_items"]) {
    await knex.schema.dropTableIfExists(table);
  }
  await knex("org_units").whereIn("unit_id", [2, 3]).del();
  for (const [id, patch] of Object.entries(BEFORE)) await knex("units").where({ id: Number(id) }).update(patch);
}

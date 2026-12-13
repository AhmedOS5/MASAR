// The beneficiaries unit: an organization-wide directory of the beneficiaries registered inside the projects the caller
// reaches, with archiving and deletion. It is an optional unit (off until the system admin switches it on).
// Archiving keeps the record and its files but takes it out of the working lists; deleting removes it for good.
import { userRef } from "../src/db/schema-helpers.js";

const UNIT = {
  id: 4,
  key: "beneficiaries",
  title: "المستفيدون",
  description: "دليل المستفيدين في كل مشاريع المؤسسة: بحث وتصفية وتصفح، أرشفة واسترجاع وحذف بحسب الصلاحيات.",
  tier: "optional",
  availability: "available",
  roles_count: 4, // beneficiaries.view, .edit, .archive, .delete
  screens_count: 1, // the directory
  manager_roles: "مدير، مسؤول متابعة وتقييم",
  icon: "heart-handshake",
  href: "/dashboard/beneficiaries",
  sort_order: 4,
};

export async function up(knex) {
  await knex.schema.alterTable("beneficiaries", (t) => {
    t.timestamp("archived_at");
    userRef(t, "archived_by");
    t.index(["organization_id", "archived_at"]);
  });
  await knex("units").insert(UNIT);
}

export async function down(knex) {
  await knex("org_units").where({ unit_id: UNIT.id }).del();
  await knex("units").where({ id: UNIT.id }).del();
  await knex.schema.alterTable("beneficiaries", (t) => {
    t.dropIndex(["organization_id", "archived_at"]);
    t.dropColumn("archived_by");
    t.dropColumn("archived_at");
  });
}

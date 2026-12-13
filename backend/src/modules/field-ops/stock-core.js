// Stock is a ledger: an item's balance is the sum of its movements. Taking from it never goes below zero.
import { ValidationError } from "../../lib/errors.js";
import { nowIso } from "../../lib/time.js";

export async function balanceOf(db, itemId) {
  const row = await db("stock_movements").where({ stock_item_id: itemId }).sum({ total: "delta" }).first();
  return Number(row?.total ?? 0);
}

/** Balances of several items at once: Map(itemId -> number). */
export async function balancesOf(db, itemIds) {
  const map = new Map(itemIds.map((i) => [i, 0]));
  if (!itemIds.length) return map;
  const rows = await db("stock_movements").whereIn("stock_item_id", itemIds).groupBy("stock_item_id").select("stock_item_id").sum({ total: "delta" });
  for (const r of rows) map.set(r.stock_item_id, Number(r.total));
  return map;
}

/**
 * Append a movement inside a transaction. The item row is locked first (PostgreSQL; SQLite serialises writers anyway) so two
 * people handing out the last pieces at once cannot both succeed. `field` names the input the error belongs to.
 */
export async function moveStock(trx, { organizationId, itemId, kind, delta, note = null, userId = null, distributionId = null, recipientId = null, field = "quantity" }) {
  if (!Number.isInteger(delta) || delta === 0) throw new ValidationError({ [field]: ["الكمية يجب أن تكون عدداً صحيحاً غير صفر."] });
  await trx("stock_items").where({ id: itemId }).forUpdate().first("id");
  const balance = await balanceOf(trx, itemId);
  if (balance + delta < 0) {
    throw new ValidationError({ [field]: [`الكمية المتاحة في المخزون ${balance} فقط.`] });
  }
  await trx("stock_movements").insert({
    organization_id: organizationId, stock_item_id: itemId, kind, delta, distribution_id: distributionId, recipient_id: recipientId, note, created_by: userId, created_at: nowIso(),
  });
  return balance + delta;
}

import { get, post, put, patch, del, listOf, metaOf, unwrap } from "@/lib/http";

const enc = encodeURIComponent;
const page = async (res) => ({ items: listOf(res), meta: metaOf(res) });

// ---- the field-operations unit: distributions (with recipients) and stock ----
export const getFieldOpsOverview = async () => unwrap(await get("/field-ops/overview"));

export async function listDistributions(params) {
  return page(await get("/distributions", params));
}
export const getDistribution = async (id) => unwrap(await get(`/distributions/${enc(id)}`));
export const createDistribution = (body) => post("/distributions", body);
export const updateDistribution = (id, body) => put(`/distributions/${enc(id)}`, body);
/** status: "in_progress" | "completed" | "cancelled" */
export const setDistributionStatus = (id, status) => post(`/distributions/${enc(id)}/status`, { status });
export const deleteDistribution = (id) => del(`/distributions/${enc(id)}`);

export async function listRecipients(id, params) {
  return page(await get(`/distributions/${enc(id)}/recipients`, params));
}
/** body: { beneficiary_ids: [...] } or { all: true, region? } */
export const addRecipients = async (id, body) => unwrap(await post(`/distributions/${enc(id)}/recipients`, body));
/** body: { status: "received" | "absent" | "pending", quantity?, note? } */
export const setRecipient = (id, rid, body) => patch(`/distributions/${enc(id)}/recipients/${enc(rid)}`, body);
export const removeRecipient = (id, rid) => del(`/distributions/${enc(id)}/recipients/${enc(rid)}`);

export async function listStock(params) {
  return page(await get("/stock", params));
}
export const createStockItem = (body) => post("/stock", body);
export const updateStockItem = (id, body) => put(`/stock/${enc(id)}`, body);
export const deleteStockItem = (id) => del(`/stock/${enc(id)}`);
/** body: { kind: "in" | "adjust", quantity, note } */
export const addStockMovement = (id, body) => post(`/stock/${enc(id)}/movements`, body);
export async function listStockMovements(id, params) {
  return page(await get(`/stock/${enc(id)}/movements`, params));
}

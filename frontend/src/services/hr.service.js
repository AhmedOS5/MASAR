import { get, post, put, del, listOf, metaOf, unwrap } from "@/lib/http";

const enc = encodeURIComponent;
const page = async (res) => ({ items: listOf(res), meta: metaOf(res) });

// ---- the human-resources unit: contracts and leave ----
export const getHrOverview = async () => unwrap(await get("/hr/overview"));

export async function listContracts(params) {
  return page(await get("/hr/contracts", params));
}
export const createContract = (body) => post("/hr/contracts", body);
export const updateContract = (id, body) => put(`/hr/contracts/${enc(id)}`, body);
export const deleteContract = (id) => del(`/hr/contracts/${enc(id)}`);

export const listLeaveTypes = async () => unwrap(await get("/leave/types"));
export const createLeaveType = (body) => post("/leave/types", body);
export const updateLeaveType = (id, body) => put(`/leave/types/${enc(id)}`, body);
export const deleteLeaveType = (id) => del(`/leave/types/${enc(id)}`);

/** { year, user_id, balances: [{ leave_type, allowance, used, pending, remaining }] } */
export const getLeaveBalance = async (params) => unwrap(await get("/leave/balance", params));
/** params.scope: "mine" (default) | "approvals" | "all" */
export async function listLeaveRequests(params) {
  return page(await get("/leave/requests", params));
}
export const requestLeave = (body) => post("/leave/requests", body);
export const approveLeave = (id, note) => post(`/leave/requests/${enc(id)}/approve`, { note });
export const rejectLeave = (id, note) => post(`/leave/requests/${enc(id)}/reject`, { note });
export const cancelLeave = (id) => post(`/leave/requests/${enc(id)}/cancel`);

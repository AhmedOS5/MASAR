import { get, post, del, listOf, metaOf, unwrap } from "@/lib/http";

const enc = encodeURIComponent;

// The beneficiaries unit: an organization-wide directory over the projects the caller works in.
// params: { search, project_id, status, gender, region, archived: "no" | "only" | "all", page, per_page }
export async function listDirectory(params) {
  const res = await get("/beneficiaries", params);
  return { items: listOf(res), meta: metaOf(res) };
}
export const archiveBeneficiary = async (id) => unwrap(await post(`/beneficiaries/${enc(id)}/archive`));
export const restoreBeneficiary = async (id) => unwrap(await post(`/beneficiaries/${enc(id)}/restore`));
export const deleteBeneficiary = (id) => del(`/beneficiaries/${enc(id)}`);

// @vitest-environment jsdom
// The beneficiaries unit page: search / filters / pagination go to the server; archive, restore and delete show only to
// people holding the permission; the unit being off shows the server's message.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { json, mockFetch } from "@/test/helpers";
import { renderWithProviders } from "@/test/render";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/dashboard/beneficiaries",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }) => <a href={href} {...p}>{children}</a> }));

import BeneficiariesPage from "@/app/dashboard/beneficiaries/page";

afterEach(() => vi.unstubAllGlobals());

const ADMIN = { user: { name: "ليلى", is_system_admin: true, permissions: [] }, organization: { name: "منظمة" }, onboarding_status: "approved" };
const sessionOf = (permissions) => ({ user: { name: "سارة", is_system_admin: false, permissions }, organization: { name: "منظمة" }, onboarding_status: "approved" });

const row = (over = {}) => ({
  id: 11, code: "BEN-0001", project: { id: 7, code: "PRJ-001", name: "مشروع المياه" }, full_name: "أمل خليل", national_id: "400111222",
  gender: "female", phone: "0599000111", region: "غزة", status: "active", archived_at: null, ...over,
});
const list = (data, meta = {}) => ({ data, meta: { total: data.length, current_page: 1, last_page: 1, counts: { active: data.length, archived: 0 }, regions: ["غزة", "رفح"], ...meta } });
const PROJECTS = { data: [{ id: 7, code: "PRJ-001", name: "مشروع المياه" }], meta: { total: 1 } };

describe("beneficiaries directory", () => {
  it("lists beneficiaries with their project; a viewer gets no archive or delete buttons", async () => {
    mockFetch({
      "GET /api/auth/session": sessionOf(["beneficiaries.view"]),
      "GET /api/beneficiaries": list([row()]),
      "GET /api/projects": PROJECTS,
    });
    renderWithProviders(<BeneficiariesPage />);
    expect(await screen.findByRole("button", { name: "فتح ملف أمل خليل" })).toBeInTheDocument();
    expect(screen.getByText("BEN-0001")).toBeInTheDocument();
    expect(screen.getAllByText("مشروع المياه").length).toBeGreaterThan(0);
    expect(screen.getByText("تم العثور على 1 مستفيد", { exact: false })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /أرشفة/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /حذف/ })).not.toBeInTheDocument();
    });
  });

  it("search, filters and the archive view become query parameters of the request", async () => {
    const m = mockFetch({
      "GET /api/auth/session": ADMIN,
      "GET /api/beneficiaries": list([row()]),
      "GET /api/projects": PROJECTS,
    });
    renderWithProviders(<BeneficiariesPage />);
    const user = userEvent.setup();
    await screen.findByRole("button", { name: "فتح ملف أمل خليل" });
    const last = () => new URL(m.calls.filter((c) => c.path === "/api/beneficiaries").at(-1).url, "http://x").searchParams;

    await user.type(screen.getByLabelText("بحث في المستفيدين"), "أمل");
    await waitFor(() => expect(last().get("search")).toBe("أمل"));
    await user.selectOptions(screen.getByLabelText("الجنس"), "female");
    await waitFor(() => expect(last().get("gender")).toBe("female"));
    await user.selectOptions(screen.getByLabelText("المنطقة"), "رفح");
    await waitFor(() => expect(last().get("region")).toBe("رفح"));
    await screen.findByRole("option", { name: "مشروع المياه" });
    await user.selectOptions(screen.getByLabelText("المشروع"), "7");
    await waitFor(() => expect(last().get("project_id")).toBe("7"));
    await user.click(screen.getByRole("button", { name: /المؤرشفون/ }));
    await waitFor(() => expect(last().get("archived")).toBe("only"));
    expect(last().get("page")).toBe("1");
  });

  it("pages through the server's pages", async () => {
    const m = mockFetch({
      "GET /api/auth/session": ADMIN,
      "GET /api/beneficiaries": list([row()], { total: 45, last_page: 3 }),
      "GET /api/projects": PROJECTS,
    });
    renderWithProviders(<BeneficiariesPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "2" }));
    await waitFor(() => expect(new URL(m.calls.filter((c) => c.path === "/api/beneficiaries").at(-1).url, "http://x").searchParams.get("page")).toBe("2"));
  });

  it("someone with beneficiaries.archive archives (after confirming) and restores; delete stays hidden", async () => {
    const live = row();
    const old = row({ id: 12, code: "BEN-0002", full_name: "سعيد", archived_at: "2026-05-01T00:00:00.000Z" });
    const m = mockFetch({
      "GET /api/auth/session": sessionOf(["beneficiaries.view", "beneficiaries.archive"]),
      "GET /api/beneficiaries": (req) => json(list(req.url.includes("archived=only") ? [old] : [live])),
      "GET /api/projects": PROJECTS,
      "POST /api/beneficiaries/11/archive": json({ data: { ...live, archived_at: "2026-05-02T00:00:00.000Z" } }),
      "POST /api/beneficiaries/12/restore": json({ data: { ...old, archived_at: null } }),
    });
    renderWithProviders(<BeneficiariesPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "أرشفة أمل خليل" }));
    const dialog = await screen.findByRole("dialog");
    expect(m.calls.some((c) => c.method === "POST")).toBe(false); // asks first
    await user.click(within(dialog).getByRole("button", { name: "أرشفة" }));
    await waitFor(() => expect(m.calls.some((c) => c.method === "POST" && c.path === "/api/beneficiaries/11/archive")).toBe(true));
    expect(screen.queryByRole("button", { name: /حذف/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /المؤرشفون/ }));
    expect(await screen.findByText("مؤرشف")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "استرجاع سعيد" }));
    await waitFor(() => expect(m.calls.some((c) => c.method === "POST" && c.path === "/api/beneficiaries/12/restore")).toBe(true));
  });

  it("someone with beneficiaries.delete deletes after a confirmation that warns it is permanent", async () => {
    const m = mockFetch({
      "GET /api/auth/session": sessionOf(["beneficiaries.view", "beneficiaries.delete"]),
      "GET /api/beneficiaries": list([row()]),
      "GET /api/projects": PROJECTS,
      "DELETE /api/beneficiaries/11": new Response(null, { status: 204 }),
    });
    renderWithProviders(<BeneficiariesPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "حذف أمل خليل" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/نهائياً ولا يمكن التراجع/)).toBeInTheDocument();
    expect(m.calls.some((c) => c.method === "DELETE")).toBe(false);
    await user.click(within(dialog).getByRole("button", { name: "حذف" }));
    await waitFor(() => expect(m.calls.some((c) => c.method === "DELETE" && c.path === "/api/beneficiaries/11")).toBe(true));
    expect(screen.queryByRole("button", { name: /أرشفة/ })).not.toBeInTheDocument();
  });

  it("shows the server's message when the unit is switched off", async () => {
    mockFetch({
      "GET /api/auth/session": ADMIN,
      "GET /api/beneficiaries": json({ message: "وحدة المستفيدين غير مفعّلة لمؤسستك." }, { status: 403 }),
      "GET /api/projects": PROJECTS,
    });
    renderWithProviders(<BeneficiariesPage />);
    expect(await screen.findByText("وحدة المستفيدين غير مفعّلة لمؤسستك.")).toBeInTheDocument();
  });
});

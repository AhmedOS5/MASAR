// @vitest-environment jsdom
// The field-operations unit: tabs, the distributions list (filters go to the server), and a distribution's page —
// recording receipts, closing it, and what a person without field_ops.manage does not get.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockFetch } from "@/test/helpers";
import { renderWithProviders } from "@/test/render";

let params = {};
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/dashboard/field-ops",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => params,
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }) => <a href={href} {...p}>{children}</a> }));

import FieldOpsPage from "@/app/dashboard/field-ops/page";
import DistributionPage from "@/app/dashboard/field-ops/distributions/[id]/page";

afterEach(() => vi.unstubAllGlobals());

const sessionOf = (permissions) => ({ user: { name: "سارة", is_system_admin: false, permissions }, organization: { name: "منظمة" }, onboarding_status: "approved" });
const VIEW = sessionOf(["field_ops.view"]);
const MANAGE = sessionOf(["field_ops.view", "field_ops.manage"]);
const PROJECT = { id: 7, code: "PRJ-001", name: "مشروع الإغاثة" };
const PROJECTS = { data: [PROJECT], meta: { total: 1 } };

const dist = (over = {}) => ({
  id: 5, code: "DST-0001", title: "توزيع الطرود", aid_type: "طرود غذائية", region: "غزة", location: null, project: PROJECT, scheduled_date: "2026-12-20",
  status: "in_progress", planned_count: 10, quantity_per_recipient: 1, notes: null, stock_item: { id: 3, name: "طرود", unit: "طرد" },
  counts: { total: 2, received: 1, absent: 0, pending: 1 }, distributed_quantity: 1, ...over,
});
const recipient = (over = {}) => ({
  id: 21, beneficiary: { id: 11, code: "BEN-0001", full_name: "أمل خليل", region: "غزة", household_size: 5 }, status: "pending", quantity: null, received_at: null, ...over,
});
const OVERVIEW = {
  data: {
    distributions: { planned: 1, in_progress: 2, completed: 4, cancelled: 0 },
    this_month: { households_reached: 37, quantity: 41 },
    stock_items: 3,
    low_stock: [{ id: 9, name: "مستلزمات نظافة", unit: "طقم", balance: 2, min_level: 5, project: PROJECT }],
    upcoming: [dist({ status: "planned" })],
  },
};

describe("field operations page", () => {
  it("shows the overview first, then the distributions tab; filters become query parameters", async () => {
    const m = mockFetch({
      "GET /api/auth/session": VIEW,
      "GET /api/field-ops/overview": OVERVIEW,
      "GET /api/distributions": { data: [dist()], meta: { total: 1, current_page: 1, last_page: 1 } },
      "GET /api/projects": PROJECTS,
    });
    renderWithProviders(<FieldOpsPage />);
    const user = userEvent.setup();
    expect(await screen.findByText("مستلزمات نظافة", { exact: false })).toBeInTheDocument();
    expect(screen.getByText("توزيعات قيد التنفيذ")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "التوزيعات" }));
    const link = await screen.findByRole("link", { name: "توزيع الطرود" });
    expect(link).toHaveAttribute("href", "/dashboard/field-ops/distributions/5");
    expect(screen.getByText("DST-0001")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /توزيع جديد/ })).not.toBeInTheDocument(); // view only

    const last = () => new URL(m.calls.filter((c) => c.path === "/api/distributions").at(-1).url, "http://x").searchParams;
    await user.selectOptions(screen.getByLabelText("حالة التوزيع"), "completed");
    await waitFor(() => expect(last().get("status")).toBe("completed"));
    await user.type(screen.getByLabelText("بحث في التوزيعات"), "طرود");
    await waitFor(() => expect(last().get("search")).toBe("طرود"));
    expect(last().get("page")).toBe("1");
  });

  it("a manager sees the new-distribution button and the stock tab lists items with their balance", async () => {
    mockFetch({
      "GET /api/auth/session": MANAGE,
      "GET /api/field-ops/overview": OVERVIEW,
      "GET /api/stock": { data: [{ id: 3, name: "طرود", unit: "طرد", balance: 40, min_level: 10, low: false, project: PROJECT }], meta: { total: 1, current_page: 1, last_page: 1 } },
      "GET /api/projects": PROJECTS,
    });
    renderWithProviders(<FieldOpsPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "المخزون" }));
    expect(await screen.findByText("طرود")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /صنف جديد/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "استلام وارد" })).toBeInTheDocument();
  });
});

describe("a distribution", () => {
  const setup = (session, { d = dist(), recipients = [recipient()] } = {}) => {
    params = { id: "5" };
    return mockFetch({
      "GET /api/auth/session": session,
      "GET /api/distributions/5": { data: d },
      "GET /api/distributions/5/recipients": { data: recipients, meta: { total: recipients.length, current_page: 1, last_page: 1 } },
      "PATCH /api/distributions/5/recipients/21": { data: recipient({ status: "received" }) },
      "POST /api/distributions/5/status": { data: dist({ status: "completed" }) },
    });
  };

  it("records a receipt for a pending recipient", async () => {
    const m = setup(MANAGE);
    renderWithProviders(<DistributionPage />);
    const user = userEvent.setup();
    expect(await screen.findByText("أمل خليل")).toBeInTheDocument();
    expect(screen.getByText("DST-0001", { exact: false })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "تسجيل استلام أمل خليل" }));
    await waitFor(() => expect(m.calls.find((c) => c.method === "PATCH")?.body).toEqual({ status: "received" }));
  });

  it("closing the distribution asks first, then posts the status", async () => {
    const m = setup(MANAGE);
    renderWithProviders(<DistributionPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "إنهاء التوزيع" }));
    const dialog = await screen.findByRole("dialog");
    expect(m.calls.some((c) => c.method === "POST")).toBe(false);
    await user.click(within(dialog).getByRole("button", { name: "إنهاء" }));
    await waitFor(() => expect(m.calls.find((c) => c.path === "/api/distributions/5/status")?.body).toEqual({ status: "completed" }));
  });

  it("someone who may only view gets the list without any action", async () => {
    setup(VIEW);
    renderWithProviders(<DistributionPage />);
    expect(await screen.findByText("أمل خليل")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /تسجيل استلام/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "إنهاء التوزيع" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /إضافة مستفيدين/ })).not.toBeInTheDocument();
  });

  it("a finished distribution is read-only even for a manager", async () => {
    setup(MANAGE, { d: dist({ status: "completed" }), recipients: [recipient({ status: "received", quantity: 1, received_at: "2026-12-20T10:00:00.000Z" })] });
    renderWithProviders(<DistributionPage />);
    expect(await screen.findByText("أمل خليل")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /تسجيل استلام/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "إنهاء التوزيع" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /إضافة مستفيدين/ })).not.toBeInTheDocument();
  });
});

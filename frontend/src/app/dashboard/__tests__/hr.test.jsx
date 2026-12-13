// @vitest-environment jsdom
// The HR unit: tabs follow permissions; leave balances and requests; the approver's decisions (a rejection needs a reason);
// contracts show their state.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockFetch } from "@/test/helpers";
import { renderWithProviders } from "@/test/render";

let search = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/dashboard/hr",
  useSearchParams: () => new URLSearchParams(search),
  useParams: () => ({}),
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }) => <a href={href} {...p}>{children}</a> }));

import HrPage from "@/app/dashboard/hr/page";

afterEach(() => {
  vi.unstubAllGlobals();
  search = "";
});

const sessionOf = (permissions) => ({ user: { name: "سارة", is_system_admin: false, permissions }, organization: { name: "منظمة" }, onboarding_status: "approved" });
const EMPLOYEE = sessionOf(["leave.view", "leave.create"]);
const MANAGER = sessionOf(["hr.view", "leave.view", "leave.create", "leave.approve"]);

const TYPES = { data: [{ id: 1, name: "إجازة سنوية", days_per_year: 14 }, { id: 2, name: "بدون راتب", days_per_year: null }] };
const BALANCE = {
  data: {
    year: 2026, user_id: 4,
    balances: [
      { leave_type: TYPES.data[0], allowance: 14, used: 4, pending: 2, remaining: 8 },
      { leave_type: TYPES.data[1], allowance: null, used: 0, pending: 0, remaining: null },
    ],
  },
};
const request = (over = {}) => ({
  id: 31, user: { id: 9, name: "جلال", department: "المالية" }, leave_type: { id: 1, name: "إجازة سنوية" }, start_date: "2026-12-20", end_date: "2026-12-22", days: 3,
  reason: "سفر", status: "pending", decided_by: null, decided_at: null, decision_note: null, can_decide: true, can_cancel: false, ...over,
});
const page = (data) => ({ data, meta: { total: data.length, current_page: 1, last_page: 1 } });

describe("HR page", () => {
  it("an employee sees only the leave tab, with the balance per type and their requests", async () => {
    mockFetch({
      "GET /api/auth/session": EMPLOYEE,
      "GET /api/leave/balance": BALANCE,
      "GET /api/leave/requests": page([request({ user: { id: 4, name: "سارة" }, status: "approved", can_decide: false, can_cancel: true, decided_by: { id: 2, name: "المدير" } })]),
    });
    renderWithProviders(<HrPage />);
    expect(await screen.findByText("إجازة سنوية", { selector: "span" })).toBeInTheDocument();
    expect(screen.getAllByRole("tab")).toHaveLength(1);
    expect(screen.getByRole("tab", { name: "إجازاتي" })).toBeInTheDocument();
    expect(screen.getByText("بلا سقف", { exact: false })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /إلغاء طلب إجازة سنوية/ })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "العقود" })).not.toBeInTheDocument();
  });

  it("requesting leave posts the chosen type and dates", async () => {
    const m = mockFetch({
      "GET /api/auth/session": EMPLOYEE,
      "GET /api/leave/balance": BALANCE,
      "GET /api/leave/types": TYPES,
      "GET /api/leave/requests": page([]),
      "POST /api/leave/requests": { data: request({ id: 40 }) },
    });
    renderWithProviders(<HrPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /طلب إجازة/ }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("option", { name: "إجازة سنوية" });
    await user.selectOptions(within(dialog).getByLabelText(/نوع الإجازة/), "1");
    fireEvent.change(within(dialog).getByLabelText(/من/), { target: { value: "2026-12-20" } });
    fireEvent.change(within(dialog).getByLabelText(/إلى/), { target: { value: "2026-12-22" } });
    await user.click(within(dialog).getByRole("button", { name: "إرسال الطلب" }));
    await waitFor(() => expect(m.calls.find((c) => c.method === "POST")?.body).toMatchObject({ leave_type_id: 1, start_date: "2026-12-20", end_date: "2026-12-22" }));
  });

  it("an end date before the start is refused before anything is sent", async () => {
    const m = mockFetch({
      "GET /api/auth/session": EMPLOYEE,
      "GET /api/leave/balance": BALANCE,
      "GET /api/leave/types": TYPES,
      "GET /api/leave/requests": page([]),
    });
    renderWithProviders(<HrPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /طلب إجازة/ }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("option", { name: "إجازة سنوية" });
    await user.selectOptions(within(dialog).getByLabelText(/نوع الإجازة/), "1");
    fireEvent.change(within(dialog).getByLabelText(/من/), { target: { value: "2026-12-22" } });
    fireEvent.change(within(dialog).getByLabelText(/إلى/), { target: { value: "2026-12-20" } });
    await user.click(within(dialog).getByRole("button", { name: "إرسال الطلب" }));
    expect(await within(dialog).findByText("تاريخ النهاية يجب ألا يسبق البداية")).toBeInTheDocument();
    expect(m.calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("an approver approves after confirming, and a rejection needs a reason", async () => {
    search = "tab=approvals";
    const m = mockFetch({
      "GET /api/auth/session": MANAGER,
      "GET /api/leave/requests": page([request()]),
      "POST /api/leave/requests/31/approve": { data: request({ status: "approved" }) },
      "POST /api/leave/requests/31/reject": { data: request({ status: "rejected" }) },
    });
    renderWithProviders(<HrPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "موافقة على إجازة جلال" }));
    let dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "موافقة" }));
    await waitFor(() => expect(m.calls.some((c) => c.path === "/api/leave/requests/31/approve")).toBe(true));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "رفض إجازة جلال" }));
    dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "رفض الطلب" }));
    expect(await within(dialog).findByText("اكتب سبب الرفض ليعرفه الموظف.")).toBeInTheDocument();
    expect(m.calls.some((c) => c.path.endsWith("/reject"))).toBe(false);
    await user.type(within(dialog).getByLabelText(/سبب الرفض/), "الفريق ناقص");
    await user.click(within(dialog).getByRole("button", { name: "رفض الطلب" }));
    await waitFor(() => expect(m.calls.find((c) => c.path.endsWith("/reject"))?.body).toEqual({ note: "الفريق ناقص" }));
  });

  it("contracts show their state, and without hr.manage there is no way to add one", async () => {
    search = "tab=contracts";
    mockFetch({
      "GET /api/auth/session": MANAGER,
      "GET /api/hr/contracts": page([
        { id: 1, user: { id: 9, name: "جلال", department: "المالية", job_title: null }, contract_type: "fixed_term", start_date: "2026-01-01", end_date: "2026-12-31", position: "محاسب", project: null, notes: null, state: "expiring" },
      ]),
    });
    renderWithProviders(<HrPage />);
    expect(await screen.findByText("جلال")).toBeInTheDocument();
    expect(screen.getByText("ينتهي قريباً", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "محدد المدة" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /عقد جديد/ })).not.toBeInTheDocument();
  });
});

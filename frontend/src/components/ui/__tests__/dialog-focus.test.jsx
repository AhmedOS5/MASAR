// @vitest-environment jsdom
// Keyboard focus belongs to an open dialog: it moves in, Tab wraps inside, and it goes back to the opener on close.
import React, { useState } from "react";
import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Modal from "../Modal";
import Tabs from "../Tabs";

function Demo() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>فتح</button>
      <Modal open={open} title="نافذة" onClose={() => setOpen(false)}>
        <label>
          الاسم
          <input />
        </label>
        <button type="button">حفظ</button>
      </Modal>
    </>
  );
}

describe("Modal focus", () => {
  it("focuses the first field, keeps Tab inside, and returns focus to the opener on close", async () => {
    const user = userEvent.setup();
    render(<Demo />);
    const opener = screen.getByRole("button", { name: "فتح" });
    await user.click(opener);
    const field = await screen.findByLabelText("الاسم");
    await waitFor(() => expect(field).toHaveFocus());

    await user.tab(); // -> حفظ
    expect(screen.getByRole("button", { name: "حفظ" })).toHaveFocus();
    await user.tab(); // wraps to the first control of the dialog (the close button), never the page behind
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement);
    await user.tab({ shift: true });
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement);

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(opener).toHaveFocus();
  });
});

describe("Tabs", () => {
  it("follows the ARIA tabs keyboard pattern in a right-to-left strip", async () => {
    const user = userEvent.setup();
    function Host() {
      const [active, setActive] = useState("a");
      return <Tabs label="أقسام" tabs={[{ key: "a", label: "أ" }, { key: "b", label: "ب" }, { key: "c", label: "ج" }]} active={active} onChange={setActive} />;
    }
    render(<Host />);
    const [a, b, c] = screen.getAllByRole("tab");
    expect(a).toHaveAttribute("aria-selected", "true");
    expect(b).toHaveAttribute("tabindex", "-1");
    a.focus();
    await user.keyboard("{ArrowLeft}"); // next tab runs to the left
    expect(b).toHaveAttribute("aria-selected", "true");
    expect(b).toHaveFocus();
    await user.keyboard("{End}");
    expect(c).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowLeft}"); // wraps around
    expect(a).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowRight}");
    expect(c).toHaveAttribute("aria-selected", "true");
  });
});

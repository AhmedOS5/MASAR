"use client";

import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import styles from "./ui.module.css";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export default function Modal({ open, title, onClose, children, maxWidth }) {
  const titleId = useId();
  const dialogRef = useRef(null);

  // Keyboard focus belongs to the dialog while it is open: it moves to the first field (or the dialog itself), Tab and
  // Shift+Tab wrap inside it, and it returns to whatever opened the dialog when it closes (WCAG 2.4.3, dialog pattern).
  // Depends on `open` only, so a parent re-render never pulls focus back to the first field while someone is typing.
  useEffect(() => {
    if (!open) return undefined;
    const opener = document.activeElement;
    const root = dialogRef.current;
    const first = [...(root?.querySelectorAll("input, select, textarea") ?? [])].find((el) => el.type !== "hidden" && !el.disabled && el.closest("[data-modal-body]"));
    (first || root)?.focus({ preventScroll: true });
    const trap = (e) => {
      if (e.key !== "Tab" || !root) return;
      const items = [...root.querySelectorAll(FOCUSABLE)];
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const edge = e.shiftKey ? items[0] : items[items.length - 1];
      if (document.activeElement === edge || !root.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? items[items.length - 1] : items[0]).focus();
      }
    };
    document.addEventListener("keydown", trap);
    return () => {
      document.removeEventListener("keydown", trap);
      if (opener instanceof HTMLElement && document.contains(opener)) opener.focus({ preventScroll: true });
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === "Escape" && onClose?.();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;
  // Rendered into <body>: page containers keep a `transform` after their fade-in animation, which would otherwise
  // become the containing block of this `position: fixed` overlay and push the dialog out of the viewport.
  return createPortal(
    <div className={styles.overlay} onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div
        className={styles.modal}
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={maxWidth ? { maxWidth } : undefined}
      >
        <div className={styles.modalHead}>
          <h3 id={titleId} className={styles.modalTitle}>{title}</h3>
          <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="إغلاق النافذة">
            ×
          </button>
        </div>
        {/* Header stays put, the body scrolls, and the dialog's action row sticks to the bottom (ui.module.css). */}
        <div className={styles.modalBody} data-modal-body="">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

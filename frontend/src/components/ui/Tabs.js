"use client";

import { useId } from "react";
import styles from "./kit.module.css";

/**
 * Tab strip with the keyboard behaviour of the ARIA tabs pattern (arrows, Home, End). `tabs` = [{ key, label }].
 * The caller renders the active panel in an element with role="tabpanel".
 */
export default function Tabs({ tabs, active, onChange, label }) {
  const base = useId();
  const move = (e, i) => {
    const last = tabs.length - 1;
    const to = { ArrowRight: i - 1, ArrowLeft: i + 1, Home: 0, End: last }[e.key]; // the strip runs right-to-left
    if (to === undefined) return;
    e.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length];
    onChange(next.key);
    document.getElementById(`${base}-tab-${next.key}`)?.focus();
  };
  return (
    <div className={styles.tabs} role="tablist" aria-label={label}>
      {tabs.map((t, i) => (
        <button
          key={t.key}
          id={`${base}-tab-${t.key}`}
          type="button"
          role="tab"
          aria-selected={active === t.key}
          tabIndex={active === t.key ? 0 : -1}
          className={`${styles.tab} ${active === t.key ? styles.tabActive : ""}`}
          onClick={() => onChange(t.key)}
          onKeyDown={(e) => move(e, i)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

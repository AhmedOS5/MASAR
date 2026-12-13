import kit from "./kit.module.css";
import { formatNumber } from "@/lib/format";

/** A labelled figure; `warn` outlines it when the number needs attention. */
export default function StatCard({ label, value, hint, warn = false }) {
  return (
    <div className={`${kit.card} ${warn ? kit.cardWarn : ""}`}>
      <span className={kit.cardLabel}>{label}</span>
      <span className={kit.cardValue}>{formatNumber(value)}</span>
      {hint && <span className={kit.cardHint}>{hint}</span>}
    </div>
  );
}

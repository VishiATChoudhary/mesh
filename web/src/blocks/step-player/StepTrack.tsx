import { motion } from "framer-motion";

/* ══ Step player ══════════════════════════════════════════
   From Bencho's free "Step player" block (MIT, see ../LICENSE-bencho),
   adapted for Mesh's domain verification, a process with real steps
   (add the domain, publish the TXT record, verified). Kept from Bencho:
   every step is a pill with two edges, and the current one is simply
   the pill whose slot is wide, so changing step eases two widths and
   everything else slides; the steps it crossed stand up one after
   another, a wake. Mesh drops the play button (the steps advance on
   what DNS says, not on a clock), names each step, and while a check
   is running the current pill fills. */

const still = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export function StepTrack({ steps, at, busy = false, label }: { steps: string[]; at: number; busy?: boolean; label: string }) {
  const done = at >= steps.length - 1;
  return (
    <ol className="stp" aria-label={label} data-done={done || undefined}>
      {steps.map((s, i) => {
        const state = i < at || done ? "done" : i === at ? "now" : "next";
        return (
          <li key={s} className="stp-step" data-state={state} aria-current={i === at ? "step" : undefined}>
            <motion.span className="stp-pill" layout={!still()} initial={false}
              animate={{ width: i === at && !done ? 56 : 14, y: 0 }}
              transition={{ type: "spring", stiffness: 300, damping: 26, delay: still() ? 0 : Math.abs(i - at) * 0.05 }}>
              {i === at && !done && <motion.span className="stp-fill" initial={false}
                animate={busy && !still() ? { width: ["0%", "100%"] } : { width: "38%" }}
                transition={busy ? { duration: 1.4, repeat: Infinity, ease: "easeInOut" } : { duration: 0.3 }} />}
            </motion.span>
            <span className="stp-name">{s}</span>
          </li>
        );
      })}
    </ol>
  );
}

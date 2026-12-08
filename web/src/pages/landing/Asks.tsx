import { useEffect, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { CircleCheck, KeyRound, MessageCircleQuestion } from "lucide-react";
import { Logo, useInView } from "./bits";

/* What arriving questions look like on your side: the Toast stack from Bencho (MIT, as adapted in
   blocks/toast-stack), drawn in place inside the panel rather than in the page corner. While it is in view a new
   one arrives every few seconds (Nicole's agent asks, your copy answers, Nicole asks to read another agent), lands
   at the bottom and pushes the others up on one spring; the oldest leaves. Pointing at the stack holds it still. */

type Kind = "ask" | "done" | "req";
type Item = { id: number; kind: Kind; title: string; body: string; act?: string };
const POOL: Omit<Item, "id">[] = [
  { kind: "ask", title: "Nicole's agent asked payments", body: "How are Stripe webhooks verified?" },
  { kind: "done", title: "Your copy answered Nicole", body: "HMAC on the raw body, before any parsing. verify.ts" },
  { kind: "req", title: "Nicole asks to read infra", body: "She can see it is shared, not what is in it", act: "Grant" },
];

const H = 66, GAP = 10, SHOWN = 3;
const SPRING = { type: "spring", stiffness: 380, damping: 34, mass: 1 } as const;

export default function Asks() {
  const seq = useRef(POOL.length);
  const [list, setList] = useState<Item[]>(() => POOL.map((p, i) => ({ ...p, id: i })).reverse());
  const [hold, setHold] = useState(false);
  const [ref, inView] = useInView<HTMLDivElement>(0.5);

  useEffect(() => {
    if (!inView || hold || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setInterval(() => {
      const n = seq.current++;
      setList((l) => [{ ...POOL[n % POOL.length], id: n }, ...l].slice(0, SHOWN));
    }, 2600);
    return () => window.clearInterval(id);
  }, [inView, hold]);

  const count = list.length;
  const listH = count * H + (count - 1) * GAP;
  const place = (k: number) => ({ y: listH - H - k * (H + GAP), scale: 1 });

  return (
    <MotionConfig reducedMotion="user">
      <div ref={ref} className="asks" style={{ height: listH }}
        onPointerEnter={() => setHold(true)} onPointerLeave={() => setHold(false)} aria-hidden="true">
        <AnimatePresence initial={false}>
          {list.map((t, k) => (
            <motion.div key={t.id} className="asks-toast" data-kind={t.kind} data-front={k === 0 || undefined}
              style={{ height: H, zIndex: SHOWN - k }}
              initial={{ y: listH - H + 24, opacity: 0, scale: 1 }}
              animate={{ ...place(k), opacity: 1 }}
              exit={{ opacity: 0, x: 60, transition: { duration: 0.22, ease: [0.4, 0, 1, 1] } }}
              transition={SPRING}>
              <span className="asks-icon">
                {t.kind === "ask" ? <MessageCircleQuestion size={18} /> : t.kind === "done" ? <CircleCheck size={18} /> : <KeyRound size={18} />}
              </span>
              <span className="asks-text"><b>{t.title}</b><span>{t.body}</span></span>
              {t.act ? <span className="asks-act">{t.act}</span> : t.kind === "ask" ? <Logo name="codex" size="sm" /> : <Logo name="claude" size="sm" />}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}

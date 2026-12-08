import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ShieldAlert, SquareTerminal, TimerOff } from "lucide-react";
import { boot } from "../lib/boot";
import { ApiError, post, type Me } from "../lib/api";
import { play } from "../lib/sound";
import { Shell } from "../ui/Shell";
import { Card } from "../ui/Card";
import { Button, LinkButton } from "../ui/Button";
import { Orb } from "../ui/Orb";
import { Otp, type OtpHandle } from "../blocks/one-time-code/Otp";
import { SlideConfirm } from "../blocks/slide-confirm/SlideConfirm";
import { toast } from "../blocks/toast-stack/ToastStack";
import "../blocks/one-time-code/Otp.css";
import "../blocks/slide-confirm/SlideConfirm.css";
import "./device.css";

/* Connect a terminal: `mesh login` prints a code and opens this page. You type the code (a link may carry it), the
   hub says which machine is asking and how long ago, and you slide to let it in. A code in the link only fills
   the boxes: connecting always takes the slide, under the name of the machine and a warning. */

type Step = "enter" | "confirm" | "done" | "expired";
type Waiting = { label: string | null; age_s: number; at: number };

const LIFETIME_S = 600; // device codes last ten minutes (accounts.mjs DEVICE_MS)
const shape = (c: string) => (c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c);
const named = (label: string | null | undefined) => (label && label !== "a terminal" ? label : null);

function ago(s: number) {
  if (s < 5) return "just now";
  if (s < 60) return `${s} seconds ago`;
  const m = Math.floor(s / 60);
  return m === 1 ? "a minute ago" : `${m} minutes ago`;
}

/* the terminal and you, and the thread between: dashed and flowing while it waits, solid once it is through */
function Link({ label, me, state }: { label: string | null; me: Me["user"] | null; state: "waiting" | "done" }) {
  return (
    <div className="link" data-state={state}>
      <div className="link-node">
        <span className="term"><SquareTerminal size={22} strokeWidth={1.8} aria-hidden="true" /></span>
        <span className="link-name" title={label || undefined}>{label || "Terminal"}</span>
      </div>
      <div className="link-thread" aria-hidden="true">
        <i className="link-wait" />
        <motion.i className="link-solid" initial={false} animate={{ scaleX: state === "done" ? 1 : 0 }}
          transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }} />
        <AnimatePresence>
          {state === "done" && (
            <motion.span className="link-check" initial={{ scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
              transition={{ type: "spring", stiffness: 420, damping: 18, delay: 0.45 }}>
              <Check size={14} strokeWidth={3} />
            </motion.span>
          )}
        </AnimatePresence>
      </div>
      <div className="link-node">
        <Orb seed={me?.handle || "you"} src={me?.avatar} size={48} ring />
        <span className="link-name">{me ? `@${me.handle}` : "You"}</span>
      </div>
    </div>
  );
}

const swap = {
  initial: { opacity: 0, y: 10, filter: "blur(4px)" },
  animate: { opacity: 1, y: 0, filter: "blur(0px)" },
  exit: { opacity: 0, y: -8, filter: "blur(4px)" },
  transition: { duration: 0.32, ease: [0.22, 1, 0.36, 1] as const },
};

function Device() {
  const given = new URLSearchParams(location.search).get("code") || "";
  const [me, setMe] = useState<Me["user"] | null>(null);
  const [step, setStep] = useState<Step>("enter");
  const [code, setCode] = useState("");
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [note, setNote] = useState<{ kind: "hint" | "busy" | "error"; text: string }>({ kind: "hint", text: "Eight letters, like BCDF-GHJK." });
  const [now, setNow] = useState(Date.now());
  const [approved, setApproved] = useState<string | null>(null);
  const otp = useRef<OtpHandle>(null);
  /* the code in the link is offered once; starting over always starts empty */
  const fromLink = useRef(given);
  const ask = useRef<HTMLHeadingElement>(null);
  /* pending step changes; starting over cancels them, so a late one cannot pull the page forward */
  const timers = useRef<number[]>([]);
  const later = (fn: () => void, ms: number) => { timers.current.push(window.setTimeout(fn, ms)); };
  const cancel = () => { timers.current.forEach(window.clearTimeout); timers.current = []; };
  useEffect(() => cancel, []);
  /* one approval per code: a repeat after success (it answers 404, the code is used) is not an expiry */
  const approval = useRef<Promise<boolean> | null>(null);
  const approvedOk = useRef(false);

  useEffect(() => { post<Me>("me").then((o) => setMe(o.user)).catch(() => {}); }, []);

  /* the age ticks while you decide, and a code that runs out takes you to the expired state */
  useEffect(() => {
    if (step !== "confirm") return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [step]);
  const age = waiting ? waiting.age_s + Math.max(0, Math.floor((now - waiting.at) / 1000)) : 0;
  useEffect(() => { if (step === "confirm" && age >= LIFETIME_S) setStep("expired"); }, [age, step]);

  const check = async (c: string) => {
    const full = shape(c);
    fromLink.current = "";
    setNote({ kind: "busy", text: "Looking for your terminal" });
    try {
      const o = await post<{ label: string | null; age_s: number }>("device/check", { user_code: full });
      setCode(full);
      setWaiting({ label: o.label, age_s: o.age_s, at: Date.now() });
      setNow(Date.now());
      setNote({ kind: "busy", text: "Terminal found. Confirm below." });
      play("glint");
      later(() => setStep("confirm"), 520);
      return true;
    } catch (e) {
      const err = e as ApiError;
      setNote({
        kind: "error",
        text: err.status === 404 ? "No terminal is waiting with that code. Check it, or run mesh login again for a new one." : err.message,
      });
      if (err.status === 0) toast({ kind: "error", title: "Mesh could not be reached", body: "Check your connection, then enter the code again." });
      return false;
    }
  };

  const approve = () => {
    if (approvedOk.current) return Promise.resolve(true);
    approval.current ||= (async () => {
      try {
        const o = await post<{ ok: boolean; label: string | null }>("device/approve", { user_code: code });
        approvedOk.current = true;
        setApproved(named(o.label) ?? named(waiting?.label) ?? null);
        play("landed");
        later(() => setStep("done"), 900);
        return true;
      } catch (e) {
        const err = e as ApiError;
        if (approvedOk.current) return true;
        if (err.status === 404) { setStep("expired"); return false; }
        toast({ kind: "error", title: "Your terminal is not connected yet", body: err.message, ttl: 9000 });
        return false;
      } finally { approval.current = null; }
    })();
    return approval.current;
  };

  /* the machine card arrives: put focus on its question, so keyboard and screen reader users land where the choice is */
  useEffect(() => { if (step === "confirm") later(() => ask.current?.focus(), 80); }, [step]);

  const again = () => {
    cancel();
    approvedOk.current = false;
    setStep("enter");
    setWaiting(null);
    setCode("");
    setNote({ kind: "hint", text: "Eight letters, like BCDF-GHJK." });
    later(() => otp.current?.reset(), 60);
  };

  const label = named(waiting?.label);
  const right = me && (
    <span className="whoami">
      <Orb seed={me.handle} src={me.avatar} size={26} />
      <span><span className="whoami-pre">Signed in as </span>@{me.handle}</span>
    </span>
  );

  return (
    <Shell right={right} brandHref="/app">
      <Card className="dv">
        <AnimatePresence mode="wait" initial={false}>
          {(step === "enter" || step === "confirm") && (
            <motion.div key="flow" {...swap}>
              <AnimatePresence initial={false}>
                {step === "enter" && (
                  <motion.div key="head" className="dv-head" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}>
                    <h1 className="t-display">Connect your terminal</h1>
                    <p className="t-lede">Type the code <code>mesh login</code> shows in your terminal.</p>
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="dv-code" data-step={step}>
                <Otp ref={otp} length={8} group={4} charset="letters" initial={fromLink.current} onComplete={check}
                  onType={(c) => { if (c && note.kind === "error") setNote({ kind: "hint", text: "Eight letters, like BCDF-GHJK." }); }}
                  okLabel={code || "Code found"} label="The eight-letter code from your terminal" autoFocus />
                <p className={step === "enter" ? "dv-note" : "dv-note sr-only"} data-kind={note.kind} role={note.kind === "error" ? "alert" : "status"}>
                  {note.text}
                </p>
              </div>

              <AnimatePresence initial={false}>
                {step === "confirm" && waiting && (
                  <motion.div key="confirm" className="dv-confirm" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }}
                    transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}>
                    <Link label={label} me={me} state="waiting" />
                    <h1 className="t-title dv-ask" ref={ask} tabIndex={-1}>
                      {label ? <>Connect the terminal on <span className="dv-label">{label}</span>?</> : "Connect this terminal?"}
                    </h1>
                    <p className="t-fine dv-age">It asked to sign in {ago(age)}.</p>
                    <div className="dv-warn" role="note">
                      <ShieldAlert size={18} strokeWidth={2} aria-hidden="true" />
                      <p>Only continue if you just ran <code>mesh login</code> on {label ? "that machine" : "your own machine"}. If you did not, someone may be trying to get into your account: leave this page.</p>
                    </div>
                    <SlideConfirm label="Slide to connect" busyLabel="Connecting" doneLabel="Connected" onConfirm={approve} />
                    <div className="dv-alt">
                      <Button variant="ghost" onClick={again}>Use a different code</Button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          )}

          {step === "done" && (
            <motion.div key="done" className="dv-end" {...swap}>
              <Link label={approved} me={me} state="done" />
              <h1 className="t-display">Your terminal is connected</h1>
              <p className="t-lede">
                {approved ? <>The terminal on <b>{approved}</b> is</> : "Your terminal is"} signed in{me ? <> as <b>@{me.handle}</b></> : null}.
                Go back to it: it carries on by itself.
              </p>
              <LinkButton href="/app" size="lg" wide>Open your dashboard</LinkButton>
              <p className="t-fine">Changed your mind? Revoke it any time under <a href="/app#devices">Devices</a>.</p>
            </motion.div>
          )}

          {step === "expired" && (
            <motion.div key="expired" className="dv-end" {...swap}>
              <span className="dv-icon" data-kind="error"><TimerOff size={26} strokeWidth={1.8} aria-hidden="true" /></span>
              <h1 className="t-display">That code has expired</h1>
              <p className="t-lede">
                Codes from <code>mesh login</code> last ten minutes and work once. Run it again in your terminal for a fresh code, then enter it here.
              </p>
              <Button size="lg" wide onClick={again}>Enter a new code</Button>
            </motion.div>
          )}
        </AnimatePresence>
      </Card>
    </Shell>
  );
}

boot(<Device />);

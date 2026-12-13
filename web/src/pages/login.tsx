import { useRef, useState, type FormEvent, type JSX } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Mail } from "lucide-react";
import { boot } from "../lib/boot";
import { Shell } from "../ui/Shell";
import { Card } from "../ui/Card";
import { Button, LinkButton } from "../ui/Button";
import { MeshField } from "../ui/MeshField";
import { MeshMark } from "../ui/MeshMark";
import { Otp, type OtpHandle } from "../blocks/one-time-code/Otp";
import "../blocks/one-time-code/Otp.css";
import "./login.css";

/* Sign in. The hub writes the ways it can sign people in into a JSON script tag (no inline script, so the page
   runs under script-src 'self'); only those are offered. GitHub and Google go through the provider and back with
   `next`; email asks for an address, the hub mails a six-digit code, and the code is entered here. */

type Provider = "github" | "google";
type Way = Provider | "email";
const NAMES: Record<Provider, string> = { github: "GitHub", google: "Google" };
const WAYS: Way[] = ["github", "google", "email"];

function readWays(): Way[] {
  const raw = document.getElementById("mesh-providers")?.textContent?.trim() || "";
  // under `npm run dev` nothing fills the placeholder: offer all so the page can be worked on
  if (raw === "__PROVIDERS__" && import.meta.env.DEV) return WAYS;
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((p): p is Way => WAYS.includes(p)) : [];
  } catch { return []; }
}

/* the two email routes live under /auth, not /v1: the hub's own message comes back in `error` */
async function auth(route: string, body: Record<string, string>): Promise<{ ok: true; next?: string } | { ok: false; error: string }> {
  try {
    const r = await fetch(`/auth/${route}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const o = await r.json().catch(() => ({}));
    return r.ok ? { ok: true, next: o.next } : { ok: false, error: String(o.error || "Something went wrong. Try again.") };
  } catch {
    return { ok: false, error: "Mesh could not be reached. Check your connection and try again." };
  }
}

const sentence = (s: string) => { const t = s.charAt(0).toUpperCase() + s.slice(1); return /[.?!]$/.test(t) ? t : `${t}.`; };

function GitHubIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M12 1.5a10.5 10.5 0 0 0-3.3 20.47c.52.1.72-.23.72-.5v-1.85c-2.93.64-3.55-1.24-3.55-1.24-.48-1.22-1.17-1.54-1.17-1.54-.96-.66.07-.64.07-.64 1.06.07 1.62 1.09 1.62 1.09.94 1.6 2.46 1.14 3.06.87.1-.68.37-1.14.66-1.4-2.34-.27-4.8-1.17-4.8-5.2 0-1.15.41-2.09 1.08-2.83-.1-.27-.47-1.34.1-2.79 0 0 .89-.28 2.9 1.08a10 10 0 0 1 5.28 0c2-1.36 2.89-1.08 2.89-1.08.58 1.45.21 2.52.1 2.79.68.74 1.08 1.68 1.08 2.83 0 4.04-2.46 4.93-4.8 5.19.38.33.71.97.71 1.96v2.9c0 .28.19.61.73.5A10.5 10.5 0 0 0 12 1.5z" />
    </svg>
  );
}

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M22.5 12.25c0-.8-.07-1.56-.2-2.3H12v4.35h5.9a5.05 5.05 0 0 1-2.2 3.3v2.75h3.55c2.08-1.92 3.25-4.74 3.25-8.1z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.55-2.75c-.98.66-2.24 1.06-3.73 1.06-2.87 0-5.3-1.94-6.16-4.54H2.17v2.84A11 11 0 0 0 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.17a11 11 0 0 0 0 9.88l3.67-2.84z" />
      <path fill="#EA4335" d="M12 5.36c1.62 0 3.07.56 4.21 1.65l3.15-3.15A10.97 10.97 0 0 0 12 1 11 11 0 0 0 2.17 7.06l3.67 2.84C6.7 7.3 9.13 5.36 12 5.36z" />
    </svg>
  );
}

const ICONS: Record<Provider, () => JSX.Element> = { github: GitHubIcon, google: GoogleIcon };

/* what you came here to do decides what the page says */
function copyFor(next: string) {
  if (next.startsWith("/invite/") || /[?&]invite=/.test(next)) {
    return { title: "Sign in to accept your invitation", lede: "You were invited to an organization on Mesh. Sign in, or create your account, and you join it in the next step." };
  }
  if (next.startsWith("/device")) {
    return { title: "Sign in to connect your terminal", lede: "Your terminal is waiting for you. Sign in here, then confirm the code it shows." };
  }
  return { title: "Sign in to Mesh", lede: "Use the account your team knows you by. New here? Signing in creates your account." };
}

const rise = (i: number) => ({
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.5, delay: 0.08 + i * 0.06, ease: [0.22, 1, 0.36, 1] as const },
});

type Note = { kind: "hint" | "busy" | "error"; text: string };
const HINT: Note = { kind: "hint", text: "Six digits. The code works for 10 minutes." };

function Login() {
  const ways = readWays();
  const providers = ways.filter((w): w is Provider => w !== "email");
  const byEmail = ways.includes("email");
  const next = new URLSearchParams(location.search).get("next") || "/app";
  const { title, lede } = copyFor(next);

  const [email, setEmail] = useState("");
  /* the address a code went to: set, the card asks for the code */
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState<Note>(HINT);
  const otp = useRef<OtpHandle>(null);

  const send = async (to: string) => {
    setBusy(true); setError("");
    const o = await auth("email", { email: to });
    setBusy(false);
    if (!o.ok) { setError(sentence(o.error)); return false; }
    setSentTo(to); setNote(HINT);
    return true;
  };
  const submit = (e: FormEvent) => { e.preventDefault(); if (!busy && email.trim()) void send(email.trim()); };
  const verify = async (code: string) => {
    setNote({ kind: "busy", text: "Checking the code" });
    const o = await auth("email/verify", { email: sentTo || "", code, next });
    if (!o.ok) { setNote({ kind: "error", text: sentence(o.error) }); return false; }
    setNote({ kind: "busy", text: "Signed in" });
    window.setTimeout(() => { location.href = o.next || "/app"; }, 700);
    return true;
  };
  const resend = async () => {
    if (!sentTo || busy) return;
    otp.current?.reset();
    setNote({ kind: "busy", text: "Sending a new code" });
    const o = await auth("email", { email: sentTo });
    setNote(o.ok ? { kind: "hint", text: "A new code is on its way. The earlier one no longer works." } : { kind: "error", text: sentence(o.error) });
  };

  return (
    <Shell backdrop={<MeshField />}>
      <motion.div className="login" initial={{ opacity: 0, y: 14, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}>
        <Card className="login-card">
          <motion.div className="login-mark" {...rise(0)}><MeshMark size={28} /></motion.div>
          <AnimatePresence mode="wait" initial={false}>
            {sentTo ? (
              <motion.div key="code" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}>
                <h1 className="t-display">Check your email</h1>
                <p className="t-lede login-lede">We sent a sign-in code to <b className="login-to">{sentTo}</b>. Enter it here.</p>
                <div className="login-code">
                  <Otp ref={otp} length={6} group={3} charset="digits" onComplete={verify}
                    onType={(c) => { if (c && note.kind === "error") setNote(HINT); }}
                    okLabel="Signed in" label="The six-digit code from the email" autoFocus />
                  <p className="login-note" data-kind={note.kind} role={note.kind === "error" ? "alert" : "status"}>{note.text}</p>
                </div>
                <div className="login-alt">
                  <Button variant="ghost" onClick={resend}>Send a new code</Button>
                  <Button variant="ghost" onClick={() => { setSentTo(null); setError(""); }}>Use another email</Button>
                </div>
              </motion.div>
            ) : (
              <motion.div key="ways" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}>
                <motion.h1 className="t-display" {...rise(1)}>{title}</motion.h1>
                <motion.p className="t-lede login-lede" {...rise(2)}>{lede}</motion.p>

                {providers.length > 0 && (
                  <motion.div className="login-providers" {...rise(3)}>
                    {providers.map((p, i) => {
                      const Icon = ICONS[p];
                      return (
                        <LinkButton key={p} variant={i === 0 ? "primary" : "secondary"} size="lg" wide icon={<Icon />}
                          href={`/auth/${p}?next=${encodeURIComponent(next)}`}>
                          Continue with {NAMES[p]}
                        </LinkButton>
                      );
                    })}
                  </motion.div>
                )}

                {byEmail && (
                  <motion.form className="login-email" data-alone={providers.length === 0 || undefined} onSubmit={submit} noValidate {...rise(4)}>
                    {providers.length > 0 && <p className="login-or" aria-hidden="true"><span>or</span></p>}
                    <label className="sr-only" htmlFor="login-email">Email address</label>
                    <input id="login-email" className="login-input" type="email" name="email" autoComplete="email" inputMode="email" spellCheck={false}
                      autoCapitalize="none" placeholder="you@company.com" value={email} aria-invalid={error ? true : undefined}
                      aria-describedby={error ? "login-error" : undefined}
                      onChange={(e) => { setEmail(e.target.value); if (error) setError(""); }} />
                    <Button type="submit" variant={providers.length ? "secondary" : "primary"} size="lg" wide icon={<Mail size={18} strokeWidth={2} aria-hidden="true" />}
                      disabled={busy || !email.trim()}>
                      {busy ? "Sending the code" : "Continue with email"}
                    </Button>
                    {error && <p className="login-note" id="login-error" data-kind="error" role="alert">{error}</p>}
                  </motion.form>
                )}

                {ways.length === 0 && (
                  <motion.p className="login-none" role="status" {...rise(3)}>
                    This hub has no sign-in set up yet. Its owner adds GitHub, Google or email keys to turn accounts on.
                  </motion.p>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </Card>
        <motion.p className="t-fine login-foot" {...rise(5)}>
          Mesh lets your team's coding agents ask yours, so they don't have to ask you. <a href="/">What is Mesh?</a>
        </motion.p>
      </motion.div>
    </Shell>
  );
}

boot(<Login />);

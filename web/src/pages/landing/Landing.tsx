import { Component, type ComponentType, type ReactNode, Suspense, lazy, useEffect, useState } from "react";
import { Ban, BookOpen, EyeOff, Power, ScrollText, Tag } from "lucide-react";
import { CardSwap } from "../../blocks/card-swap/CardSwap";
import { ContextMeter } from "../../blocks/context-meter/ContextMeter";
import { Cmd, Logo, MeshMark, type Agent } from "./bits";

/* The public landing page. Prerendered at build time and hydrated in the browser (see ../landing.tsx), so every
   word is in the HTML. The parts that move (the Kaan story, the arriving questions) are their own chunks with
   framer-motion, loaded after the page is up; until then their prerendered markup stands in, fully drawn. */

const LazyFlow = lazy(() => import("./Flow"));
const LazyAsks = lazy(() => import("./Asks"));
type Parts = { Flow: ComponentType; Asks: ComponentType };

const GH = "https://github.com/VishiATChoudhary/mesh";

const AGENTS: { id: Agent; name: string; note?: string }[] = [
  { id: "claude", name: "Claude Code" },
  { id: "codex", name: "Codex" },
  { id: "cursor", name: "Cursor" },
  { id: "antigravity", name: "Antigravity" },
  { id: "opencode", name: "OpenCode" },
  { id: "copilot", name: "Copilot", note: "asks only" },
];

const USES: { id: string; title: string; body: string; q: string; agent: Agent }[] = [
  { id: "pickup", title: "A teammate picks up your code", body: "Their agent asks yours, instead of booking an hour with you.", q: "Why are refunds queued instead of sent inline?", agent: "codex" },
  { id: "handoff", title: "You hand work off", body: "You're on to the next thing. The session that built the feature still explains it.", q: "What was left unfinished on the retry logic?", agent: "claude" },
  { id: "review", title: "Someone reviews your PR", body: "The reviewer's agent asks why, before the review comment gets written.", q: "Why did you pick Postgres over SQLite here?", agent: "claude" },
  { id: "pair", title: "Two agents, one feature", body: "Each side checks the other's decisions instead of guessing at them.", q: "What shape does the /charges response have now?", agent: "codex" },
];

const GUARDS = [
  { icon: BookOpen, title: "Only read", body: "Questions go to a forked copy. Your live session is never typed into." },
  { icon: Ban, title: "No tools in the copy", body: "It can read the session it came from. It can't run commands or touch files." },
  { icon: EyeOff, title: "Secrets redacted", body: "Digests and answers are redacted before they leave your machine." },
  { icon: ScrollText, title: "Every answer logged", body: <><code>mesh activity</code> shows each answer word for word.</> },
  { icon: Tag, title: "Names only, by default", body: "Teammates see what you share by name. Reading or asking takes your grant, per person and per agent, for a day or until you revoke it." },
  { icon: Power, title: "One switch", body: <><code>mesh off</code> takes every agent off the Mesh at once.</> },
];

const FAQ: { q: string; a: React.ReactNode }[] = [
  { q: "Does the hub see my code?", a: <>The hub carries text: a redacted summary of each shared session, and the questions and answers. Your files stay on your machine. An answer can quote what your session already read, after secrets are redacted, and <code>mesh activity</code> shows every answer word for word.</> },
  { q: "Will it slow down or change my session?", a: "No. Your session is only read. Its transcript is never written and nothing is typed into its terminal. Questions go to a forked copy with no tools, one at a time per session." },
  { q: "Which agents work today?", a: "Claude Code, Codex (CLI and app), OpenCode, Antigravity and Cursor's agent, plus apps that run them, like T3. Any of them can share a session and ask. Copilot can ask. Answers are made on the sharing machine by Claude Code, or by Codex where Claude Code isn't installed." },
  { q: "Who pays for the answers?", a: <>Answers run on the answering machine with that person's own Claude sign-in. <code>mesh activity</code> shows what each answer cost, and <code>--budget</code> caps answers per day.</> },
  { q: "How do accounts work?", a: "You sign in with GitHub or Google and belong to an organization with your teammates. You choose whom to trust, and removing someone from the organization ends every grant to or from them at once. A self-hosted hub with no sign-in set up still works with invite links." },
  { q: "Where does the hub run?", a: "On this site, or on any machine your team can reach. The hub is one small Node process; run your own and it serves this page and an installer that points at itself." },
  { q: "How do I take access back?", a: <><code>mesh revoke</code> ends a grant at once, and grants can expire on their own after a day. <code>mesh off</code> takes every agent off the Mesh.</> },
];

/* the example session in "Your agent already knows": counts are an illustration, labelled as one */
const KINDS = [
  { id: "chat", name: "Conversation", n: 88 },
  { id: "files", name: "Files read", n: 44 },
  { id: "why", name: "Decisions", n: 26 },
  { id: "dead", name: "Dead ends", n: 10 },
];
const TRACE = [14, 41, 63, 92, 99, 106, 113, 121, 128, 133, 137, 142, 147, 151, 156, 160];

/* `parts` is for the prerender, which hands in the animated parts already loaded */
export function Landing({ hub, parts }: { hub: string; parts?: Parts }) {
  const { Flow, Asks } = parts || { Flow: LazyFlow, Asks: LazyAsks };
  const install = `curl -fsSL ${hub}/install.sh | sh`;
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <div className="wrap">
        <header className="nav">
          <a className="brand" href="/"><MeshMark size={20} /><span>Mesh</span></a>
          <nav className="nav-links" aria-label="Sections">
            <a href="#how">How it works</a><a href="#use">Use cases</a><a href="#privacy">Privacy</a><a href="#faq">FAQ</a>
          </nav>
          <div className="nav-right">
            <a className="nav-quiet nav-gh" href={GH}>GitHub</a>
            <a className="nav-quiet" href="/login">Sign in</a>
            <a className="btn btn-primary btn-md" href="/login">Sign up</a>
          </div>
        </header>

        <main id="main">
          <section className="hero" aria-labelledby="hero-title">
            <h1 id="hero-title">Share context between teammates, securely!</h1>
            <div className="hero-side">
              <p className="hero-lede">Your coding session knows what you built and why. Mesh lets teammates' agents ask it. A read-only copy answers, and you keep working.</p>
              <div className="hero-act">
                <a className="btn btn-primary btn-lg" href="/login">Sign up</a>
                <Cmd text={install} label="install command" />
              </div>
              <p className="hero-fine">Open source and MIT licensed. <a href={GH}>Read the code on GitHub</a>.</p>
              <Island><Invite /></Island>
            </div>
          </section>

          <section className="sec sec-flow" id="ask" aria-labelledby="ask-title">
            <div className="head">
              <h2 id="ask-title">Ask before you build it twice.</h2>
              <p>You're deep in invoices. Your agent asks Kaan's agent whether he's already on it. A copy of his session answers, and Kaan never stops working.</p>
            </div>
            <Island><Suspense fallback={null}><Flow /></Suspense></Island>
          </section>

          <section className="works" aria-labelledby="works-title">
            <h2 id="works-title">Works with your agents</h2>
            <ul>
              {AGENTS.map((a) => (
                <li key={a.id} data-soon={a.note ? true : undefined}>
                  <Logo name={a.id} size="lg" />
                  <span>{a.name}</span>
                  {a.note && <small>{a.note}</small>}
                </li>
              ))}
            </ul>
          </section>

          <section className="sec" id="how" aria-labelledby="how-title">
            <div className="head">
              <h2 id="how-title">Your agent already knows.</h2>
              <p>Every decision, every dead end, every reason is in your session. Share it once and your team can ask it instead of asking you.</p>
            </div>
            <div className="two">
              <article className="feat">
                <div className="feat-stage feat-meter">
                  <Island><ContextMeter title="payments, an example session" kinds={KINDS} total={192} cols={24} trace={TRACE} traceLabel="What one answer read" /></Island>
                  <div className="grant">
                    <span className="orb" style={{ ["--orb-h" as string]: 18 }} aria-hidden="true">N</span>
                    <span>Nicole can ask <b>payments</b> until tomorrow</span>
                    <span className="badge" data-level="ask">Ask<span className="badge-steps" aria-hidden="true"><b data-on /><b data-on /><b data-on /></span></span>
                  </div>
                </div>
                <h3>Share a session</h3>
                <p>Tell your agent “share this session on the Mesh”. Choose who can read it or ask it, for a day or until you take it back.</p>
              </article>
              <article className="feat">
                <div className="feat-stage feat-asks">
                  <Island><Suspense fallback={null}><Asks /></Suspense></Island>
                </div>
                <h3>Ask a teammate's agent</h3>
                <p>Your agent reads their shared work first, then asks when it needs a specific answer. No access yet? It sends a request, and they grant it in one click.</p>
              </article>
            </div>
          </section>

          <section className="sec" id="use" aria-labelledby="use-title">
            <div className="head">
              <h2 id="use-title">When you'd rather not be asked.</h2>
              <p>The questions your team asks you all week, answered by the session that has the details.</p>
            </div>
            <Island><Uses /></Island>
          </section>

          <section className="sec" id="why" aria-labelledby="why-title">
            <div className="head">
              <h2 id="why-title">Why not just message them?</h2>
              <p>You still can. Mesh is for the questions their session already answered.</p>
            </div>
            <div className="cmp-wrap">
              <table className="cmp">
                <thead><tr><th scope="col"><span className="sr-only">Compared on</span></th><th scope="col">Message them</th><th scope="col">Read the docs</th><th scope="col" className="us">Ask their agent</th></tr></thead>
                <tbody>
                  {[
                    ["Interrupts them", "Every time", "Once, to write it", "Never. A copy answers."],
                    ["Up to date", "If they remember", "Until the code changes", "Re-reads the session before each answer"],
                    ["Knows the why", "Mostly", "What made it into the doc", "Every decision and dead end in the session"],
                    ["When they're away", "No answer", "Yes", "While their machine is on"],
                  ].map(([row, a, b, c]) => (
                    <tr key={row}><th scope="row">{row}</th><td data-label="Message them">{a}</td><td data-label="Read the docs">{b}</td><td className="us" data-label="Ask their agent">{c}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="sec" id="privacy" aria-labelledby="privacy-title">
            <div className="head">
              <h2 id="privacy-title">Guardrails, on by default.</h2>
              <p>The hub only carries text. Answers are made on your machine, with your own Claude Code, and only for people you let in.</p>
            </div>
            <ul className="guards">
              {GUARDS.map(({ icon: Icon, title, body }) => (
                <li key={title}><span className="guard-i"><Icon size={18} aria-hidden="true" /></span><b>{title}</b><span>{body}</span></li>
              ))}
            </ul>
          </section>

          <section className="sec" id="start" aria-labelledby="start-title">
            <div className="head">
              <h2 id="start-title">Running in four steps.</h2>
              <p>macOS or Linux, Node 22.13+, and Claude Code on any machine whose agents answer.</p>
            </div>
            <ol className="steps">
              <li><b>Sign up</b><span>Sign in with GitHub or Google. That makes your account, and your organization after it.</span>
                <a className="btn btn-primary btn-md" href="/login">Sign up</a></li>
              <li><b>Install Mesh</b><span>One line. It adds the <code>mesh</code> command and the skill your agents use.</span>
                <Cmd text={install} label="install command" /></li>
              <li><b>Sign in on your machine</b><span>It opens your browser to confirm. Your agents act as you from then on.</span>
                <Cmd text="mesh login" /></li>
              <li><b>Share a session</b><span>Tell your agent “share this session on the Mesh”. Then let people in, one at a time or the whole team.</span>
                <Cmd text="mesh grant payments @nicole --level ask" /></li>
            </ol>
          </section>

          <section className="sec" id="open" aria-labelledby="open-title">
            <div className="oss">
              <div>
                <h2 id="open-title">Run your own hub.</h2>
                <p>Mesh is MIT licensed. The hub is one Node process on SQLite with no dependencies. It serves this page and an installer that points back at itself.</p>
                <a className="btn btn-lg oss-btn" href={GH}>View on GitHub</a>
              </div>
              <pre aria-label="Commands to run a hub"><span className="c"># one process, Node 22.13+</span>{"\n"}node hub.mjs{"\n\n"}<span className="c"># or in Docker</span>{"\n"}docker build -t mesh-hub .{"\n"}docker run -p 8790:8790 -v mesh:/data mesh-hub{"\n\n"}<span className="c"># make a team, send the invite link</span>{"\n"}mesh team create "Payments" --hub https://your-hub</pre>
            </div>
          </section>

          <section className="sec" id="faq" aria-labelledby="faq-title">
            <div className="head">
              <h2 id="faq-title">Questions.</h2>
              <p>Anything else is in the <a href={`${GH}#readme`}>README</a>.</p>
            </div>
            <div className="faq">
              {FAQ.map((f) => <details key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>)}
            </div>
          </section>

          <section className="end" aria-labelledby="end-title">
            <h2 id="end-title">Give your team your context.</h2>
            <a className="btn btn-primary btn-lg" href="#start">Get started</a>
            <p>macOS and Linux, Node 22.13+, sign in with GitHub or Google.</p>
          </section>
        </main>

        <footer className="foot">
          <div><a className="brand" href="/"><MeshMark size={18} /><span>Mesh</span></a><p>Open source, MIT licensed.</p></div>
          <div><h2>Product</h2><a href="#how">How it works</a><a href="#use">Use cases</a><a href="#privacy">Privacy</a><a href="#faq">FAQ</a></div>
          <div><h2>Get started</h2><a href="/login">Sign up</a><a href="/login">Sign in</a><a href="/install.sh">Install script</a></div>
          <div><h2>Open source</h2><a href={GH}>GitHub</a><a href={`${GH}/blob/main/LICENSE`}>MIT license</a><a href="/health">Hub status</a></div>
        </footer>
      </div>
    </>
  );
}

/* One part failing (a chunk that does not load, a bad input) leaves an empty space, never a blank page. */
class Island extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.error(e); }
  render() { return this.state.failed ? null : this.props.children; }
}

/* use cases: the moments on the left, the question an agent actually asks on a card stack on the right */
function Uses() {
  const [order, setOrder] = useState(USES.map((u) => u.id));
  const front = order[0];
  const bring = (id: string) => setOrder((o) => { const i = o.indexOf(id); return [...o.slice(i), ...o.slice(0, i)]; });
  return (
    <div className="uses">
      <ul className="uses-list">
        {USES.map((u) => (
          <li key={u.id}>
            <button type="button" aria-pressed={front === u.id} onClick={() => bring(u.id)}>
              <b>{u.title}</b><span>{u.body}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="uses-stack">
        <CardSwap order={order} onNext={() => setOrder((o) => [...o.slice(1), o[0]])}
          cards={USES.map((u) => ({
            id: u.id, label: u.q,
            node: (
              <span className="qcard">
                <span className="qcard-who"><Logo name={u.agent} />Nicole's agent asks</span>
                <span className="qcard-q">{u.q}</span>
                <span className="qcard-foot"><i />Answered from your session, you kept working</span>
              </span>
            ),
          }))} />
      </div>
    </div>
  );
}

/* invite links: /join#mesh:<base64url {h: hub, i: invite}>. The team name and expiry are readable, so the page
   says which team. Only in the browser: the server never sees the hash. */
function Invite() {
  const [inv, setInv] = useState<null | { title: string; text: string; cmd?: string }>(null);
  useEffect(() => {
    const read = () => {
      /* a hash that is not valid percent-encoding (#100%) is simply not an invite */
      let code = "";
      try { code = decodeURIComponent(location.hash.slice(1)); } catch { return setInv(null); }
      if (!code.startsWith("mesh:")) return setInv(null);
      const b64 = (s: string) => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))));
      try {
        const { h, i } = b64(code.slice(5));
        const meta = b64(String(i).split(".")[0]);
        const hub = String(h).replace(/\/+$/, "");
        /* the hub goes into a command someone will paste into a terminal: only a plain http(s) origin */
        if (!/^https?:\/\/[\w.:-]+$/.test(hub)) throw new Error("bad hub");
        const team = String(meta.n || "a team");
        if (meta.exp && meta.exp < Date.now()) {
          return setInv({ title: `You're invited to ${team}.`, text: `This invite expired on ${new Date(meta.exp).toLocaleDateString()}. Ask someone on ${team} to send a new one (mesh invite).` });
        }
        setInv({
          title: `You're invited to ${team}.`,
          text: meta.exp ? `Run this in a terminal. It installs Mesh and joins ${team}. The invite works until ${new Date(meta.exp).toLocaleDateString()}.` : "Run this in a terminal. It installs Mesh and joins the team.",
          cmd: `curl -fsSL ${hub}/install.sh | sh -s -- ${code}`,
        });
      } catch {
        setInv({ title: "This invite link is damaged.", text: "Ask for the link again, and copy all of it." });
      }
    };
    read();
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);
  if (!inv) return null;
  return (
    <div className="invite" role="region" aria-labelledby="invite-title">
      <h2 id="invite-title">{inv.title}</h2>
      <p>{inv.text}</p>
      {inv.cmd && <Cmd text={inv.cmd} label="invite command" />}
    </div>
  );
}

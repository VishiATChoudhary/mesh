import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowDownToLine, ArrowUpFromLine, Building2, ChevronsUpDown, Compass, Handshake, LaptopMinimal, LogOut, UsersRound, type Icon as LucideIcon } from "../../ui/icons";
import { Brand } from "../../ui/MeshMark";
import { DotWave } from "../../ui/icons";
import { Orb } from "../../ui/Orb";
import { Button } from "../../ui/Button";
import { ToastStack, toast } from "../../blocks/toast-stack/ToastStack";
import { AppCtx, oops, say, type Ctx } from "./bits";
import { loadAll, pending, scope, type State } from "./data";
import { Home } from "./Home";
import { Orgs } from "./Orgs";
import { Teams } from "./Teams";
import { Trust } from "./Trust";
import { SharedWithYou } from "./Shared";
import { Devices } from "./Devices";
import { Guide, startGuide } from "./Guide";

const SECTIONS: { id: string; name: string; icon: LucideIcon }[] = [
  { id: "home", name: "Shared by you", icon: ArrowUpFromLine },
  { id: "with", name: "Shared with you", icon: ArrowDownToLine },
  { id: "teams", name: "Teams", icon: UsersRound },
  { id: "orgs", name: "Organizations", icon: Building2 },
  { id: "trust", name: "Trusted people", icon: Handshake },
  { id: "devices", name: "Account", icon: LaptopMinimal },
];
const known = (s: string) => SECTIONS.some((x) => x.id === s);
/* old links: #access was the table, now a view on Home */
const hashSec = () => { const h = location.hash.slice(1); return h === "access" ? "home" : h; };

/* an invitation arrives as /invite/<id> or /app?invite=<id> */
function inviteFromUrl() {
  const m = /^\/invite\/([^/]+)$/.exec(location.pathname);
  if (m) { try { return decodeURIComponent(m[1]); } catch { return m[1]; } }
  return new URLSearchParams(location.search).get("invite");
}

export function App() {
  const [S, setS] = useState<State | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [invite, setInvite] = useState<string | null>(inviteFromUrl);
  const [sec, setSec] = useState(() => (invite ? "home" : known(hashSec()) ? hashSec() : "home"));
  const [org, setOrg] = useState<string | null>(null);
  const busy = useRef(0);
  const seen = useRef<Set<string> | null>(null);

  const reload = useCallback(async () => {
    const next = await loadAll();
    /* something new waiting on you since the last look: say so, once */
    const ids = [...pending(next).map((r) => `r:${r.id}`), ...next.trust.incoming.map((t) => `t:${t.id}`), ...next.invites.map((i) => `i:${i.id}`)];
    if (seen.current) {
      for (const r of pending(next)) if (!seen.current.has(`r:${r.id}`)) toast({ kind: "info", title: `@${r.from.handle} asks to ${r.level}${r.agentName ? ` ${r.agentName}` : ""}`, body: r.about, ttl: 10000, action: { label: "Review", run: () => go("home") } });
      for (const t of next.trust.incoming) if (!seen.current.has(`t:${t.id}`)) toast({ kind: "info", title: `@${t.from.handle} asks to trust you`, ttl: 10000, action: { label: "Review", run: () => go("home") } });
      for (const i of next.invites) if (!seen.current.has(`i:${i.id}`)) toast({ kind: "info", title: `You are invited to ${i.org.name}`, ttl: 10000, action: { label: "Review", run: () => go("home") } });
    }
    seen.current = new Set(ids);
    setS(next);
  }, []);

  const go = useCallback((s: string) => {
    if (!known(s)) return;
    setSec(s);
    if (location.hash.slice(1) !== s) history.pushState(null, "", `/app#${s}`);
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, []);

  const act = useCallback<Ctx["act"]>(async (fn, msg) => {
    busy.current++;
    try {
      const r = await fn();
      const text = typeof msg === "function" ? msg(r) : msg;
      await reload().catch(() => {});
      if (text) say(text);
      return true;
    } catch (e) {
      oops(e);
      await reload().catch(() => {});
      return false;
    } finally { busy.current--; }
  }, [reload]);

  useEffect(() => { reload().catch((e) => setFailed(e instanceof Error ? e.message : String(e))); }, [reload]);

  useEffect(() => {
    const on = () => { const h = hashSec(); if (known(h)) { setSec(h); reload().catch(() => {}); } };
    window.addEventListener("hashchange", on);
    window.addEventListener("popstate", on);
    return () => { window.removeEventListener("hashchange", on); window.removeEventListener("popstate", on); };
  }, [reload]);

  /* a request or an invitation can land at any time: look again now and then, unless you are in the middle of typing */
  useEffect(() => {
    const typing = () => {
      const main = document.querySelector("main");
      if (!main) return false;
      if (main.contains(document.activeElement) && /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement!.tagName)) return true;
      return [...main.querySelectorAll("input")].some((i) => i.value.trim());
    };
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible" && !typing() && !busy.current) reload().catch(() => {});
    }, 20000);
    return () => window.clearInterval(t);
  }, [reload]);

  useEffect(() => {
    const name = SECTIONS.find((x) => x.id === sec)?.name;
    document.title = sec === "home" ? "Mesh" : `${name} on Mesh`;
  }, [sec]);

  const dropInvite = () => { setInvite(null); history.replaceState(null, "", "/app#home"); };
  /* one organization at a time: the one picked, else the first */
  const here = S && (S.orgs.find((o) => o.id === org) || S.orgs[0]);
  const shown = useMemo(() => (S ? scope(S, here?.id || null) : null), [S, here?.id]);
  const ctx = useMemo<Ctx | null>(() => (shown ? { S: shown, reload, act, go, setOrg } : null), [shown, reload, act, go]);

  const counts: Record<string, number> = S ? {
    home: pending(shown || S).length + S.invites.length + S.trust.incoming.length + (invite ? 1 : 0),
    trust: S.trust.incoming.length,
  } : {};

  const signOut = async () => {
    await fetch("/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
    location.href = "/login";
  };

  return (
    <div className="app">
      <header className="app-top">
        <Brand href="/app" />
        {S && (
          <div className="app-me">
            <Orb seed={S.user.handle} src={S.user.avatar} size={28} ring />
            <span className="app-me-name">@{S.user.handle}</span>
            <Button variant="ghost" icon={<Compass size={15} />} onClick={startGuide} aria-label="Start the guide"><span className="hide-sm">Guide</span></Button>
            <Button variant="ghost" icon={<LogOut size={15} />} onClick={signOut} aria-label="Sign out"><span className="hide-sm">Sign out</span></Button>
          </div>
        )}
      </header>

      <div className="app-body">
        <nav className="rail" aria-label="Sections">
          {S && here && (
            <label className="org-switch">
              <span className="org-switch-tile" aria-hidden="true">{here.name.slice(0, 1).toUpperCase()}</span>
              <span className="org-switch-name">{here.name}<small>{S.orgs.length > 1 ? `${S.orgs.length} organizations` : here.role}</small></span>
              {S.orgs.length > 1 && (
                <select value={here.id} onChange={(e) => setOrg(e.target.value)} aria-label="Organization">
                  {S.orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              )}
              {S.orgs.length > 1 && <ChevronsUpDown size={15} aria-hidden="true" />}
            </label>
          )}
          {SECTIONS.map((s) => {
            const Icon = s.icon;
            const on = s.id === sec;
            return (
              <a key={s.id} href={`#${s.id}`} data-guide={`nav-${s.id}`} aria-current={on ? "page" : undefined} onClick={(e) => { e.preventDefault(); go(s.id); }}>
                {on && <motion.span layoutId="rail-pill" className="rail-pill" transition={{ type: "spring", stiffness: 480, damping: 38 }} />}
                <Icon size={17} strokeWidth={1.9} aria-hidden="true" />
                <span className="rail-name">{s.name}</span>
                {counts[s.id] ? <span className="rail-n" aria-label={`${counts[s.id]} waiting`}>{counts[s.id]}</span> : null}
              </a>
            );
          })}
        </nav>

        <main className="app-main" id="main">
          {ctx ? (
            <AppCtx.Provider value={ctx}>
              <AnimatePresence mode="wait" initial={false}>
                <motion.div key={`${sec}:${here?.id}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}>
                  {sec === "home" && <Home invite={invite} dropInvite={dropInvite} />}
                  {sec === "orgs" && <Orgs pick={org} setPick={setOrg} />}
                  {sec === "teams" && <Teams />}
                  {sec === "trust" && <Trust />}
                  {sec === "with" && <SharedWithYou />}
                  {sec === "devices" && <Devices />}
                </motion.div>
              </AnimatePresence>
              <Guide hold={!!invite} />
            </AppCtx.Provider>
          ) : failed ? (
            <div className="failed" role="alert">
              <h1 className="t-title">The dashboard could not load</h1>
              <p className="t-lede">{failed}</p>
              <Button onClick={() => { setFailed(null); reload().catch((e) => setFailed(e instanceof Error ? e.message : String(e))); }}>Try again</Button>
            </div>
          ) : (
            <div className="loading"><DotWave /></div>
          )}
        </main>
      </div>
      <ToastStack />
    </div>
  );
}

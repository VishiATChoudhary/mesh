import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import { post } from "../../lib/api";
import { Button } from "../../ui/Button";
import { CircleCheck, LaptopMinimal, LoaderCircle, Search, X } from "../../ui/icons";
import { toast } from "../../blocks/toast-stack/ToastStack";
import { Empty, Head, Kind, PageHead, oops, useApp } from "./bits";
import { ease } from "./Share";
import "./active.css";

/* ══ Active agents ═════════════════════════════════════════
   The agent sessions on your machines (Claude Code, Codex, Antigravity, Grok Bot, journals), as each machine's Mesh worker lists them:
   kind, folder and when it last moved, a title only where you turned titles on. Share one with a click; the machine
   picks it up on its next beat and it shows under Shared by you. Only you see this list. */

export type Local = {
  id: string; kind: string; project: string; title: string | null; at: number;
  device: string; deviceName: string; online: boolean; titles: boolean; shared: boolean; sharing: boolean;
};

const NAMES: Record<string, string> = { claude: "Claude Code", codex: "Codex", antigravity: "Antigravity", grokbot: "Grok Bot", journal: "Agent journal" };
const LIVE_MS = 2 * 60_000;
const since = (t: number) => {
  const s = Math.max(0, (Date.now() - t) / 1000);
  return s < 60 ? "now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`;
};

export function ActiveAgents() {
  const { go, reload } = useApp();
  const [list, setList] = useState<Local[] | null>(null);
  const [q, setQ] = useState("");
  const [device, setDevice] = useState<string | null>(null);
  const [asked, setAsked] = useState<Set<string>>(new Set());
  const wasShared = useRef<Set<string> | null>(null);

  const load = useCallback(async () => {
    const r = await post<{ sessions: Local[] }>("local/list");
    /* a session you clicked Share on just showed up as shared: say so, with the way to it */
    const now = new Set(r.sessions.filter((s) => s.shared).map((s) => s.id));
    if (wasShared.current) for (const s of r.sessions) if (s.shared && !wasShared.current.has(s.id) && asked.has(s.id)) {
      toast({ kind: "success", title: `${s.title || `${NAMES[s.kind] || s.kind} in ${s.project || "a folder"}`} is on the Mesh`, body: "Choose who can view or ask it under Shared by you.", ttl: 9000, action: { label: "Open", run: () => go("home") } });
      reload().catch(() => {});
    }
    wasShared.current = now;
    setList(r.sessions);
  }, [asked, go, reload]);

  useEffect(() => { load().catch(oops); }, [load]);
  /* sessions come and go: look again every few seconds while the page is in view, faster while one is being shared */
  const waiting = !!list?.some((s) => s.sharing);
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === "visible") load().catch(() => {}); }, waiting ? 3000 : 8000);
    return () => window.clearInterval(t);
  }, [load, waiting]);

  const devices = useMemo(() => {
    const m = new Map<string, { id: string; name: string; online: boolean; titles: boolean; n: number }>();
    for (const s of list || []) {
      const d = m.get(s.device) || { id: s.device, name: s.deviceName, online: s.online, titles: s.titles, n: 0 };
      d.n++; m.set(s.device, d);
    }
    return [...m.values()];
  }, [list]);

  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (list || []).filter((s) => (!device || s.device === device)
    && words.every((w) => `${s.title || ""} ${s.project} ${NAMES[s.kind] || s.kind} ${s.kind} ${s.deviceName} ${s.id}`.toLowerCase().includes(w)));
  const live = shown.filter((s) => Date.now() - s.at < LIVE_MS);
  const earlier = shown.filter((s) => Date.now() - s.at >= LIVE_MS);
  const noTitles = devices.some((d) => !d.titles);

  const share = async (s: Local) => {
    setAsked((a) => new Set(a).add(s.id));
    setList((l) => l && l.map((x) => (x.id === s.id && x.device === s.device ? { ...x, sharing: true } : x)));
    try {
      await post("local/share", { id: s.id, device: s.device });
      toast({ kind: "info", title: `Sharing on ${s.deviceName}`, body: "Its Mesh worker puts it on the Mesh within a few seconds.", ttl: 5000 });
    } catch (e) {
      oops(e);
      setList((l) => l && l.map((x) => (x.id === s.id && x.device === s.device ? { ...x, sharing: false } : x)));
    }
    load().catch(() => {});
  };

  if (list === null) return <PageHead title="Active agents" lede="The agent sessions on your machines." />;

  return (
    <>
      <PageHead title="Active agents" lede="The Claude Code, Codex and Antigravity sessions on your machines. Find one and share it with a click. Only you see this list." />

      {list.length === 0 ? (
        <Empty icon={<LaptopMinimal size={18} />}>
          No sessions yet. On your machine, run <code>mesh login</code> (or update Mesh): its worker lists your sessions here within a few seconds.
        </Empty>
      ) : (
        <>
          <div className="act-bar">
            <label className="act-search">
              <Search size={15} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={noTitles ? "Search by folder, agent or machine" : "Search sessions"} aria-label="Search sessions" />
              <AnimatePresence>{q && (
                <motion.button type="button" className="act-clear" aria-label="Clear" onClick={() => setQ("")}
                  initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }}><X size={13} /></motion.button>
              )}</AnimatePresence>
            </label>
            {devices.length > 1 && (
              <div className="act-devices" role="tablist" aria-label="Machines">
                {[{ id: null as string | null, name: "All machines" }, ...devices].map((d) => (
                  <button key={d.id || "all"} role="tab" aria-selected={device === d.id} className="act-dev" onClick={() => setDevice(d.id)}>
                    {device === d.id && <motion.span layoutId="act-dev-knob" className="act-dev-knob" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
                    <span>{d.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <LayoutGroup>
            {[["Running now", live], ["Earlier", earlier]].map(([title, rows]) => (rows as Local[]).length > 0 && (
              <section className="block" key={title as string}>
                <Head title={title as string} note={`${(rows as Local[]).length}`} />
                <motion.ul layout className="act-list">
                  <AnimatePresence initial={true} mode="popLayout">
                    {(rows as Local[]).map((s, i) => <Row key={`${s.device}:${s.id}`} s={s} i={i} onShare={() => share(s)} onOpen={() => go("home")} />)}
                  </AnimatePresence>
                </motion.ul>
              </section>
            ))}
          </LayoutGroup>
          {!shown.length && <Empty icon={<Search size={18} />}>Nothing matches “{q}”.</Empty>}

          {noTitles && (
            <p className="act-note">
              Titles are off{devices.length > 1 ? " on some machines" : ""}: only the agent, folder and time leave your machine.
              To see what each session is about, run <code>mesh active titles</code> there.
            </p>
          )}
        </>
      )}
    </>
  );
}

function Row({ s, i, onShare, onOpen }: { s: Local; i: number; onShare: () => void; onOpen: () => void }) {
  const live = Date.now() - s.at < LIVE_MS;
  const name = s.title || `${NAMES[s.kind] || s.kind} in ${s.project || "a folder"}`;
  return (
    <motion.li layout className="act-row" data-live={live || undefined}
      initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0, transition: { delay: Math.min(i, 10) * 0.035, duration: 0.4, ease } }}
      exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.2 } }}>
      <span className="act-dot" aria-label={live ? "running now" : "idle"} />
      <Kind kind={s.kind} />
      <div className="act-main">
        <b>{name}</b>
        <small>
          {s.title ? <>{NAMES[s.kind] || s.kind} in {s.project || "a folder"} · </> : null}
          {s.deviceName}{!s.online && " (offline)"} · {since(s.at)} · <code>{s.id.slice(0, 8)}</code>
        </small>
      </div>
      <div className="act-act">
        <AnimatePresence mode="wait" initial={false}>
          {s.shared ? (
            <motion.button key="shared" className="act-shared" onClick={onOpen} initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}>
              <CircleCheck size={14} /> Shared
            </motion.button>
          ) : s.sharing ? (
            <motion.span key="sharing" className="act-sharing" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <LoaderCircle size={14} className="spin" /> Sharing
            </motion.span>
          ) : (
            <motion.span key="share" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <Button variant="secondary" className="act-btn" onClick={onShare} disabled={!s.online} title={s.online ? undefined : "That machine is offline"}>Share</Button>
            </motion.span>
          )}
        </AnimatePresence>
      </div>
    </motion.li>
  );
}

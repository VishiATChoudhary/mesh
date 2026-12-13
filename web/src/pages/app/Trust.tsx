import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Handshake, Send } from "../../ui/icons";
import { post } from "../../lib/api";
import { Orb } from "../../ui/Orb";
import { Button } from "../../ui/Button";
import { Empty, Head, PageHead, PressTwice, oops, useApp } from "./bits";
import { ago, nameOf } from "./data";

/* Mutual trust, drawn as what it is: two people. A pending request is two orbs held apart with a dotted gap; once both
   have said yes the orbs touch and fuse at the bridge. */

type Bond = "joined" | "asking" | "waiting";

function Pair({ me, them, state, ghost }: { me: string; them: string; state: Bond; ghost?: boolean }) {
  return (
    <span className="pair" data-state={state} aria-hidden="true">
      <motion.span layout className="pair-a"><Orb seed={me} size={34} ring /></motion.span>
      <motion.span layout className="pair-bridge" />
      <motion.span layout className="pair-b">{ghost ? <span className="orb-ghost">?</span> : <Orb seed={them} size={34} />}</motion.span>
    </span>
  );
}

export function Trust() {
  const { S, act } = useApp();
  const T = S.trust;
  const [to, setTo] = useState("");
  const me = S.user.handle;

  const ask = () => {
    const v = to.trim();
    if (!v) return oops(new Error("Write a @handle or an email address."));
    act(() => post<{ state: string }>("trust/request", { to: /@/.test(v) ? v : `@${v}` }), (r) => {
      setTo("");
      return (r as { state: string }).state === "accepted" ? "You trust each other now." : "Asked. They see it on their Home page.";
    });
  };

  return (
    <>
      <PageHead title="Trusted people" lede="For people outside your organizations: a friend, a contractor, someone at another company. Trust shares nothing by itself. They see only what you grant them, and you only what they grant you." />

      <form className="trust-ask" onSubmit={(e) => { e.preventDefault(); ask(); }}>
        <Pair me={me} them={to || "?"} state="waiting" ghost={!to.trim()} />
        <input className="input" value={to} onChange={(e) => setTo(e.target.value)} placeholder="@handle or name@example.com" aria-label="Who to trust" />
        <Button type="submit" icon={<Send size={15} />}>Ask to trust each other</Button>
        <p className="t-fine trust-note">They accept on their own Home page. Someone without an account yet sees it when they sign up with that email.</p>
      </form>

      {T.incoming.length > 0 && (
        <section className="block">
          <Head title="Asking you" />
          <ul className="bonds">
            <AnimatePresence initial={false}>
              {T.incoming.map((t) => (
                <motion.li key={t.id} layout className="bond" exit={{ opacity: 0, scale: 0.96 }}>
                  <Pair me={me} them={t.from.handle} state="asking" />
                  <div className="row-main"><b>{nameOf(t.from)}</b><small>@{t.from.handle}, asked {ago(t.created)}</small></div>
                  <div className="row-acts">
                    <Button onClick={() => act(() => post("trust/accept", { id: t.id }), "You trust each other now. Nothing is shared until one of you grants it.")}>Accept</Button>
                    <Button variant="ghost" onClick={() => act(() => post("trust/decline", { id: t.id }), "Declined.")}>Decline</Button>
                  </div>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        </section>
      )}

      <section className="block">
        <Head title="You trust" note={T.trusted.length ? "Removing someone ends the grants between you." : undefined} />
        {T.trusted.length ? (
          <ul className="bonds">
            {T.trusted.map((t) => (
              <li key={t.user} className="bond">
                <Pair me={me} them={t.handle} state="joined" />
                <div className="row-main"><b>{nameOf(t)}</b><small>@{t.handle}</small></div>
                <PressTwice label="Remove" armed={`Stop trusting @${t.handle}?`} onConfirm={() => act(() => post("trust/remove", { user: t.user }), `You no longer trust @${t.handle}.`)} />
              </li>
            ))}
          </ul>
        ) : <Empty icon={<Handshake size={20} />}>Nobody yet. Ask someone above, and once they accept you can grant each other access to agents.</Empty>}
      </section>

      {T.outgoing.length > 0 && (
        <section className="block">
          <Head title="Waiting for an answer" />
          <ul className="bonds">
            {T.outgoing.map((t) => (
              <li key={t.id} className="bond">
                <Pair me={me} them={t.to} state="waiting" ghost />
                <div className="row-main"><b>{t.to}</b><small>asked {ago(t.created)}</small></div>
                <Button variant="ghost" onClick={() => act(() => post("trust/decline", { id: t.id }), "Withdrawn.")}>Withdraw</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

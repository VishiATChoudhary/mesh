import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { LogOut, SquareTerminal } from "lucide-react";
import { post } from "../../lib/api";
import { Button } from "../../ui/Button";
import { SlideConfirm } from "../../blocks/slide-confirm/SlideConfirm";
import { CopyField, Empty, Head, PageHead, useApp } from "./bits";
import { ago, mine, type Token } from "./data";

/* Each terminal signed in with `mesh login` is a machine card. Signing one out is deliberate: the card turns over to a
   Slide to confirm, because its shared sessions leave Mesh at once and questions waiting for them fail. */

export function Devices() {
  const { S } = useApp();
  return (
    <>
      <PageHead title="Devices" lede={<>Each terminal you signed in with <code>mesh login</code>. Sign one out that you no longer use, or have lost: it stops at once.</>} />
      <section className="block">
        {S.tokens.length ? (
          <div className="machines">
            {S.tokens.map((t) => <Machine key={t.id} t={t} />)}
          </div>
        ) : <Empty icon={<SquareTerminal size={20} />}>No terminal is signed in.</Empty>}
      </section>
      <section className="block">
        <Head title="Add a terminal" note="It shows a code; confirm it on the page it opens." />
        <div className="add-term"><CopyField value="mesh login" label="the command" /></div>
      </section>
    </>
  );
}

function Machine({ t }: { t: Token }) {
  const { S, act } = useApp();
  const [out, setOut] = useState(false);
  const label = t.label || "a terminal";
  const recent = t.used && Date.now() - t.used < 15 * 60_000;
  /* the dashboard knows how many agents you share, not which machine each runs on, so it does not guess */
  return (
    <motion.article layout className="machine" data-out={out || undefined}>
      <div className="machine-face">
        <span className="machine-icon" aria-hidden="true"><SquareTerminal size={22} /></span>
        <div className="machine-id">
          <code className="machine-label">{label}</code>
          <small>signed in {ago(t.created)}</small>
        </div>
        <span className="machine-used" data-on={recent || undefined}><i className="dot" data-on={recent || undefined} />{t.used ? `used ${ago(t.used)}` : "never used"}</span>
      </div>
      <AnimatePresence mode="wait" initial={false}>
        {out ? (
          <motion.div key="out" className="machine-out danger-slide" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            <p className="t-fine">Its {mine(S).length ? "shared sessions leave Mesh" : "token stops working"} at once. Sign in there again with <code>mesh login</code>.</p>
            <SlideConfirm label={`Slide to sign out ${label}`} busyLabel="Signing out" doneLabel="Signed out"
              onConfirm={() => act(() => post("tokens/revoke", { id: t.id }), `${label} is signed out.`)} />
            <Button variant="ghost" onClick={() => setOut(false)}>Keep it</Button>
          </motion.div>
        ) : (
          <motion.div key="in" className="machine-acts" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <Button variant="secondary" icon={<LogOut size={15} />} onClick={() => setOut(true)}>Sign out</Button>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.article>
  );
}

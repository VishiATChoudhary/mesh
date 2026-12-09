import type { ReactNode } from "react";
import { Brand } from "./MeshMark";
import { ToastStack } from "../blocks/toast-stack/ToastStack";

/* Every page's frame: the brand on the left of a quiet top bar, whatever the page puts on the right, the page
   itself, and the toast stack. `backdrop` sits behind everything (the sign-in page's living mesh). */
export function Shell({ right, backdrop, brandHref = "/", children }: { right?: ReactNode; backdrop?: ReactNode; brandHref?: string; children: ReactNode }) {
  return (
    <div className="shell">
      {backdrop}
      <header className="topbar">
        <Brand href={brandHref} />
        <div className="topbar-right">{right}</div>
      </header>
      <main className="stage">{children}</main>
      <ToastStack />
    </div>
  );
}

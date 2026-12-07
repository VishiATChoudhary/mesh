import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "../ui/theme.css";
import "../ui/ui.css";
import "../blocks/toast-stack/ToastStack.css";

/* Mount a page into #root. Each page's entry is one line: boot(<Page />). */
export function boot(page: ReactNode) {
  createRoot(document.getElementById("root")!).render(<StrictMode>{page}</StrictMode>);
}

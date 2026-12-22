import { StrictMode, type ReactNode } from "react";
import { MotionConfig } from "framer-motion";
import { createRoot } from "react-dom/client";
import "../ui/theme.css";
import "../ui/ui.css";
import "../blocks/toast-stack/ToastStack.css";

/* Mount a page into #root. Each page's entry is one line: boot(<Page />). MotionConfig makes every framer-motion
   animation on the page follow the system's reduced-motion setting (transforms are dropped, opacity stays). */
export function boot(page: ReactNode) {
  createRoot(document.getElementById("root")!).render(<StrictMode><MotionConfig reducedMotion="user">{page}</MotionConfig></StrictMode>);
}

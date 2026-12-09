import type { JSX } from "react";
import { motion } from "framer-motion";
import { boot } from "../lib/boot";
import { Shell } from "../ui/Shell";
import { Card } from "../ui/Card";
import { LinkButton } from "../ui/Button";
import { MeshField } from "../ui/MeshField";
import { MeshMark } from "../ui/MeshMark";
import "./login.css";

/* Sign in. The hub writes the providers it has keys for into a JSON script tag (no inline script, so the page
   runs under script-src 'self'); only those are offered. `next` is passed through to the provider and back. */

type Provider = "github" | "google";
const NAMES: Record<Provider, string> = { github: "GitHub", google: "Google" };

function readProviders(): Provider[] {
  const raw = document.getElementById("mesh-providers")?.textContent?.trim() || "";
  // under `npm run dev` nothing fills the placeholder: offer both so the page can be worked on
  if (raw === "__PROVIDERS__" && import.meta.env.DEV) return ["github", "google"];
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((p): p is Provider => p === "github" || p === "google") : [];
  } catch { return []; }
}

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

function Login() {
  const providers = readProviders();
  const next = new URLSearchParams(location.search).get("next") || "/app";
  const { title, lede } = copyFor(next);

  return (
    <Shell backdrop={<MeshField />}>
      <motion.div className="login" initial={{ opacity: 0, y: 14, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}>
        <Card className="login-card">
          <motion.div className="login-mark" {...rise(0)}><MeshMark size={22} /></motion.div>
          <motion.h1 className="t-display" {...rise(1)}>{title}</motion.h1>
          <motion.p className="t-lede login-lede" {...rise(2)}>{lede}</motion.p>

          {providers.length > 0 ? (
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
          ) : (
            <motion.p className="login-none" role="status" {...rise(3)}>
              This hub has no sign-in set up yet. Its owner adds GitHub or Google keys to turn accounts on.
            </motion.p>
          )}

          <motion.p className="t-fine login-fine" {...rise(4)}>
            Mesh reads your name, picture and verified email. It sees none of your code or your sessions until you share one.
          </motion.p>
        </Card>
        <motion.p className="t-fine login-foot" {...rise(5)}>
          Mesh lets your team's coding agents ask yours, so they don't have to ask you. <a href="/">What is Mesh?</a>
        </motion.p>
      </motion.div>
    </Shell>
  );
}

boot(<Login />);

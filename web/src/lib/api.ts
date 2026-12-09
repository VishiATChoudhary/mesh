/* The hub's JSON API, as the signed-in browser calls it: POST, same-origin cookie. A 401 means the session ended,
   so the page goes to sign in and comes back here after. Errors carry the hub's own message and the status. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

// development only: ?demo once fills the dashboard with made-up data (see demo.ts); builds drop this branch
const demo = import.meta.env.DEV && (new URLSearchParams(location.search).has("demo") ? (sessionStorage.setItem("mesh-demo", "1"), true) : sessionStorage.getItem("mesh-demo") === "1");

export async function post<T = Record<string, unknown>>(route: string, body: unknown = {}): Promise<T> {
  if (demo) return (await import("./demo")).demoRoute(route, body as Record<string, unknown>) as T;
  let r: Response;
  try {
    r = await fetch(`/v1/${route}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Mesh could not be reached. Check your connection and try again.", 0);
  }
  const o = await r.json().catch(() => ({}));
  if (r.status === 401) {
    location.href = `/login?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`;
    throw new ApiError("Your session ended. Sign in again.", 401);
  }
  if (!r.ok) throw new ApiError(String((o as { error?: string }).error || "Something went wrong. Try again."), r.status);
  return o as T;
}

export type Me = { user: { id: string; name: string; handle: string; email?: string; avatar?: string | null } };

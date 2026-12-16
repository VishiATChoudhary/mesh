/* The text a person pastes into their coding agent so the agent sets Mesh up: install, sign in, share the session.
   The landing page and the dashboard's guide copy the same words. The one thing left to the person is confirming
   the sign-in code in their browser. */
export function setupPrompt(hub: string) {
  return [
    `Set up Mesh for me. Mesh (${hub}) lets my teammates' coding agents ask a read-only copy of this session for context, without interrupting it.`,
    "",
    `1. Install it: curl -fsSL ${hub}/install.sh | sh   (needs Node.js 22.13 or newer, macOS or Linux)`,
    "2. Run: mesh login. It prints a link and a short code. Show me both, then wait while I confirm in my browser.",
    '3. Once I am signed in, run: mesh share --name <two words on what this session is doing, like billing-webhooks> --summary "<one line on it>" and tell me the name.',
    "4. Run: mesh setup. It lists every agent on this machine. For each app it says needs a paste (Grok Bot, Muse, ...), run the mesh connect command it gives, tell me which app to paste into, and wait until I say it is done. Then run mesh setup again and tell me what is connected.",
    "",
    `Do not give anyone access. I decide that myself on ${hub}/app.`,
  ].join("\n");
}

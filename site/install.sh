#!/bin/sh
# Mesh installer.
#   curl -fsSL __HUB__/install.sh | sh                    install (then: mesh login)
#   curl -fsSL __HUB__/install.sh | sh -s -- mesh:...     install and join a team by invite
# Puts the client in ~/.mesh/app, the `mesh` command in ~/.mesh/bin, the skill in ~/.agents/skills/mesh (Codex,
# OpenCode, Antigravity, Cursor, ...) and ~/.claude/skills/mesh (Claude Code), and, with Codex
# installed, ~/.codex/rules/mesh.rules so mesh can reach the hub from Codex's sandbox. Nothing runs as root.
set -eu

HUB="${MESH_HUB:-__HUB__}"
INVITE="${1:-}"
ROOT="${MESH_HOME:-$HOME/.mesh}"
APP="$ROOT/app"
BIN="$ROOT/bin/mesh"
# keep in step with CLIENT_FILES in hub.mjs (test/fixes.test.mjs checks)
FILES="cli.mjs cli-accounts.mjs common.mjs daemon.mjs child.mjs parent-mcp.mjs transcript.mjs ui.mjs hub.mjs blog.mjs accounts.mjs orgs.mjs trust.mjs people.mjs mail.mjs local.mjs mcp.mjs package.json skill/SKILL.md"

say() { printf '%s\n' "$*"; }
bold() { printf '\033[1m%s\033[0m\n' "$*"; }
die() { printf '\033[31mmesh: %s\033[0m\n' "$*" >&2; exit 1; }

case "$(uname -s)" in
  Darwin|Linux) ;;
  *) die "Mesh runs on macOS and Linux (on Windows, use WSL)." ;;
esac

command -v curl >/dev/null 2>&1 || die "curl is needed."
command -v node >/dev/null 2>&1 || die "Node.js 22.13 or newer is needed: https://nodejs.org (or: brew install node)"
node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)' \
  || die "Node.js 22.13 or newer is needed (this is $(node -v)): https://nodejs.org"

# an install from before Mesh moved to ~/.mesh: stop its worker and carry its team and shares over
OLD="$HOME/.synapse-mesh"
if [ -z "${MESH_HOME:-}" ] && [ -d "$OLD" ] && [ ! -e "$ROOT" ]; then
  if [ -x "$OLD/bin/mesh" ]; then "$OLD/bin/mesh" stop >/dev/null 2>&1 || true; fi
  mv "$OLD" "$ROOT"
  say "Moved your earlier Mesh setup from $OLD to $ROOT."
fi

bold "Installing Mesh from $HUB"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/skill"
for f in $FILES; do
  curl -fsSL "$HUB/dl/$f" -o "$TMP/$f" || die "could not download $f from $HUB"
done
printf '%s\n' "$HUB" > "$TMP/hub"

# swap the new copy in whole, so a running worker never sees half an update
mkdir -p "$ROOT"
rm -rf "$APP.old"
[ -d "$APP" ] && mv "$APP" "$APP.old"
mv "$TMP" "$APP"
trap - EXIT
rm -rf "$APP.old"
chmod 755 "$APP/cli.mjs"

node "$APP/cli.mjs" install-skill >/dev/null
"$BIN" stop >/dev/null 2>&1 || true # a worker from an older copy restarts on the next command

say ""
bold "Installed."
say "  command  $BIN"
say "  skill    ~/.agents/skills/mesh (Codex, OpenCode, Antigravity, Cursor), ~/.claude/skills/mesh (Claude Code)"
[ -d "$HOME/.codex" ] && say "  codex    ~/.codex/rules/mesh.rules lets mesh reach the hub from Codex's sandbox"
if command -v claude >/dev/null 2>&1; then :
elif command -v codex >/dev/null 2>&1; then say "  answers  your shared sessions are answered with Codex (Claude Code is not installed)"
else say "  note     neither Claude Code nor Codex is installed: you can ask teammates' agents, but yours need one of them to answer."; fi

say ""
if [ -n "$INVITE" ]; then
  "$BIN" join "$INVITE"
elif ! "$BIN" status 2>/dev/null | grep -Eq '^(Team |Signed in)'; then
  say "Sign in (opens your browser):"
  say "  $BIN login"
fi

case ":$PATH:" in
  *":$ROOT/bin:"*) ;;
  *) say ""; say "Add mesh to your PATH (agents find it without this):"; say "  echo 'export PATH=\"$ROOT/bin:\$PATH\"' >> ~/.zshrc" ;;
esac

say ""
bold "Your agents"
"$BIN" setup 2>/dev/null || true

say ""
[ -n "$INVITE" ] || say "Next, in any agent (Claude Code, Codex, OpenCode, Antigravity, Cursor, ...):  \"share this session on the Mesh\""
say "Optional, so answers reach a session on its next prompt: a UserPromptSubmit hook running"
say "  $BIN hook"
say "in ~/.claude/settings.json or ~/.codex/hooks.json. More: $HUB"

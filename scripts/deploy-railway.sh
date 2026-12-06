#!/bin/sh
# Put the Mesh hub on Railway: a project, a service built from the Dockerfile, a volume for its SQLite
# database at /data, and a public address. Run it from the repo root once your Railway workspace has a plan.
#
#   sh scripts/deploy-railway.sh <workspace-name-or-id> [custom-domain]
#
# Again later (just ship new code):  railway up --service hub --ci
set -eu
WORKSPACE="${1:?usage: sh scripts/deploy-railway.sh <workspace-name-or-id> [custom-domain]   (railway whoami lists workspaces)}"
DOMAIN="${2:-}"
cd "$(dirname "$0")/.."

if ! railway status >/dev/null 2>&1; then
  railway init --name mesh --workspace "$WORKSPACE"
fi
railway service list --json 2>/dev/null | grep -q '"hub"' || railway add --service hub
railway service link hub >/dev/null 2>&1 || true
railway volume list --json 2>/dev/null | grep -q '"/data"' || railway volume add --mount-path /data

# build and wait until it is up (--ci streams the build and fails if the deploy fails)
railway up --service hub --ci

railway domain --service hub
if [ -n "$DOMAIN" ]; then
  railway domain "$DOMAIN" --service hub
  echo "Add the DNS record above at your registrar; Railway issues the certificate once it resolves."
fi
URL="https://$(railway domain list --service hub --json 2>/dev/null | sed -n 's/.*"domain": *"\([^"]*\)".*/\1/p' | head -1)"
echo
echo "Checking $URL/health"
curl -fsS "$URL/health" && echo
echo "Hub is live. Start your team:  curl -fsSL $URL/install.sh | sh && ~/.mesh/bin/mesh team create \"<team>\""

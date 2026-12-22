// The hub as a Vercel function: every path comes here (vercel.json). Its data lives in Turso (libSQL) since a
// function's disk does not last; set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN (the Marketplace integration does).
import { createHub, libsqlEnv } from '../hub.mjs';
import { providersFromEnv } from '../accounts.mjs';

const libsql = libsqlEnv();
const hub = libsql ? createHub({ libsql, providers: providersFromEnv() }) : null;

export default function handler(req, res) {
  if (!hub) { res.statusCode = 503; res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ error: 'the hub has no database yet: set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN' })); }
  return hub.listener(req, res);
}

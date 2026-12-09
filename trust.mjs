import crypto from 'node:crypto';

export const TRUST_SCHEMA = `
  CREATE TABLE IF NOT EXISTS trust (id TEXT PRIMARY KEY, a TEXT, b TEXT, status TEXT, created INTEGER, to_email TEXT);
  CREATE INDEX IF NOT EXISTS trust_a ON trust (a);
  CREATE INDEX IF NOT EXISTS trust_b ON trust (b);
`;

export const TRUST_ROUTES = ['trust/request', 'trust/accept', 'trust/decline', 'trust/list', 'trust/remove'];

const MAX_PENDING = 50;
const fail = (code, message) => Object.assign(new Error(message), { code });
const rand = (n = 8) => crypto.randomBytes(n).toString('hex');
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

// a trust request sent to an email that had no account waits with b empty: it binds to the first person who verifies that address
export async function bindTrust(db, userId, emails) {
  if (!emails.length) return;
  await db.run(`UPDATE trust SET b = ? WHERE b IS NULL AND status = 'pending' AND a != ? AND to_email IN (${emails.map(() => '?').join(',')})`, [userId, userId, ...emails]);
}

// true when two people share a team or trust each other: the one question access decisions ask
export async function connected(db, a, b) {
  if (!a || !b || a === b) return false;
  const team = await db.get('SELECT 1 AS x FROM members m1 JOIN members m2 ON m2.team = m1.team WHERE m1.user = ? AND m2.user = ? AND m1.gone = 0 AND m2.gone = 0', [a, b]);
  if (team) return true;
  return Boolean(await db.get("SELECT 1 AS x FROM trust WHERE status = 'accepted' AND ((a = ? AND b = ?) OR (a = ? AND b = ?))", [a, b, b, a]));
}

// a connection that ended ends what rested on it: grants both ways and pending requests between people no longer
// connected, and open access on teams the person has left. Called at every point a connection can end (team and
// org removal or leaving, trust removal), so reconnecting later never revives an old grant.
export async function pruneDisconnected(db, uid) {
  const others = await db.all(`SELECT owner AS u FROM ugrants WHERE to_user = ? UNION SELECT to_user FROM ugrants WHERE owner = ?
    UNION SELECT from_user FROM urequests WHERE to_user = ? AND status = 'pending' UNION SELECT to_user FROM urequests WHERE from_user = ? AND status = 'pending'`, [uid, uid, uid, uid]);
  for (const { u } of others) {
    if (!u || await connected(db, uid, u)) continue;
    await db.run('DELETE FROM ugrants WHERE (owner = ? AND to_user = ?) OR (owner = ? AND to_user = ?)', [uid, u, u, uid]);
    await db.run("UPDATE urequests SET status = 'cancelled', updated = ? WHERE status = 'pending' AND ((from_user = ? AND to_user = ?) OR (from_user = ? AND to_user = ?))", [Date.now(), uid, u, u, uid]);
  }
  await db.run('DELETE FROM uopen WHERE user = ? AND team NOT IN (SELECT team FROM members WHERE user = ? AND gone = 0)', [uid, uid]);
}

export function trustRoutes(db) {
  const routes = {
    // a request the other side must accept; trust shares no team and no agent name by itself
    async 'trust/request'(b, user) {
      const to = clean(b.to, 200).toLowerCase();
      let target = null, email = null;
      if (to.startsWith('@')) {
        target = (await db.get('SELECT id FROM users WHERE LOWER(handle) = ?', [to.slice(1)]))?.id;
        if (!target) throw fail(404, 'nobody has that handle');
      } else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
        target = (await db.get('SELECT user AS id FROM identities WHERE verified = 1 AND LOWER(email) = ? ORDER BY user LIMIT 1', [to]))?.id || null;
        email = to;
      } else throw fail(400, 'ask for a @handle or an email address');
      if (target === user.id) throw fail(400, 'that is you');
      if (email) {
        // an address answers the same whoever owns it: always a pending request of its own, shown to the asker by
        // the address, so asking cannot tell you whose it is or whether you already trust them
        const dup = await db.get("SELECT id FROM trust WHERE a = ? AND to_email = ? AND status = 'pending'", [user.id, email]);
        if (dup) return { id: dup.id, state: 'pending' };
      } else {
        const have = await db.get("SELECT id, a, status FROM trust WHERE (a = ? AND b = ?) OR (a = ? AND b = ?) ORDER BY status = 'accepted' DESC, a = ? DESC", [user.id, target, target, user.id, target]);
        if (have && have.status === 'pending' && have.a !== user.id) { // they already asked: asking back is accepting
          await routes['trust/accept']({ id: have.id }, user);
          return { id: have.id, state: 'accepted' };
        }
        if (have) return { id: have.id, state: have.status };
      }
      if ((await db.get("SELECT COUNT(*) AS n FROM trust WHERE a = ? AND status = 'pending'", [user.id])).n >= MAX_PENDING) throw fail(400, 'too many requests waiting: wait for answers first');
      const id = `tr_${rand(8)}`;
      await db.run("INSERT INTO trust (id, a, b, status, created, to_email) VALUES (?, ?, ?, 'pending', ?, ?)", [id, user.id, target, Date.now(), email]);
      return { id, state: 'pending' };
    },

    async 'trust/accept'(b, user) {
      const row = await db.get("SELECT id, a FROM trust WHERE id = ? AND b = ? AND status = 'pending'", [String(b.id || ''), user.id]);
      if (!row) throw fail(404, 'no such request');
      // one row per pair once accepted: other requests between the two (by address or handle) are settled by this one
      const pair = '((a = ? AND b = ?) OR (a = ? AND b = ?))';
      const have = await db.get(`SELECT id FROM trust WHERE status = 'accepted' AND ${pair}`, [row.a, user.id, user.id, row.a]);
      if (!have) await db.run("UPDATE trust SET status = 'accepted' WHERE id = ? AND status = 'pending'", [row.id]);
      await db.run(`DELETE FROM trust WHERE status = 'pending' AND ${pair}`, [row.a, user.id, user.id, row.a]);
      return { ok: true };
    },

    async 'trust/decline'(b, user) { // the asked side declines, the asking side withdraws
      if (!(await db.run("DELETE FROM trust WHERE id = ? AND status = 'pending' AND (b = ? OR a = ?)", [String(b.id || ''), user.id, user.id])).changes) throw fail(404, 'no such request');
      return { ok: true };
    },

    async 'trust/list'(b, user) {
      const rows = await db.all(`SELECT t.id, t.a, t.b, t.status, t.to_email, t.created,
        ua.handle AS ah, ua.name AS an, ub.handle AS bh, ub.name AS bn FROM trust t LEFT JOIN users ua ON ua.id = t.a LEFT JOIN users ub ON ub.id = t.b
        WHERE t.a = ? OR t.b = ? ORDER BY t.created, t.id`, [user.id, user.id]);
      const out = { trusted: [], incoming: [], outgoing: [] };
      for (const r of rows) {
        const mine = r.a === user.id;
        const other = mine ? { user: r.b, handle: r.bh, name: r.bn } : { user: r.a, handle: r.ah, name: r.an };
        if (r.status === 'accepted') out.trusted.push({ id: r.id, ...other });
        else if (mine) out.outgoing.push({ id: r.id, to: r.to_email || `@${r.bh}`, created: r.created }); // by address: never whose it is
        else out.incoming.push({ id: r.id, from: other, created: r.created });
      }
      return out;
    },

    async 'trust/remove'(b, user) {
      const other = String(b.user || '');
      if (!(await db.run("DELETE FROM trust WHERE status = 'accepted' AND ((a = ? AND b = ?) OR (a = ? AND b = ?))", [user.id, other, other, user.id])).changes) throw fail(404, 'you do not trust that person');
      await pruneDisconnected(db, user.id);
      return { ok: true };
    },
  };
  return Object.fromEntries(Object.entries(routes).map(([name, fn]) => [name, (b, user) => fn(b, user)]));
}

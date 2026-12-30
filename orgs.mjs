// Organizations: people, roles, verified email domains and invites. The rules that keep people out of an
// organization they should not be in live here: a domain only auto-joins people once its owner proved it
// with a DNS record, only a verified email counts, and someone who left or was removed never auto-rejoins.
import crypto from 'node:crypto';
import { bindTrust, pruneDisconnected } from './trust.mjs';
import { orgInviteMail, githubEmail } from './mail.mjs';

export { connected } from './trust.mjs';

export const ORGS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS orgs (id TEXT PRIMARY KEY, name TEXT, slug TEXT UNIQUE, created INTEGER);
  CREATE TABLE IF NOT EXISTS org_members (org TEXT, user TEXT, role TEXT, joined INTEGER, PRIMARY KEY (org, user));
  CREATE INDEX IF NOT EXISTS org_members_user ON org_members (user);
  CREATE TABLE IF NOT EXISTS org_left (org TEXT, user TEXT, PRIMARY KEY (org, user));
  CREATE TABLE IF NOT EXISTS org_domains (org TEXT, domain TEXT, verified INTEGER DEFAULT 0, token TEXT, PRIMARY KEY (org, domain));
  CREATE UNIQUE INDEX IF NOT EXISTS org_domains_verified ON org_domains (domain) WHERE verified = 1;
  CREATE TABLE IF NOT EXISTS org_invites (
    id TEXT PRIMARY KEY, org TEXT, role TEXT, team TEXT, for_kind TEXT, for_value TEXT, by TEXT, created INTEGER, expires INTEGER, used INTEGER DEFAULT 0);
  CREATE INDEX IF NOT EXISTS org_invites_for ON org_invites (for_kind, for_value);
`;

// columns the invite-mode tables gain; run each ALTER and ignore "duplicate column"
export const ORGS_ALTERS = [
  'ALTER TABLE teams ADD COLUMN org TEXT',
  'ALTER TABLE teams ADD COLUMN everyone INTEGER DEFAULT 0',
  'ALTER TABLE members ADD COLUMN user TEXT',
  'ALTER TABLE identities ADD COLUMN login TEXT', // the GitHub login, which handle-addressed invitations match
  'ALTER TABLE orgs ADD COLUMN picture TEXT', // a small image as a data: address, made by the dashboard
];

// mailbox providers anyone can sign up for: owning an address there says nothing about an organization
export const PUBLIC_DOMAINS = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'icloud.com', 'me.com',
  'proton.me', 'protonmail.com', 'aol.com', 'gmx.de', 'gmx.net', 'web.de', 'yandex.com', 'mail.com']);

export const ORG_ROUTES = ['orgs', 'org/create', 'org/picture', 'org/members', 'org/domains', 'org/role', 'org/remove', 'org/leave', 'org/domain/add', 'org/domain/verify',
  'org/domain/remove', 'org/invite', 'invites', 'invite/accept',
  'teams/list', 'team/create', 'team/members', 'team/add', 'team/remove', 'team/leave'];

const ROLES = ['member', 'admin', 'owner'];
const RANK = { member: 1, admin: 2, owner: 3 };
const INVITE_MS = 7 * 24 * 3600_000;
const MAX_ORGS = 20;
const teamView = (t) => ({ id: t.id, name: t.name, org: t.org, everyone: Boolean(t.everyone), admin: Boolean(t.admin) });
const PICTURE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/, PICTURE_MAX = 120_000;
const DOMAIN = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

const fail = (code, message) => Object.assign(new Error(message), { code });
const rand = (n = 8) => crypto.randomBytes(n).toString('hex');
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const slugOf = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);

// the verified email domains of a person: only identities their provider vouched for count
async function verifiedDomains(db, userId) {
  const rows = await db.all('SELECT email FROM identities WHERE user = ? AND verified = 1 AND email IS NOT NULL', [userId]);
  return [...new Set(rows.map((r) => String(r.email).toLowerCase().split('@').pop()).filter(Boolean))];
}
async function verifiedEmails(db, userId) {
  const rows = await db.all('SELECT email FROM identities WHERE user = ? AND verified = 1 AND email IS NOT NULL', [userId]);
  return [...new Set(rows.map((r) => String(r.email).toLowerCase()))];
}

// puts a person on a team of the organization (the member rows invite mode uses), reviving an earlier row
async function joinTeam(db, teamId, user) {
  const row = await db.get('SELECT id FROM members WHERE team = ? AND user = ?', [teamId, user.id]);
  if (row) { await db.run('UPDATE members SET gone = 0 WHERE id = ?', [row.id]); return; }
  await db.run('INSERT INTO members (id, team, name, created, gone, user) VALUES (?, ?, ?, ?, 0, ?)',
    [`m_${rand(8)}`, teamId, user.handle || user.name || 'member', Date.now(), user.id]);
}

async function addMember(db, orgId, user, role, teamId) {
  await db.run('INSERT INTO org_members (org, user, role, joined) VALUES (?, ?, ?, ?) ON CONFLICT(org, user) DO NOTHING', [orgId, user.id, role, Date.now()]);
  const everyone = await db.get('SELECT id FROM teams WHERE org = ? AND everyone = 1', [orgId]);
  if (everyone) await joinTeam(db, everyone.id, user);
  if (teamId && teamId !== everyone?.id) await joinTeam(db, teamId, user);
}

async function leaveOrg(db, orgId, userId) {
  await db.run('DELETE FROM org_members WHERE org = ? AND user = ?', [orgId, userId]);
  await db.run('INSERT INTO org_left (org, user) VALUES (?, ?) ON CONFLICT(org, user) DO NOTHING', [orgId, userId]);
  await db.run('UPDATE members SET gone = 1, admin = 0 WHERE user = ? AND team IN (SELECT id FROM teams WHERE org = ?)', [userId, orgId]);
  await pruneDisconnected(db, userId);
}

// joins every organization that holds a verified domain equal to one of the person's verified email domains
export async function autoJoin(db, user) {
  await bindTrust(db, user.id, await verifiedEmails(db, user.id));
  for (const domain of await verifiedDomains(db, user.id)) {
    for (const d of await db.all('SELECT org FROM org_domains WHERE domain = ? AND verified = 1', [domain])) {
      if (await db.get('SELECT 1 AS x FROM org_left WHERE org = ? AND user = ?', [d.org, user.id])) continue;
      await addMember(db, d.org, user, 'member', null);
    }
  }
}

// domains a person could start an organization for: where they have a verified address, not a public mail
// provider, and not already another organization's
export async function claimableDomains(db, userId) {
  const out = [];
  for (const d of await verifiedDomains(db, userId)) {
    if (!DOMAIN.test(d) || PUBLIC_DOMAINS.has(d)) continue;
    if (!(await db.get('SELECT 1 AS x FROM org_domains WHERE domain = ? AND verified = 1', [d]))) out.push(d);
  }
  return out;
}

export async function myOrgs(db, userId) {
  const rows = await db.all('SELECT o.id, o.name, o.slug, o.picture, m.role FROM org_members m JOIN orgs o ON o.id = m.org WHERE m.user = ? ORDER BY o.created, o.id', [userId]);
  return rows.map((o) => ({ id: o.id, name: o.name, slug: o.slug, role: o.role, ...(o.picture ? { picture: o.picture } : {}) }));
}

// DNS-over-HTTPS TXT lookup: the strings of every TXT record of a name
export async function dohTxt(domain) {
  let r;
  try {
    r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=TXT`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(8000) });
  } catch { throw fail(502, 'could not look up DNS: try again'); }
  if (!r.ok) throw fail(502, 'could not look up DNS: try again');
  const body = await r.json().catch(() => ({}));
  return (body.Answer || []).filter((a) => a.type === 16).map((a) => String(a.data).replace(/^"|"$/g, '').replace(/"\s*"/g, ''));
}

// verifies a link invite id.sig: the signature is the hub's HMAC of the id
function linkId(token, mac) {
  const [id, sig] = String(token || '').split('.');
  if (!id || !sig) return null;
  const want = Buffer.from(mac(`invite:${id}`)), got = Buffer.from(sig);
  return want.length === got.length && crypto.timingSafeEqual(want, got) ? id : null;
}

// handlers keyed by route name: (body, user, { origin }) -> result; errors carry an HTTP code
export function orgRoutes(db, { resolveTxt = dohTxt, mac, notify = async () => false } = {}) {
  async function role(orgId, userId) {
    return (await db.get('SELECT role FROM org_members WHERE org = ? AND user = ?', [String(orgId || ''), userId]))?.role || null;
  }
  // 404 for outsiders so an organization's existence is not revealed; 403 when the role is too low
  async function need(b, user, min) {
    const r = await role(b.org, user.id);
    if (!r) throw fail(404, 'no such organization');
    if (RANK[r] < RANK[min]) throw fail(403, `only ${min === 'owner' ? 'owners' : 'owners and admins'} can do this`);
    return r;
  }
  // a team is visible to members of its organization (anyone else gets a 404); managing it takes a team admin or an org admin
  async function teamFor(b, user, manage = false) {
    const t = await db.get('SELECT id, org, everyone FROM teams WHERE id = ? AND org IS NOT NULL', [String(b.team || '')]);
    const r = t && await role(t.org, user.id);
    if (!r) throw fail(404, 'no such team');
    if (manage && RANK[r] < RANK.admin && !(await db.get('SELECT 1 AS x FROM members WHERE team = ? AND user = ? AND gone = 0 AND admin = 1', [t.id, user.id]))) throw fail(403, 'only team admins and organization admins can do this');
    return t;
  }
  const domainOf = (b) => {
    const d = clean(b.domain, 253).toLowerCase().replace(/\.$/, '');
    if (!DOMAIN.test(d)) throw fail(400, 'that is not a domain name');
    if (PUBLIC_DOMAINS.has(d)) throw fail(400, `${d} is a public mail provider: anyone can have an address there`);
    return d;
  };

  // the domain becomes the organization's; people already here with a verified address there join now, unless they left before
  async function settle(orgId, domain) {
    try {
      await db.run('UPDATE org_domains SET verified = 1 WHERE org = ? AND domain = ?', [orgId, domain]);
    } catch { throw fail(409, 'another organization has already verified this domain'); } // the unique index decides a race
    const people = await db.all('SELECT DISTINCT user FROM identities WHERE verified = 1 AND email LIKE ?', [`%@${domain}`]);
    for (const { user: uid } of people) {
      const u = await db.get('SELECT * FROM users WHERE id = ?', [uid]);
      if (u) await autoJoin(db, u);
    }
  }
  // an admin with a verified address at the domain is proof enough: no DNS record needed
  const ownAddressAt = async (user, domain) => (await verifiedDomains(db, user.id)).includes(domain);
  const taken = (domain) => db.get('SELECT org FROM org_domains WHERE domain = ? AND verified = 1', [domain]);

  const routes = {
    async orgs(b, user) { return { orgs: await myOrgs(db, user.id) }; },

    async 'org/create'(b, user) {
      // with a domain: an organization for the company behind the person's own verified email address
      const domain = b.domain ? domainOf(b) : null;
      if (domain) {
        if (!(await ownAddressAt(user, domain))) throw fail(403, `sign in with a verified ${domain} address to start its organization`);
        if (await taken(domain)) throw fail(409, `${domain} already has an organization: ask a colleague there for an invite`);
      }
      const name = clean(b.name, 60) || (domain ? domain.split('.')[0].replace(/^./, (c) => c.toUpperCase()) : '');
      if (!name) throw fail(400, 'name the organization');
      if ((await db.get("SELECT COUNT(*) AS n FROM org_members WHERE user = ? AND role = 'owner'", [user.id])).n >= MAX_ORGS) throw fail(400, 'you own too many organizations');
      const base = slugOf(name) || 'org';
      let slug = base;
      for (let n = 2; await db.get('SELECT 1 AS x FROM orgs WHERE slug = ?', [slug]); n++) slug = `${base}-${n}`;
      const org = { id: `o_${rand(8)}`, name, slug };
      await db.run('INSERT INTO orgs (id, name, slug, created) VALUES (?, ?, ?, ?)', [org.id, org.name, org.slug, Date.now()]);
      await db.run('INSERT INTO teams (id, name, created, org, everyone) VALUES (?, ?, ?, ?, 1)', [`t_${rand(8)}`, 'everyone', Date.now(), org.id]);
      await addMember(db, org.id, user, 'owner', null);
      if (domain) {
        await db.run('INSERT INTO org_domains (org, domain, verified, token) VALUES (?, ?, 0, ?)', [org.id, domain, rand(16)]);
        await settle(org.id, domain);
      }
      return { org: { ...org, role: 'owner' }, ...(domain ? { domain } : {}) };
    },

    // the organization's picture: a small raster image the dashboard already cut to size, or null to take it away
    async 'org/picture'(b, user) {
      await need(b, user, 'admin');
      const pic = b.picture == null || b.picture === '' ? null : String(b.picture);
      if (pic && (pic.length > PICTURE_MAX || !PICTURE.test(pic))) throw fail(400, 'the picture has to be a small PNG, JPEG or WebP image');
      await db.run('UPDATE orgs SET picture = ? WHERE id = ?', [pic, b.org]);
      return { ok: true, picture: pic };
    },

    async 'org/members'(b, user) {
      await need(b, user, 'member');
      const rows = await db.all('SELECT u.id, u.handle, u.name, m.role, m.joined FROM org_members m JOIN users u ON u.id = m.user WHERE m.org = ? ORDER BY m.joined, u.id', [b.org]);
      return { members: rows.map((r) => ({ user: r.id, handle: r.handle, name: r.name, role: r.role, joined: r.joined, you: r.id === user.id })) };
    },

    async 'org/role'(b, user) {
      const mine = await need(b, user, 'admin');
      const next = String(b.role || '');
      if (!ROLES.includes(next)) throw fail(400, 'the role is owner, admin or member');
      const theirs = await role(b.org, String(b.user || ''));
      if (!theirs) throw fail(404, 'that person is not in this organization');
      if (mine !== 'owner' && (next === 'owner' || theirs === 'owner')) throw fail(403, 'only an owner can change who is an owner');
      // one statement decides, so two owners demoting each other at once cannot leave none
      const r = await db.run(`UPDATE org_members SET role = ? WHERE org = ? AND user = ? AND (role != 'owner' OR ? = 'owner' OR (SELECT COUNT(*) FROM org_members WHERE org = ? AND role = 'owner') > 1)`,
        [next, b.org, b.user, next, b.org]);
      if (!r.changes) throw fail(400, 'an organization keeps at least one owner');
      return { ok: true };
    },

    async 'org/remove'(b, user) {
      const mine = await need(b, user, 'admin');
      const target = String(b.user || '');
      const theirs = await role(b.org, target);
      if (!theirs) throw fail(404, 'that person is not in this organization');
      if (mine !== 'owner' && theirs === 'owner') throw fail(403, 'only an owner can remove an owner');
      const r = await db.run(`DELETE FROM org_members WHERE org = ? AND user = ? AND (role != 'owner' OR (SELECT COUNT(*) FROM org_members WHERE org = ? AND role = 'owner') > 1)`, [b.org, target, b.org]);
      if (!r.changes) throw fail(400, 'an organization keeps at least one owner');
      await leaveOrg(db, b.org, target);
      return { ok: true };
    },

    async 'org/leave'(b, user) {
      await need(b, user, 'member');
      const r = await db.run(`DELETE FROM org_members WHERE org = ? AND user = ? AND (role != 'owner' OR (SELECT COUNT(*) FROM org_members WHERE org = ? AND role = 'owner') > 1)`, [b.org, user.id, b.org]);
      if (!r.changes) throw fail(400, 'you are the last owner: make someone else an owner first');
      await leaveOrg(db, b.org, user.id);
      return { ok: true };
    },

    async 'org/domains'(b, user) {
      await need(b, user, 'admin');
      const rows = await db.all('SELECT domain, verified, token FROM org_domains WHERE org = ? ORDER BY domain', [b.org]);
      return { domains: rows.map((d) => ({ domain: d.domain, verified: Boolean(d.verified), ...(d.verified ? {} : { txt: `mesh-verify=${d.token}` }) })) };
    },

    async 'org/domain/add'(b, user) {
      await need(b, user, 'admin');
      const domain = domainOf(b);
      await db.run('INSERT INTO org_domains (org, domain, verified, token) VALUES (?, ?, 0, ?) ON CONFLICT(org, domain) DO NOTHING', [b.org, domain, rand(16)]);
      const d = await db.get('SELECT token, verified FROM org_domains WHERE org = ? AND domain = ?', [b.org, domain]);
      if (!d.verified && await ownAddressAt(user, domain) && !(await taken(domain))) {
        await settle(b.org, domain);
        return { domain, verified: true };
      }
      return { domain, verified: Boolean(d.verified), txt: `mesh-verify=${d.token}` };
    },

    async 'org/domain/verify'(b, user) {
      await need(b, user, 'admin');
      const domain = domainOf(b);
      const d = await db.get('SELECT token, verified FROM org_domains WHERE org = ? AND domain = ?', [b.org, domain]);
      if (!d) throw fail(404, 'add the domain first');
      if (d.verified) return { domain, verified: true };
      const holder = await db.get('SELECT org FROM org_domains WHERE domain = ? AND verified = 1', [domain]);
      if (holder) throw fail(409, 'another organization has already verified this domain');
      if (!(await ownAddressAt(user, domain))) {
        const want = `mesh-verify=${d.token}`;
        const found = (await resolveTxt(domain)).map((s) => String(s).trim());
        if (!found.includes(want)) throw fail(400, `no TXT record on ${domain} says ${want} yet: DNS can take a few minutes`);
      }
      await settle(b.org, domain);
      return { domain, verified: true };
    },

    async 'org/domain/remove'(b, user) {
      await need(b, user, 'admin');
      await db.run('DELETE FROM org_domains WHERE org = ? AND domain = ?', [b.org, clean(b.domain, 253).toLowerCase()]);
      return { ok: true };
    },

    async 'org/invite'(b, user, ctx = {}) {
      const mine = await need(b, user, 'admin');
      const r = b.role === undefined ? 'member' : String(b.role);
      if (!ROLES.includes(r)) throw fail(400, 'the role is owner, admin or member');
      if (r === 'owner' && mine !== 'owner') throw fail(403, 'only an owner can invite an owner');
      let team = null;
      if (b.team) {
        team = (await db.get('SELECT id FROM teams WHERE id = ? AND org = ?', [String(b.team), b.org]))?.id;
        if (!team) throw fail(404, 'no such team in this organization');
      }
      let kind = null, value = null;
      if (b.for !== undefined && b.for !== null && b.for !== '') {
        const f = clean(b.for, 200).toLowerCase();
        if (f.startsWith('@') && /^@[a-z0-9][a-z0-9-]{0,38}$/.test(f)) { kind = 'github'; value = f.slice(1); }
        else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f)) { kind = 'email'; value = f; }
        else throw fail(400, 'invite an email address or a @githubhandle, or leave it out for a link');
      }
      const inviteId = `i_${rand(12)}`;
      await db.run('INSERT INTO org_invites (id, org, role, team, for_kind, for_value, by, created, expires, used) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)',
        [inviteId, b.org, r, team, kind, value, user.id, Date.now(), Date.now() + INVITE_MS]);
      const token = kind ? inviteId : `${inviteId}.${mac(`invite:${inviteId}`)}`;
      const url = `${ctx.origin || ''}/app?invite=${encodeURIComponent(token)}`;
      // an invite for a person reaches them by email: the address itself, or the one their GitHub sign-in vouched for
      let mailed;
      if (kind && ctx.origin) {
        const address = kind === 'email' ? value : await githubEmail(db, value);
        const org = (await db.get('SELECT name FROM orgs WHERE id = ?', [b.org]))?.name || 'an organization';
        const teamName = team ? (await db.get('SELECT name FROM teams WHERE id = ?', [team]))?.name : null;
        mailed = address ? await notify(address, orgInviteMail({ origin: ctx.origin, from: user.name || user.handle, org, role: r, team: teamName, url, to: kind === 'email' ? value : `@${value}`, days: Math.round(INVITE_MS / 86400000) })) : false;
      }
      return { invite: { id: token, url, ...(mailed !== undefined ? { mailed } : {}) } };
    },

    async invites(b, user) {
      const emails = await verifiedEmails(db, user.id);
      const logins = (await db.all("SELECT login FROM identities WHERE user = ? AND provider = 'github' AND login IS NOT NULL", [user.id])).map((r) => r.login);
      const ors = [], args = [Date.now()];
      if (emails.length) { ors.push(`(i.for_kind = 'email' AND i.for_value IN (${emails.map(() => '?').join(',')}))`); args.push(...emails); }
      if (logins.length) { ors.push(`(i.for_kind = 'github' AND i.for_value IN (${logins.map(() => '?').join(',')}))`); args.push(...logins); }
      if (!ors.length) return { invites: [] };
      const rows = await db.all(`SELECT i.id, i.role, i.expires, o.id AS org, o.name AS org_name FROM org_invites i JOIN orgs o ON o.id = i.org
        WHERE i.used = 0 AND i.expires > ? AND (${ors.join(' OR ')}) ORDER BY i.created`, args);
      return { invites: rows.map((r) => ({ id: r.id, org: { id: r.org, name: r.org_name }, role: r.role, expires: r.expires })) };
    },

    async 'invite/accept'(b, user) {
      const raw = String(b.id || '');
      const linked = raw.includes('.');
      const iid = linked ? linkId(raw, mac) : raw;
      const inv = iid ? await db.get('SELECT * FROM org_invites WHERE id = ?', [iid]) : null;
      if (!inv || inv.used || Boolean(inv.for_kind) === linked) throw fail(404, 'no such invitation, or it was already used');
      if (inv.expires <= Date.now()) throw fail(400, 'this invitation has expired: ask for a new one');
      if (inv.for_kind === 'email' && !(await verifiedEmails(db, user.id)).includes(inv.for_value)) throw fail(404, 'no such invitation, or it was already used');
      if (inv.for_kind === 'github') {
        const gh = await db.get("SELECT 1 AS x FROM identities WHERE user = ? AND provider = 'github' AND login = ?", [user.id, inv.for_value]);
        if (!gh) throw fail(404, 'no such invitation, or it was already used');
      }
      // whoever flips used first owns the invitation: two accepts at once cannot both join
      if (!(await db.run('UPDATE org_invites SET used = 1 WHERE id = ? AND used = 0', [inv.id])).changes) throw fail(404, 'no such invitation, or it was already used');
      await db.run('DELETE FROM org_left WHERE org = ? AND user = ?', [inv.org, user.id]); // an explicit invitation is a fresh start
      const had = await role(inv.org, user.id);
      await addMember(db, inv.org, user, inv.role, inv.team);
      const org = await db.get('SELECT id, name, slug FROM orgs WHERE id = ?', [inv.org]);
      return { org: { ...org, role: had || inv.role } };
    },

    // ---- teams inside an organization
    async 'teams/list'(b, user) {
      if (b.org) await need(b, user, 'member');
      // admin is the effective flag: a team admin, or an owner or admin of the team's organization
      const rows = await db.all(`SELECT t.id, t.name, t.org, t.everyone, (m.admin = 1 OR o.role IN ('owner', 'admin')) AS admin
        FROM members m JOIN teams t ON t.id = m.team LEFT JOIN org_members o ON o.org = t.org AND o.user = m.user
        WHERE m.user = ? AND m.gone = 0 AND t.org IS NOT NULL ${b.org ? 'AND t.org = ?' : ''} ORDER BY t.created, t.id`, b.org ? [user.id, b.org] : [user.id]);
      return { teams: rows.map(teamView) };
    },

    async 'team/create'(b, user) {
      await need(b, user, 'member');
      const name = clean(b.name, 40);
      if (!name) throw fail(400, 'name the team');
      if (await db.get('SELECT 1 AS x FROM teams WHERE org = ? AND LOWER(name) = ?', [b.org, name.toLowerCase()])) throw fail(409, 'this organization already has a team with that name');
      const team = { id: `t_${rand(8)}`, name, org: b.org, everyone: 0 };
      await db.run('INSERT INTO teams (id, name, created, org, everyone) VALUES (?, ?, ?, ?, 0)', [team.id, name, Date.now(), b.org]);
      await joinTeam(db, team.id, user);
      await db.run('UPDATE members SET admin = 1 WHERE team = ? AND user = ?', [team.id, user.id]);
      return { team: teamView({ ...team, admin: 1 }) };
    },

    async 'team/members'(b, user) {
      await teamFor(b, user);
      const rows = await db.all('SELECT u.id, u.handle, u.name, m.admin FROM members m JOIN users u ON u.id = m.user WHERE m.team = ? AND m.gone = 0 ORDER BY m.created, m.id', [b.team]);
      return { members: rows.map((r) => ({ user: r.id, handle: r.handle, name: r.name, admin: Boolean(r.admin), you: r.id === user.id })) };
    },

    async 'team/add'(b, user) {
      const t = await teamFor(b, user, true);
      if (t.everyone) throw fail(400, 'everyone holds the whole organization: invite people to the organization instead');
      const who = await db.get('SELECT u.id, u.handle, u.name FROM users u JOIN org_members o ON o.user = u.id WHERE o.org = ? AND u.id = ?', [t.org, String(b.user || '')]);
      if (!who) throw fail(400, 'that person is not in this organization: invite them to it first');
      await joinTeam(db, t.id, who);
      return { ok: true };
    },

    async 'team/remove'(b, user) {
      const t = await teamFor(b, user, true);
      if (t.everyone) throw fail(400, 'everyone holds the whole organization: remove them from the org instead');
      if (!(await db.run('UPDATE members SET gone = 1, admin = 0 WHERE team = ? AND user = ? AND gone = 0', [t.id, String(b.user || '')])).changes) throw fail(404, 'that person is not on this team');
      await pruneDisconnected(db, String(b.user));
      return { ok: true };
    },

    async 'team/leave'(b, user) {
      const t = await teamFor(b, user);
      if (t.everyone) throw fail(400, 'everyone holds the whole organization: leave the org instead');
      if (!(await db.run('UPDATE members SET gone = 1, admin = 0 WHERE team = ? AND user = ? AND gone = 0', [t.id, user.id])).changes) throw fail(404, 'you are not on this team');
      await pruneDisconnected(db, user.id);
      return { ok: true };
    },
  };
  // ids arrive as JSON: anything but a string would reach the database as a surprise
  return Object.fromEntries(Object.entries(routes).map(([name, fn]) => [name, (b, user, ctx) =>
    fn({ ...b, org: String(b.org ?? ''), user: b.user === undefined ? undefined : String(b.user) }, user, ctx)]));
}

// Deletes a person and everything Mesh holds about them: their sign-ins, machines, shared agents and what they
// produced, their rights in both directions, requests, trust, and memberships. An organization they are alone in
// goes with them; one where they are the last owner of other people is refused, as leaving it would be.
export async function deleteAccount(db, uid) {
  const owned = await db.all(`SELECT m.org, o.name, (SELECT COUNT(*) FROM org_members x WHERE x.org = m.org) AS n,
    (SELECT COUNT(*) FROM org_members x WHERE x.org = m.org AND x.role = 'owner') AS owners
    FROM org_members m JOIN orgs o ON o.id = m.org WHERE m.user = ? AND m.role = 'owner'`, [uid]);
  const stuck = owned.filter((o) => o.n > 1 && o.owners === 1);
  if (stuck.length) throw Object.assign(new Error(`you are the last owner of ${stuck.map((o) => o.name).join(', ')}: make someone else an owner first, or remove the others`), { code: 400 });
  for (const o of owned.filter((x) => x.n === 1)) {
    const teams = `SELECT id FROM teams WHERE org = ?`;
    await db.run(`DELETE FROM uopen WHERE team IN (${teams})`, [o.org]);
    await db.run(`DELETE FROM members WHERE team IN (${teams})`, [o.org]);
    await db.run('DELETE FROM teams WHERE org = ?', [o.org]);
    for (const t of ['org_members', 'org_left', 'org_domains', 'org_invites']) await db.run(`DELETE FROM ${t} WHERE org = ?`, [o.org]);
    await db.run('DELETE FROM orgs WHERE id = ?', [o.org]);
  }
  for (const { org } of await db.all('SELECT org FROM org_members WHERE user = ?', [uid])) await leaveOrg(db, org, uid);
  const others = await db.all('SELECT DISTINCT from_member AS u FROM asks WHERE team IS NULL AND to_member = ?', [uid]);
  const steps = [
    ['DELETE FROM asks WHERE team IS NULL AND (from_member = ? OR to_member = ?)', 2],
    ['DELETE FROM ugrants WHERE owner = ? OR to_user = ?', 2],
    ['DELETE FROM urequests WHERE from_user = ? OR to_user = ?', 2],
    ['DELETE FROM uopen WHERE user = ?', 1],
    ['DELETE FROM uagents WHERE user = ?', 1],
    ['DELETE FROM trust WHERE a = ? OR b = ?', 2],
    ['DELETE FROM members WHERE user = ?', 1],
    ['DELETE FROM org_left WHERE user = ?', 1],
    ['DELETE FROM org_invites WHERE by = ?', 1],
    ['DELETE FROM tokens WHERE user = ?', 1],
    ['DELETE FROM sessions WHERE user = ?', 1],
    ['DELETE FROM devices WHERE user = ?', 1],
    ['DELETE FROM usignal WHERE user = ?', 1],
    ['DELETE FROM email_codes WHERE email IN (SELECT email FROM identities WHERE user = ?)', 1],
    ['DELETE FROM identities WHERE user = ?', 1],
    ['DELETE FROM users WHERE id = ?', 1],
  ];
  for (const [sql, k] of steps) await db.run(sql, Array(k).fill(uid));
  return { others: others.map((o) => o.u) };
}

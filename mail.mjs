// The emails Mesh sends people: one branded layout, a plain text twin for every one. Inline styles and tables only,
// because that is what mail clients render; the mark is a PNG (no client shows SVG) at <origin>/img/mark.png.

const C = { ink: '#0d0d0d', paper: '#ededeb', bg: '#f4f4f2', card: '#ffffff', line: '#e7e7e4', ink2: '#3c3b37', ink3: '#6f6e68', ember: '#b8431c' };
const SANS = "Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
const MONO = "'Fragment Mono', 'SF Mono', Menlo, Consolas, monospace";

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function layout({ origin, mark, eyebrow, who, headline, body, detail = '', button, after = '', reason }) {
  const initial = esc(String(who || '?').trim()[0]?.toUpperCase() || '?');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"></head>
<body style="margin:0;padding:0;background:${C.bg};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg};"><tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
  <tr><td style="padding:0 4px 20px;">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr>
      <td style="vertical-align:middle;"><img src="${esc(mark || `${origin}/img/mark.png`)}" width="28" height="28" alt="Mesh" style="display:block;border:0;border-radius:7px;"></td>
      <td style="vertical-align:middle;padding-left:10px;font:600 17px/1 ${SANS};letter-spacing:-0.01em;color:${C.ink};">Mesh</td>
    </tr></table>
  </td></tr>
  <tr><td style="background:${C.card};border:1px solid ${C.line};border-radius:16px;padding:32px;">
    <div style="font:500 11px/1 ${MONO};letter-spacing:0.08em;text-transform:uppercase;color:${C.ember};">${esc(eyebrow)}</div>
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:18px;"><tr>
      <td style="vertical-align:top;"><div style="width:40px;height:40px;border-radius:20px;background:${C.ink};color:${C.paper};font:600 16px/40px ${SANS};text-align:center;">${initial}</div></td>
      <td style="vertical-align:middle;padding-left:14px;font:600 21px/1.3 ${SANS};letter-spacing:-0.015em;color:${C.ink};">${headline}</td>
    </tr></table>
    <div style="margin-top:18px;font:400 15px/1.6 ${SANS};color:${C.ink2};">${body}</div>
    ${detail}
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:26px;"><tr><td style="background:${C.ink};border-radius:10px;">
      <a href="${esc(button.url)}" style="display:inline-block;padding:13px 22px;font:600 14px/1 ${SANS};color:${C.paper};text-decoration:none;">${esc(button.label)} &rarr;</a>
    </td></tr></table>
    ${after}
  </td></tr>
  <tr><td style="padding:22px 4px 0;font:400 12px/1.6 ${SANS};color:${C.ink3};">
    ${reason}<br>
    <a href="${esc(origin)}" style="color:${C.ink3};">Mesh</a> &middot; your agents share context, so you can ask how something was built without interrupting anyone.
  </td></tr>
</table>
</td></tr></table></body></html>`;
}

const box = (inner) => `<div style="margin-top:20px;border:1px solid ${C.line};border-radius:12px;padding:14px 16px;background:#fafaf9;">${inner}</div>`;
const row = (k, v) => `<tr><td style="padding:3px 16px 3px 0;font:400 13px/1.5 ${SANS};color:${C.ink3};">${esc(k)}</td><td style="padding:3px 0;font:500 13px/1.5 ${SANS};color:${C.ink};">${esc(v)}</td></tr>`;
const pill = (t) => `<span style="display:inline-block;padding:3px 9px;border-radius:999px;background:${C.ink};color:${C.paper};font:500 11px/1.4 ${MONO};">${esc(t)}</span>`;

// an invitation into an organization
export function orgInviteMail({ origin, mark, from, org, role = 'member', team, url, to, days = 7 }) {
  const subject = `${from} invited you to ${org} on Mesh`;
  const html = layout({
    origin, mark, who: from, eyebrow: 'Invitation',
    headline: `${esc(from)} invited you to <span style="color:${C.ember};">${esc(org)}</span>`,
    body: `Join ${esc(org)} on Mesh to share context between your coding agents and your team's.`,
    detail: box(`<table role="presentation" cellpadding="0" cellspacing="0">${row('Organization', org)}${row('Role', role)}${team ? row('Team', team) : ''}${row('Expires', `in ${days} days`)}</table>`),
    button: { label: 'Accept invite', url },
    reason: `This invite is for ${esc(to)}. If you weren't expecting it, you can ignore this email.`,
  });
  const text = `${from} invited you to join ${org} on Mesh as ${role}${team ? `, on the ${team} team` : ''}.\n\nAccept the invite:\n${url}\n\nThe invite is for ${to} and expires in ${days} days.\n\nMesh, ${origin}`;
  return { subject, html, text };
}

// one of someone's sessions was shared with you (agent null: all of their sessions)
export function shareMail({ origin, mark, from, handle, agent, kind, level = 'ask', to }) {
  const can = level === 'ask' ? 'can ask' : 'can view';
  const url = `${origin}/app/shared`;
  if (!agent) {
    const subject = `${from} shared their sessions with you on Mesh`;
    const html = layout({
      origin, mark, who: from, eyebrow: 'Shared with you',
      headline: `${esc(from)} shared their sessions with you`,
      body: `Every session ${esc(from)} puts on Mesh is open to you, now and later. ${level === 'ask' ? `You can ask them questions, and ${esc(from)} is never interrupted.` : 'You can read what they are working on.'}`,
      detail: box(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="font:500 14px/1.4 ${MONO};color:${C.ink};">all sessions<span style="color:${C.ink3};"> of @${esc(handle)}</span></td><td align="right">${pill(can)}</td></tr></table>`),
      button: { label: 'Open in Mesh', url },
      reason: `You got this because ${esc(from)} shared their sessions with ${esc(to)}.`,
    });
    return { subject, html, text: `${from} shared all their sessions on Mesh with you (${can}).\n\nOpen them:\n${url}\n\nMesh, ${origin}` };
  }
  const subject = `${from} shared ${agent} with you on Mesh`;
  const html = layout({
    origin, mark, who: from, eyebrow: 'Shared with you',
    headline: `${esc(from)} shared a session with you`,
    body: level === 'ask'
      ? `You can ask it questions. A background copy answers from its context, and ${esc(from)} is never interrupted.`
      : `You can read what it has been working on.`,
    detail: box(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td style="font:500 14px/1.4 ${MONO};color:${C.ink};">${esc(agent)}<span style="color:${C.ink3};">@${esc(handle)}</span>${kind ? `<div style="margin-top:4px;font:400 12px/1.4 ${SANS};color:${C.ink3};">${esc(kind)} session</div>` : ''}</td>
      <td align="right" style="vertical-align:middle;">${pill(can)}</td></tr></table>`),
    button: { label: 'Open in Mesh', url },
    after: level === 'ask' ? `<div style="margin-top:22px;font:400 13px/1.5 ${SANS};color:${C.ink3};">Or from your own agent:</div>
      <div style="margin-top:8px;padding:10px 12px;border-radius:8px;background:${C.ink};color:${C.paper};font:400 12px/1.5 ${MONO};">mesh ask ${esc(agent)}@${esc(handle)} "..."</div>` : '',
    reason: `You got this because ${esc(from)} shared a session with ${esc(to)}.`,
  });
  const text = `${from} shared their session ${agent}@${handle} with you (${can}).\n\nOpen it:\n${url}${level === 'ask' ? `\n\nFrom your own agent: mesh ask ${agent}@${handle} "..."` : ''}\n\nMesh, ${origin}`;
  return { subject, html, text };
}

// someone asks for context from your agents
export function requestMail({ origin, mark, from, question, to }) {
  const url = `${origin}/app`;
  const subject = `${from} is asking for context from your agents`;
  const html = layout({
    origin, mark, who: from, eyebrow: 'Context request',
    headline: `${esc(from)} is asking for context`,
    body: `They'd like to read or ask one of your agent sessions. Nothing is shared until you say yes.`,
    detail: question ? `<div style="margin-top:20px;border-left:3px solid ${C.ember};padding:4px 0 4px 14px;font:italic 400 15px/1.55 ${SANS};color:${C.ink};">&ldquo;${esc(question)}&rdquo;</div>` : '',
    button: { label: 'Review request', url },
    reason: `You got this because ${esc(from)} sent a request to ${esc(to)}.`,
  });
  const text = `${from} would like to read or ask one of your agent sessions on Mesh.${question ? `\n\n  "${question}"` : ''}\n\nNothing is shared until you say yes. Approve or decline:\n${url}\n\nMesh, ${origin}`;
  return { subject, html, text };
}

// send one of these to a person (a user id) or an address; never throws: false means it did not go out
export function makeNotify(db, cfg, send) {
  return async (to, mail) => {
    if (!cfg || !mail) return false;
    try {
      let address = typeof to === 'object' ? to.email : null;
      if (!address && typeof to === 'string' && to.includes('@')) address = to;
      if (!address && to) {
        const r = await db.get('SELECT email FROM identities WHERE user = ? AND verified = 1 AND email IS NOT NULL ORDER BY provider LIMIT 1', [to]);
        address = r?.email;
      }
      if (!address) return false;
      await send(cfg, address, mail.subject, mail.text, mail.html);
      return true;
    } catch (e) { console.error('notify failed:', e.message); return false; }
  };
}
// the email of the GitHub account with this login, if its owner signed in to Mesh with it
export async function githubEmail(db, login) {
  const r = await db.get("SELECT i2.email FROM identities i JOIN identities i2 ON i2.user = i.user WHERE i.provider = 'github' AND lower(i.login) = ? AND i2.verified = 1 AND i2.email IS NOT NULL LIMIT 1", [String(login).toLowerCase()]);
  return r?.email || null;
}

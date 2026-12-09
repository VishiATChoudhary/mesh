// One local HTTP server standing in for GitHub (authorize, token, API) and Google (authorize, token, userinfo).
// Tests choose who signs in with setUser, including whether their email is verified. Its authorize pages let a browser
// pick one of a few made-up people, so a hub can be tried locally without real OAuth apps:
//   node test/fake-oauth.mjs --serve            (prints its URL), then
//   MESH_DEV_PROVIDERS=<that url> node hub.mjs  (the hub signs in through it)
import http from 'node:http';
import { fileURLToPath } from 'node:url';

// made-up people for local sign-in; the same email on both providers, so signing in with either is one account
export const PEOPLE = {
  ada: { name: 'Ada Lovelace', email: 'ada@analytical.test', id: 1001 },
  grace: { name: 'Grace Hopper', email: 'grace@analytical.test', id: 1002 },
  linus: { name: 'Linus Park', email: 'linus@elsewhere.test', id: 1003 },
};
const asGithub = (h) => ({ id: PEOPLE[h].id, login: h, name: PEOPLE[h].name, emails: [{ email: PEOPLE[h].email, primary: true, verified: true }] });
const asGoogle = (h) => ({ sub: `g-${PEOPLE[h].id}`, email: PEOPLE[h].email, email_verified: true, name: PEOPLE[h].name });

// the provider config a hub takes, pointed at a fake at url
export const providersFor = (url) => ({
  github: { id: 'gh-id', secret: 'gh-secret', authorize: `${url}/github/authorize`, token: `${url}/github/token`, api: `${url}/github/api` },
  google: { id: 'g-id', secret: 'g-secret', authorize: `${url}/google/authorize`, token: `${url}/google/token`, userinfo: `${url}/google/userinfo` },
});

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function startFake({ users = {}, port = 0 } = {}) {
  let cur = { ...users };
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    let body = '';
    for await (const c of req) body += c;
    const send = (code, v) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
    const form = Object.fromEntries(new URLSearchParams(body));
    const authorize = /^\/(github|google)\/authorize$/.exec(u.pathname);
    if (authorize) {
      const provider = authorize[1], who = u.searchParams.get('as'), redirect = u.searchParams.get('redirect_uri') || '';
      if (who && Object.hasOwn(PEOPLE, who) && /^https?:\/\//.test(redirect)) {
        cur = { ...cur, [provider]: provider === 'github' ? asGithub(who) : asGoogle(who) };
        const back = new URL(redirect);
        back.searchParams.set('code', `code-${provider}`);
        back.searchParams.set('state', u.searchParams.get('state') || '');
        res.writeHead(302, { location: String(back) });
        return res.end();
      }
      const link = (h) => { const x = new URL(u); x.searchParams.set('as', h); return `${x.pathname}${x.search}`; };
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><meta charset="utf-8"><title>Fake ${provider} sign-in</title>
<body style="font:15px/1.6 system-ui;max-width:420px;margin:12vh auto;padding:0 20px"><h1 style="font-weight:500">Fake ${provider}</h1>
<p>Local development only. Sign in as:</p><ul>${Object.entries(PEOPLE).map(([h, p]) => `<li><a href="${esc(link(h))}">${esc(p.name)}</a> (${h}, ${esc(p.email)})</li>`).join('')}</ul></body>`);
    }
    if (u.pathname === '/github/token') {
      calls.push({ provider: 'github', ...form });
      return form.code === 'code-github' && cur.github ? send(200, { access_token: 'gh-access' }) : send(200, { error: 'bad_verification_code' });
    }
    if (u.pathname === '/google/token') {
      calls.push({ provider: 'google', ...form });
      return form.code === 'code-google' && form.code_verifier && cur.google ? send(200, { access_token: 'g-access' }) : send(400, { error: 'invalid_grant' });
    }
    const bearer = String(req.headers.authorization || '');
    if (u.pathname === '/github/api/user') {
      if (bearer !== 'Bearer gh-access') return send(401, {});
      const g = cur.github;
      return send(200, { id: g.id, login: g.login, name: g.name, avatar_url: g.avatar, email: null });
    }
    if (u.pathname === '/github/api/user/emails') return bearer === 'Bearer gh-access' ? send(200, cur.github.emails || []) : send(401, {});
    if (u.pathname === '/google/userinfo') {
      if (bearer !== 'Bearer g-access') return send(401, {});
      const g = cur.google;
      return send(200, { sub: g.sub, email: g.email, email_verified: g.email_verified, name: g.name, picture: g.picture });
    }
    send(404, {});
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url, calls,
    setUser: (u) => { cur = { ...cur, ...u }; },
    providers: providersFor(url),
    close: async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv.includes('--serve')) {
  const fake = await startFake({ port: Number(process.env.FAKE_OAUTH_PORT || 8791) });
  console.log(`fake GitHub and Google on ${fake.url}`);
  console.log(`start a hub against it: MESH_DEV_PROVIDERS=${fake.url} node hub.mjs`);
}

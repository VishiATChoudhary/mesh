// One local HTTP server standing in for GitHub (authorize, token, API) and Google (authorize, token, userinfo).
// Tests choose who signs in with setUser, including whether their email is verified.
import http from 'node:http';

export async function startFake({ users = {} } = {}) {
  let cur = { ...users };
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    let body = '';
    for await (const c of req) body += c;
    const send = (code, v) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
    const form = Object.fromEntries(new URLSearchParams(body));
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
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url, calls,
    setUser: (u) => { cur = { ...cur, ...u }; },
    // the provider config a hub takes, pointed at this fake
    providers: {
      github: { id: 'gh-id', secret: 'gh-secret', authorize: `${url}/github/authorize`, token: `${url}/github/token`, api: `${url}/github/api` },
      google: { id: 'g-id', secret: 'g-secret', authorize: `${url}/google/authorize`, token: `${url}/google/token`, userinfo: `${url}/google/userinfo` },
    },
    close: async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); },
  };
}

// boat.dev sandboxes (https://docs.boat.dev/api/v1), behind the few calls `mesh cloud` needs:
// create, get, wait, exec, upload, download, write, sshKey, stop, resume, extend, remove.
// Another provider is another file with the same functions.
import fs from 'node:fs';

const READY = new Set(['ready', 'idle', 'running']);
const DEAD = new Set(['error', 'cancelled']);
const STARTING = new Set(['sandbox_starting', 'boat_starting', 'sandbox_restoring', 'sandbox_securing', 'no_ready_machine', 'ssh_host_key_unavailable']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const isReady = (sandbox) => READY.has(sandbox?.state);
export const isStopped = (sandbox) => ['archived', 'archiving'].includes(sandbox?.state);

export function boat(key, { base = process.env.BOAT_API_URL || 'https://boat.dev/api/v1', pollMs = 1500 } = {}) {
  const root = base.replace(/\/$/, '');

  async function api(method, route, body, { timeout = 90_000 } = {}) {
    let res;
    try {
      res = await fetch(`${root}${route}`, {
        method,
        headers: { authorization: `Bearer ${key}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeout),
      });
    } catch (e) { throw new Error(`Cannot reach boat at ${root}: ${e.cause?.message || e.message}`); }
    const text = await res.text();
    let json = {};
    try { json = JSON.parse(text); } catch {}
    if (!res.ok || json.ok === false) {
      const e = new Error(json.message || json.error?.message || `boat answered ${res.status}`);
      e.status = res.status;
      e.code = json.code || json.error?.code;
      throw e;
    }
    return json;
  }
  // calls that go to the machine answer "still starting" for a few seconds after a create or a resume
  async function patient(fn, tries = 6) {
    for (let i = 0; ; i++) {
      try { return await fn(); } catch (e) {
        if (i >= tries || !STARTING.has(e.code)) throw e;
        await sleep(pollMs * 2);
      }
    }
  }

  const self = {
    async create({ name, type = 'small', hours = 24, labels = {}, env } = {}) {
      const r = await api('POST', '/sandboxes', { name, type, ttlSeconds: hours ? Math.round(hours * 3600) : null, labels, ...(env && Object.keys(env).length ? { env } : {}) });
      return r.sandbox;
    },
    async get(id) { return (await api('GET', `/sandboxes/${id}`)).sandbox; },
    async list() { return (await api('GET', '/sandboxes?label=mesh=cloud')).sandboxes || []; },
    async wait(id, { timeout = 300_000 } = {}) {
      const until = Date.now() + timeout;
      for (;;) {
        const s = await self.get(id);
        if (isReady(s)) return s;
        if (DEAD.has(s.state)) throw new Error(`The cloud machine failed to start (${s.state}${s.error ? `: ${s.error}` : ''}).`);
        if (Date.now() > until) throw new Error(`The cloud machine is still ${s.state} after ${Math.round(timeout / 1000)} s.`);
        await sleep(pollMs);
      }
    },
    // { code, stdout, stderr }; a command that fails is an answer, not an error (see run)
    async exec(id, command, { user, stdin, timeout = 120 } = {}) {
      const r = await patient(() => api('POST', `/sandboxes/${id}/commands`, { command, timeoutSeconds: timeout, ...(user ? { user } : {}), ...(stdin != null ? { stdin } : {}) }, { timeout: (timeout + 90) * 1000 }));
      return { code: r.timedOut ? 124 : r.exitCode, stdout: r.stdout || '', stderr: r.stderr || '' };
    },
    async run(id, command, opts) {
      const r = await self.exec(id, command, opts);
      if (r.code !== 0) throw new Error(`On the cloud machine, a step failed (exit ${r.code}):\n${(r.stderr || r.stdout).trim().split('\n').slice(-12).join('\n')}`);
      return r.stdout;
    },
    async upload(id, file, remote) {
      const { url } = await patient(() => api('POST', `/sandboxes/${id}/files/upload-url`, { path: remote, ttlSeconds: 3600 }));
      const res = await fetch(url, { method: 'PUT', body: await fs.openAsBlob(file), duplex: 'half' });
      if (!res.ok) throw new Error(`Upload to the cloud machine failed (${res.status}).`);
    },
    async download(id, remote, file) {
      const { url } = await api('POST', `/sandboxes/${id}/files/download-url`, { path: remote });
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Download from the cloud machine failed (${res.status}).`);
      fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    },
    // authorizes a public key; answers where to connect and the host key to pin (both change at every resume)
    async sshKey(id, publicKey) {
      const r = await patient(() => api('POST', `/sandboxes/${id}/sshkey`, { key: publicKey }));
      const [host, port] = r.sshEndpoint ? [r.sshEndpoint.replace(/:\d+$/, ''), Number(r.sshEndpoint.split(':').pop())] : [r.machineIp, 22];
      return { host, port, user: r.sshUser || 'user', hostKey: r.hostKey };
    },
    async stop(id) { await api('POST', `/sandboxes/${id}/stop`); },
    async resume(id) { await api('POST', `/sandboxes/${id}/resume`); return self.wait(id); },
    async extend(id, hours) { await api('PATCH', `/sandboxes/${id}`, { ttlSeconds: hours ? Math.round(hours * 3600) : null }); },
    async remove(id) { await api('DELETE', `/sandboxes/${id}`); },
  };
  return self;
}

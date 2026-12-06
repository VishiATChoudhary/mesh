// The console is one page with its script inline: make sure that script parses, and the page and state load.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.MESH_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-ui-'));
const { serve } = await import('../ui.mjs');

test('the console page loads and its script parses', async () => {
  const server = await serve(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const html = await (await fetch(base)).text();
    const js = /<script>([\s\S]*)<\/script>/.exec(html)[1];
    assert.doesNotThrow(() => new Function(js));
    const state = await (await fetch(`${base}/api/state`)).json();
    assert.equal(state.me, null, 'not on a team yet');
    const refused = await fetch(`${base}/api/off`, { method: 'POST', body: '{}' });
    assert.equal(refused.status, 403, 'changes need the console header');
  } finally { server.close(); }
});

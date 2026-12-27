// Offline checks for the fetch wrapper. No game, media or network is needed.
import assert from 'node:assert/strict';
import test from 'node:test';

const models = 'https://what-the-water-keeps.vercel.app/assets/models/';
const tables = [
  'orchard/oldest_limbs', 'orchard/limb_ends', 'orchard/lobes', 'sea/reef_try',
  'town/clock_movement', 'town/hour_ring',
  'theatre/beech_sprays', 'theatre/mound', 'theatre/tree_chandelier',
  'theatre/parterre_points', 'theatre/chair_points',
  'snow/oldest_snow', 'snow/bridge', 'snow/cliff', 'snow/birch', 'snow/plain',
].map(name => models + name + '.json');

async function setup(t, reply) {
  const calls = [], waits = [], ahead = [];
  globalThis.location = new URL('https://example.org/AI-Games/water-keeps/');
  globalThis.window = {
    fetch: async (input, init) => {
      calls.push(input);
      return reply(calls.length, input, init);
    },
    __first: { take(url) { ahead.push(url); } },
  };
  t.after(() => { delete globalThis.window; delete globalThis.location; });
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { waits.push(ms); queueMicrotask(fn); });
  const { missed } = await import('../water-keeps/src/engine/net.js?' + encodeURIComponent(t.name));
  return { calls, waits, ahead, missed, fetch: window.fetch };
}

test('all hosted model tables keep retries without probing the opening cache', async t => {
  const s = await setup(t, n => n % 2 ? new Response(null, { status: 503 }) : Response.json({ ok: true }));
  for (const url of tables) {
    assert.deepEqual(await (await s.fetch(url)).json(), { ok: true });
  }
  assert.deepEqual(s.calls, tables.flatMap(url => [url, url]));
  assert.deepEqual(s.waits, tables.map(() => 700));
  assert.deepEqual(s.ahead, []);
  assert.deepEqual(s.missed, []);
});

test('a network failure and a truncated response retry the whole file', async t => {
  const s = await setup(t, n => {
    if (n === 1) throw new TypeError('offline');
    if (n === 2) return new Response(new ReadableStream({ start(c) { c.error(new TypeError('short')); } }));
    return Response.json({ complete: true });
  });
  const url = new URL(tables[0]);
  assert.deepEqual(await (await s.fetch(url)).json(), { complete: true });
  assert.deepEqual(s.calls, [url, url, url]);
  assert.deepEqual(s.waits, [700, 2200]);
  assert.deepEqual(s.missed, []);
});

test('exhausted retries return the final status and record the path once', async t => {
  const s = await setup(t, () => new Response(null, { status: 429 }));
  const request = new Request(tables[1]);
  for (let i = 0; i < 2; i++) assert.equal((await s.fetch(request)).status, 429);
  assert.deepEqual(s.waits, [700, 2200, 700, 2200]);
  assert.deepEqual(s.missed, [new URL(request.url).pathname]);
});

test('missing files, other origins, unlisted URLs and writes get no extra retries', async t => {
  const s = await setup(t, n => new Response(null, { status: n === 1 ? 404 : 503 }));
  const url = tables[0];
  assert.equal((await s.fetch(url)).status, 404);
  for (const other of [url.replace('.app/', '.app.example.org/'), url + '?other',
                       models + 'orchard/oldest_crown.json', models + 'snow/cliff.glb']) {
    assert.equal((await s.fetch(other)).status, 503);
  }
  assert.equal((await s.fetch(url, { method: 'POST' })).status, 503);
  assert.equal((await s.fetch(new Request(url, { method: 'HEAD' }))).status, 503);
  assert.deepEqual(s.waits, []);
  assert.deepEqual(s.missed, []);
});

test('bundled files still use the opening cache and same-origin retries', async t => {
  const s = await setup(t, n => n === 1 ? new Response(null, { status: 408 }) : Response.json({ local: true }));
  const local = 'assets/models/orchard/oldest_crown.json';
  assert.deepEqual(await (await s.fetch(local)).json(), { local: true });
  assert.deepEqual(s.ahead, [new URL(local, location).href]);
  assert.deepEqual(s.calls, [local, local]);
  assert.deepEqual(s.waits, [700]);
});

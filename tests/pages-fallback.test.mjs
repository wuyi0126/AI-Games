// Node 24. Exercise the two Pages adapters, never boot a game or a real peer.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import test, { afterEach } from 'node:test';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const unexpected = [];
let respond;
globalThis.fetch = async (url, init = {}) => {
  const method = init.method ?? 'GET';
  if (respond && url === 'https://cozybakery.vercel.app/api/ice' && method === 'GET' && init.body == null)
    return respond(init);
  unexpected.push(method);
  throw new Error('Network disabled');
};
globalThis.WebSocket = class {
  constructor() { unexpected.push('socket'); throw new Error('Network disabled'); }
};
afterEach(() => {
  respond = undefined;
  assert.deepEqual(unexpected.splice(0), []);
});

const { createLocalBoard } = await import('../starry-nightrider/assets/local-board.js');
const {
  loadRoomConfig, RoomSetup, roomOptions, roomStatus, bindRoomActions, inviteLink,
} = await import('../cozy-bakery/assets/room-config.js');

class Element extends EventTarget {
  children = [];
  classes = new Set();
  classList = {
    contains: key => this.classes.has(key),
    add: (...keys) => keys.forEach(key => this.classes.add(key)),
    remove: (...keys) => keys.forEach(key => this.classes.delete(key)),
    toggle: (key, on) => on ? this.classes.add(key) : this.classes.delete(key),
  };
  set textContent(value) { this.text = value; this.children = []; }
  get textContent() { return this.text ?? ''; }
  appendChild(el) { this.children.push(el); return el; }
  append(...els) { this.children.push(...els); }
  click() { this.dispatchEvent(new Event('click')); }
}

function rider(t, raw = null, fail = '') {
  const html = read('starry-nightrider/index.html');
  const ids = [...html.matchAll(/id="(board[\w-]*)"/g)];
  const els = Object.fromEntries(ids.map(([, id]) => [id, new Element()]));
  els.board.classList.add('hidden');
  const keys = [], tops = [], actions = [];
  globalThis.document = { getElementById: id => els[id], createElement: () => new Element() };
  globalThis.localStorage = {
    getItem(key) {
      keys.push(key);
      if (fail === 'read') throw new Error('Storage disabled');
      return raw;
    },
    setItem(key, value) {
      keys.push(key);
      if (fail === 'write') throw new Error('Storage full');
      raw = value;
    },
  };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.localStorage;
    assert.deepEqual([...new Set(keys)], ['ai-games:starry-nightrider:scores:v1']);
  });
  const board = createLocalBoard({
    onTop: score => tops.push(score),
    onAgain: () => actions.push('again'),
    onResume: () => { actions.push('resume'); board.close(); },
  });
  const el = name => els['board-' + name];
  return { board, el, tops, keys, actions, stored: () => JSON.parse(raw) };
}

test('empty board, finish, continue, ride again and tied scores stay local', t => {
  const { board, el, tops, actions, stored } = rider(t);
  assert.equal(tops[0], 0);
  board.show('view');
  assert.ok(board.open);
  assert.match(el('msg').textContent, /this browser/i);
  assert.ok(!el('empty').classList.contains('hidden'));
  el('back').click();
  assert.ok(!board.open);
  board.start();
  board.show('finish', 321.7);
  assert.equal(el('score').textContent, '321');
  el('back').click();
  board.show('finish', 432);
  board.show('finish', 123);
  assert.deepEqual(stored(), [432]);
  el('again').click();
  assert.deepEqual(actions, ['resume', 'again']);
  assert.ok(!board.open);
  board.start();
  board.show('finish', 432);
  assert.deepEqual(stored(), [432, 432]);
  assert.equal(tops.at(-1), 432);
  assert.deepEqual(el('list').children.map(row => row.children.find(n => n.className === 'pts').textContent),
    ['432', '432']);
});

test('only the 25 best valid scores survive reload and invalid data', t => {
  const old = [false, '9000', null, {}, -2, 1.5, 0, Number.MAX_SAFE_INTEGER + 1,
    ...Array.from({ length: 30 }, (_, i) => i + 1)];
  const { board, el, tops, stored } = rider(t, JSON.stringify(old));
  assert.equal(tops[0], 30);
  board.show('view');
  assert.equal(el('list').children.length, 25);
  board.start();
  board.show('finish', 31);
  assert.deepEqual(stored(), Array.from({ length: 25 }, (_, i) => 31 - i));
});

test('malformed local scores can be replaced after a valid ride', t => {
  const { board, tops, stored } = rider(t, '{');
  assert.equal(tops[0], 0);
  for (const value of [0, -1, '9900', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    board.start();
    board.show('finish', value);
    assert.equal(tops.at(-1), 0);
  }
  board.start();
  board.show('finish', 8);
  assert.deepEqual(stored(), [8]);
});

for (const fail of ['read', 'write']) {
  test('a storage ' + fail + ' failure leaves a playable in-memory board', t => {
    const { board, el, keys, stored, tops } = rider(t, '[4]', fail);
    board.start();
    board.show('finish', 9);
    const attempts = keys.length;
    board.start();
    board.show('finish', 6);
    board.show('view');
    assert.match(el('msg').textContent, /this page.*reload/i);
    assert.equal(tops.at(-1), 9);
    assert.equal(keys.length, attempts);
    assert.deepEqual(stored(), [4]);
  });
}

// Verify the deployed entry points by reading text. Don't evaluate the bundles.
function bundle(game) {
  const html = read(game + '/index.html');
  const src = html.match(/src="\/AI-Games\/([\w-]+\/assets\/index-[\w-]+\.js)(?:\?[^"]*)?"/);
  assert.ok(src?.[1].startsWith(game + '/'), 'game module missing');
  return read(src[1]);
}

test('the ride uses the local board and has no submission or old score reporting path', () => {
  const game = bundle('starry-nightrider');
  for (const call of ['import{createLocalBoard as Rl}from"./local-board.js"', 'Dd=Rl({',
    'Dd.start()', 'Dd.show(`finish`,Q.banked)', 'Dd.show(`view`)']) assert.ok(game.includes(call), call);
  assert.ok(!/\/api\/(?:leaderboard|presence)|ride_finish|score_posted|\.report\(Q\.banked\)|nightrider-handle/.test(game));
  assert.doesNotMatch(read('starry-nightrider/index.html'), /id="board-(?:post|handle|form)"/);
});

const direct = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: 'stun:stun.cloudflare.com:3478' },
];
const relay = { urls: 'turn:fixture.invalid:3478', username: 'fixture', credential: 'simulated' };

test('only explicit consent may request a relay and the request is anonymous', async () => {
  const calls = [];
  respond = init => { calls.push(init); return Response.json({ iceServers: [relay] }); };
  for (const optIn of [undefined, false, 'true', 1, {}]) {
    assert.deepEqual(await loadRoomConfig(optIn), { iceServers: direct, relay: false });
  }
  await loadRoomConfig(true, AbortSignal.abort());
  assert.equal(calls.length, 0);
  const config = await loadRoomConfig(true);
  assert.equal(calls.length, 1);
  const [{ credentials, redirect, referrerPolicy, cache, headers }] = calls;
  assert.deepEqual([credentials, redirect, referrerPolicy, cache], ['omit', 'error', 'no-referrer', 'no-store']);
  assert.deepEqual([...new Headers(headers)], []);
  assert.equal(config.relay, true);
  assert.deepEqual(config.iceServers, [...direct, relay]);
});

test('failed or invalid relay responses keep the built-in STUN servers', async () => {
  for (const reply of [
    () => { throw new TypeError('mock CORS rejection'); },
    () => new Response(null, { status: 503 }),
    () => new Response('{'),
    () => Response.json({ iceServers: {} }),
    () => Response.json({ iceServers: [{ ...relay, urls: [
      'turn:[::1::]', 'turn:127.1', 'turn:fixture.invalid:65536', 'turn:fixture.invalid?other=value',
    ] }] }),
    () => Response.json({ iceServers: [null, {}, { urls: 'turn:fixture.invalid' },
      { ...relay, urls: 'https://fixture.invalid/' }, { ...relay, urls: 'turn:bad@fixture.invalid' }] }),
  ]) {
    respond = reply;
    assert.deepEqual(await loadRoomConfig(true), { iceServers: direct, relay: false });
  }
});

test('a stalled relay lookup is aborted at 2.5 seconds', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let signal;
  respond = init => new Promise((_, reject) => {
    signal = init.signal;
    signal.addEventListener('abort', () => reject(signal.reason));
  });
  const pending = loadRoomConfig(true);
  t.mock.timers.tick(2499);
  assert.ok(!signal.aborted);
  t.mock.timers.tick(1);
  assert.ok(signal.aborted);
  assert.deepEqual(await pending, { iceServers: direct, relay: false });
});

test('invite links keep the Pages game path without carrying unrelated URL data', () => {
  const page = new URL('https://example.invalid/AI-Games/cozy-bakery/?example=1#test');
  assert.equal(inviteLink('ABCDE', page), 'https://example.invalid/AI-Games/cozy-bakery/?room=ABCDE');
});

function roomFixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(crypto, 'getRandomValues', bytes => bytes.fill(0));
  const peers = [];
  class Peer extends EventEmitter {
    constructor(...args) {
      super();
      this.id = args.length === 2 ? args[0] : null;
      this.config = args.at(-1).config;
      peers.push(this);
    }
    connect(id, options) { return { id, options }; }
    destroy() { this.destroyed = true; }
  }
  class Room extends RoomSetup {
    conns = [];
    lib() { return Peer; }
    set(status) { this.status = status; }
    wire(connection) { this.conns.push(connection); }
    fail(error) { this.close(true); this.error = error.type; this.set('error'); }
    close(internal) {
      this.cancelSetup();
      this.peer?.destroy();
      this.peer = null;
      if (!internal) this.set('off');
    }
  }
  return { room: new Room(), peers };
}

test('default hosting and invite joins use direct peers without requesting a relay', async t => {
  const { room } = roomFixture(t);
  await room.open();
  const host = room.peer;
  assert.equal(host.id, 'cozybakery1-AAAAA');
  assert.deepEqual(host.config, { iceServers: direct });
  host.emit('open');
  assert.equal(room.status, 'waiting');
  assert.match(roomStatus(room), /Direct connections only/);
  host.emit('connection', 'guest');
  assert.deepEqual(room.conns, ['guest']);
  await room.join('ABCDE');
  assert.ok(host.destroyed);
  assert.deepEqual(room.peer.config, { iceServers: direct });
  room.peer.emit('open');
  assert.equal(room.status, 'joining');
  assert.deepEqual(room.conns.at(-1), {
    id: 'cozybakery1-ABCDE', options: { reliable: true, serialization: 'json' },
  });
  assert.match(roomStatus(room), /Play locally/);
});

test('a room code conflict reuses one optional lookup and ignores stale events', async t => {
  const { room, peers } = roomFixture(t);
  let reads = 0;
  respond = () => { reads++; return Response.json({ iceServers: [relay] }); };
  await room.open(true);
  peers[0].emit('error', { type: 'unavailable-id' });
  peers[0].emit('open');
  assert.ok(peers[0].destroyed);
  assert.equal(room.status, 'opening');
  assert.equal(reads, 1);
  assert.deepEqual(peers[1].config, { iceServers: [...direct, relay] });
  peers[1].emit('open');
  assert.equal(room.status, 'waiting');
  assert.doesNotMatch(roomStatus(room), /simulated|fixture|Direct connections only/);
});

test('guests supply a fresh local ID so cancellation cannot leave an ID lookup pending', async t => {
  const { room } = roomFixture(t);
  let next = 0;
  crypto.getRandomValues.mock.mockImplementation(bytes => bytes.fill(++next));
  await room.join('ABCDE');
  const old = room.peer;
  assert.match(old.id, /^guest-[a-f0-9]{32}$/);
  room.close();
  old.emit('open');
  assert.ok(old.destroyed);
  assert.equal(room.status, 'off');
  assert.equal(room.conns.length, 0);
  await room.join('ABCDE');
  assert.notEqual(room.peer.id, old.id);
  room.close();
});

function channels(role) {
  const events = [];
  const room = Object.assign(new RoomSetup(), {
    role, peer: {}, conns: [], status: role === 'guest' ? 'joining' : 'waiting',
    h: { open: seat => events.push(['admitted', seat]), data: msg => events.push(['data', msg.t]) },
    seatOf(channel) { return role === 'guest' ? 0 : this.conns.indexOf(channel) + 1; },
    touch() {},
    set(status) { this.status = status; },
    fail(error) { this.peer = null; this.conns = []; this.status = 'error'; this.error = error.type; },
    drop(channel) { this.conns = this.conns.filter(c => c !== channel); },
  });
  function connect() {
    const channel = Object.assign(new EventEmitter(), {
      send: msg => events.push(['send', msg.t]),
      close() { this.closed = true; this.emit('close'); },
    });
    room.wire(channel);
    return channel;
  }
  return { room, events, connect };
}

test('a full room or an early disconnect keeps the guest out of the game', () => {
  for (const reason of ['full', 'close', 'error']) {
    const { room, events, connect } = channels('guest');
    const channel = connect();
    channel.emit('open');
    assert.equal(room.status, 'joining');
    if (reason === 'full') channel.emit('data', { t: 'full' });
    else channel.emit(reason);
    channel.emit('data', { t: 'hb' });
    assert.deepEqual(events, []);
    assert.equal(room.error, reason === 'full' ? 'full' : 'webrtc');
    assert.match(roomStatus(room), /Play locally/);
  }
});

test('settings or a heartbeat admit a guest once and preserve the first message', () => {
  for (const type of ['c', 'hb']) {
    const { room, events, connect } = channels('guest');
    const channel = connect();
    channel.emit('open');
    channel.emit('data', null);
    assert.equal(room.status, 'joining');
    channel.emit('data', { t: type });
    channel.emit('data', { t: 'hb' });
    assert.equal(room.status, 'on');
    assert.deepEqual(events, type === 'c' ? [['admitted', 0], ['data', 'c']] : [['admitted', 0]]);
  }
});

test('the host counts simultaneous guests at open and ignores late events', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { room, events, connect } = channels('host');
  const [one, two, three, four, stale] = Array.from({ length: 5 }, connect);
  for (const channel of [one, one, two, three, four]) channel.emit('open');
  one.emit('data', { t: 'full' });
  assert.equal(room.status, 'on');
  assert.deepEqual(room.conns, [one, two, three]);
  assert.deepEqual(events, [['admitted', 1], ['admitted', 2], ['admitted', 3], ['send', 'full']]);
  t.mock.timers.tick(400);
  assert.ok(four.closed);
  room.peer = {};
  room.conns = [];
  stale.emit('open');
  assert.equal(room.conns.length, 0);
});

test('both roles fall back visibly without exposing upstream errors', async t => {
  const { room } = roomFixture(t);
  respond = () => { throw new TypeError('private fixture'); };
  for (const start of [() => room.open(true), () => room.join('ABCDE', true)]) {
    await start();
    assert.deepEqual(room.peer.config, { iceServers: direct });
    assert.match(roomStatus(room), /Relay unavailable.*Direct connections only/);
    room.peer.emit('open');
    assert.match(roomStatus(room), /Relay unavailable.*Direct connections only/);
    assert.doesNotMatch(roomStatus(room), /private fixture/);
  }
});

test('returning to local play cancels the current relay request and its opening timer', async t => {
  const { room, peers } = roomFixture(t);
  let signal;
  respond = init => { signal = init.signal; return new Promise(() => {}); };
  const pending = room.join('ABCDE', true);
  await Promise.resolve();
  assert.match(roomStatus(room), /Play locally/);
  room.close();
  assert.ok(signal.aborted);
  await pending;
  t.mock.timers.tick(20001);
  assert.equal(room.status, 'off');
  assert.equal(peers.length, 0);
});

test('a superseded library load cannot reopen an old room or request a relay', async t => {
  const { room, peers } = roomFixture(t);
  const waiting = Promise.withResolvers();
  t.mock.method(room, 'lib', () => waiting.promise, { times: 1 });
  const old = room.open(true);
  await room.join('ABCDE');
  waiting.resolve(room.lib());
  await old;
  assert.equal(peers.length, 1);
  assert.equal(room.code, 'ABCDE');
  assert.equal(room.role, 'guest');
});

test('an opening timeout can be followed by a new attempt', async t => {
  const { room } = roomFixture(t);
  await room.open();
  const old = room.peer;
  t.mock.timers.tick(20000);
  assert.equal(room.status, 'error');
  assert.ok(old.destroyed);
  assert.match(roomStatus(room), /Play locally/);
  await room.join('ABCDE');
  old.emit('open');
  assert.equal(room.status, 'opening');
  room.peer.emit('open');
  assert.equal(room.status, 'joining');
});

test('the lobby consumes opt-in once per action and lets players return to local play', () => {
  assert.match(roomOptions, /type="checkbox" class="relay"/);
  assert.doesNotMatch(roomOptions, /\bchecked\b/);
  const actions = [];
  const relayBox = new Element(), host = new Element(), local = new Element(), form = new Element();
  form.elements = { code: new Element() };
  const buttons = { '.relay': relayBox, '.mk': host, '.local': local, '.join': form };
  bindRoomActions({
    liveEl: { querySelector: key => buttons[key], querySelectorAll: () => [] },
    on: {
      host: optIn => actions.push(['host', optIn]),
      join: (code, optIn) => actions.push(['join', code, optIn]),
      leave: () => actions.push(['leave']),
    },
    openLobby: open => actions.push(['lobby', open]),
  });
  host.click();
  relayBox.checked = true;
  host.click();
  form.elements.code.value = 'a-bcde';
  form.elements.code.dispatchEvent(new Event('input'));
  form.dispatchEvent(new Event('submit'));
  relayBox.checked = true;
  form.dispatchEvent(new Event('submit'));
  assert.equal(relayBox.checked, false);
  local.click();
  assert.deepEqual(actions, [
    ['host', false], ['host', true], ['join', 'ABCDE', false], ['join', 'ABCDE', true],
    ['leave'], ['lobby', false],
  ]);
});

test('the bakery bundle routes the lobby, invitations and shared keyboard through the adapters', () => {
  const game = bundle('cozy-bakery');
  for (const call of ['from "./room-config.js"', 'extends RoomSetup', 'this.cancelSetup()',
    'inviteLink(e.code,location)', 'roomStatus(e)', 'bindRoomActions(this,i)',
    'Q.open(e)', 'Q.join(aC(e),t)', 'X.openLobby(!0),Q.join(c)', 'Q.close(),PC=e,X.setNet(Q,PC)',
    'this.since>16e3&&this.fail({type:`nat`})']) assert.ok(game.includes(call), call);
  assert.ok(!/\/api\/ice|console\.warn\(`net:/.test(game));
});

test('the debug view exposes only a room summary, never a peer or its settings', () => {
  const game = bundle('cozy-bakery');
  const getter = game.match(/get net\(\)\{return (.*?)\},get scale\(/);
  assert.equal(getter?.[1], '{status:Q.status,role:Q.role,count:Q.count,relay:!!Q.relay}');
});

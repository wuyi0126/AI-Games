// The mirror can run on the original direct connections without asking for a relay.
const directServers = () => [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: 'stun:stun.cloudflare.com:3478' }
];
const relayEndpoint = 'https://cozybakery.vercel.app/api/ice';
const peerPrefix = 'cozybakery1-';

function validUrl(url, authorized) {
  if (typeof url !== 'string' || /\s/.test(url)) return false;
  const parts = /^(stun|turns?):(\[[a-f0-9:.]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?(\?transport=(?:udp|tcp))?$/i.exec(url);
  if (!parts) return false;
  const [, scheme, host, port, transport] = parts;
  if (port && (+port < 1 || +port > 65535)) return false;
  if (scheme.toLowerCase() === 'stun' ? transport : !authorized) return false;
  if (!host.startsWith('[') && (host.length > 253 || host.split('.').some(
    label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)
  ))) return false;
  try {
    // Check IPv6 syntax and reject ambiguous numeric IPv4 forms without resolving DNS.
    const parsed = new URL('https://' + host);
    return host.startsWith('[') || parsed.hostname === host.toLowerCase();
  } catch {
    return false;
  }
}

function parseServer(server) {
  if (!server || typeof server !== 'object') return null;
  const { urls, username, credential, credentialType } = server;
  const authorized = (credentialType === undefined || credentialType === 'password') &&
    [username, credential].every(value =>
      typeof value === 'string' && value.trim() && !/[\x00-\x1f\x7f]/.test(value)
    );
  const valid = (Array.isArray(urls) ? urls : [urls]).filter(url => validUrl(url, authorized));
  if (!valid.length) return null;
  const result = { urls: Array.isArray(urls) ? valid : valid[0] };
  if (valid.some(url => /^turns?:/i.test(url))) Object.assign(result, { username, credential });
  return result;
}

export async function loadRoomConfig(allowRelay = false, signal) {
  const direct = { iceServers: directServers(), relay: false };
  if (allowRelay !== true || signal?.aborted) return direct;

  const request = new AbortController();
  const abort = () => request.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 2500);
  try {
    // Bound both the response and its body, including clients that ignore abort().
    const cancelled = new Promise(resolve =>
      request.signal.addEventListener('abort', () => resolve(null), { once: true })
    );
    const response = fetch(relayEndpoint, {
      method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer',
      redirect: 'error', cache: 'no-store', signal: request.signal
    }).then(r => r.ok && !request.signal.aborted ? r.json() : null);
    const body = await Promise.race([response, cancelled]);
    if (request.signal.aborted || !Array.isArray(body?.iceServers)) return direct;
    const servers = body.iceServers.map(parseServer).filter(Boolean);
    if (!servers.some(server => server.credential)) return direct;
    return { iceServers: direct.iceServers.concat(servers), relay: true };
  } catch {
    return direct;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

function newCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(5)), n => alphabet[n % 32]).join('');
}

// Without an ID, the bundled peer library can finish its ID lookup and start
// signaling even after the player has cancelled and destroyed the peer.
function guestId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return 'guest-' + Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
}

// The game owns active connections and their existing 16 s join / 7 s heartbeat rules.
// Only the attempt that started a library or relay request can create its peer.
export class RoomSetup {
  open(allowRelay = false) {
    return this.startRoom('host', '', allowRelay);
  }

  join(code, allowRelay = false) {
    return this.startRoom('guest', code, allowRelay);
  }

  cancelSetup() {
    this.setup?.abort();
    this.setup = null;
    clearTimeout(this.openTimer);
  }

  async startRoom(role, code, allowRelay) {
    this.close(true);
    this.role = role;
    this.code = code;
    this.relayRequested = allowRelay === true;
    this.relayPending = this.relayRequested;
    this.relay = false;
    const setup = this.setup = new AbortController();
    this.set('opening');
    this.openTimer = setTimeout(() => {
      if (!setup.signal.aborted && this.status === 'opening') this.fail({ type: 'network' });
    }, 20000);
    try {
      const Peer = await this.lib();
      if (setup.signal.aborted) return;
      const config = await loadRoomConfig(this.relayRequested, setup.signal);
      if (setup.signal.aborted) return;
      this.relay = config.relay;
      this.relayPending = false;
      if (this.relayRequested) this.h?.status?.(this);
      if (setup.signal.aborted) return;
      this.createPeer(Peer, { iceServers: config.iceServers }, 0);
    } catch {
      if (!setup.signal.aborted) this.fail({ type: 'network' });
    }
  }

  createPeer(Peer, config, retry) {
    const host = this.role === 'host';
    if (host) this.code = newCode();
    const id = host ? peerPrefix + this.code : guestId();
    const peer = this.peer = new Peer(id, { config });
    peer.on('open', () => {
      if (this.peer !== peer || this.status !== 'opening') return;
      this.cancelSetup();
      if (host) return this.set('waiting');
      this.set('joining');
      try {
        const connection = peer.connect(peerPrefix + this.code, {
          reliable: true, serialization: 'json'
        });
        if (this.peer === peer) this.wire(connection);
      } catch {
        if (this.peer === peer) this.fail({ type: 'webrtc' });
      }
    });
    peer.on('error', error => {
      if (this.peer !== peer) return;
      const type = error?.type;
      if (!host) {
        if (!this.on || type === 'peer-unavailable') this.fail(error);
        return;
      }
      // Retry conflicts within this one attempt and deadline, without another GET.
      if (type === 'unavailable-id' && this.status === 'opening' && retry < 4) {
        this.peer = null;
        try {
          peer.destroy();
          this.createPeer(Peer, config, retry + 1);
        } catch {
          this.fail({ type: 'network' });
        }
      } else if (type !== 'peer-unavailable' &&
          (!this.on || (type !== 'network' && type !== 'socket-closed'))) {
        this.fail(error);
      }
    });
    if (!host) return;
    peer.on('connection', connection => {
      if (this.peer === peer) this.wire(connection);
    });
    peer.on('disconnected', () => {
      if (this.peer !== peer || peer.destroyed) return;
      setTimeout(() => {
        if (this.peer !== peer || peer.destroyed || !peer.disconnected) return;
        try {
          peer.reconnect();
        } catch {
          if (!this.on) this.fail({ type: 'network' });
        }
      }, 1500);
    });
  }

  wire(connection) {
    const peer = this.peer;
    const guest = this.role === 'guest';
    if (guest) this.conns = [connection];
    const active = () => this.peer === peer && this.conns.includes(connection);
    const admit = () => {
      connection.lastRx = performance.now();
      const seat = this.seatOf(connection);
      this.touch(seat);
      this.set('on');
      this.h.open?.(seat);
    };
    connection.on('open', () => {
      if (this.peer !== peer || guest || active()) return;
      // Several guests can reach the data channel at the same time.
      if (this.conns.length >= 3) {
        connection.send({ t: 'full' });
        setTimeout(() => connection.close(), 400);
        return;
      }
      this.conns.push(connection);
      admit();
    });
    connection.on('data', message => {
      if (!active() || typeof message?.t !== 'string') return;
      // The host sends settings or a heartbeat to accepted guests, but opens
      // the same channel to turn away a fifth player. Keep the lobby visible.
      if (message.t === 'full') {
        if (guest && this.status === 'joining') this.fail({ type: 'full' });
        return;
      }
      connection.lastRx = performance.now();
      if (guest && this.status === 'joining') admit();
      if (message.t !== 'hb') this.h.data?.(message, this.seatOf(connection));
    });
    const closed = () => {
      if (!active()) return;
      if (guest && this.status === 'joining') this.fail({ type: 'webrtc' });
      else this.drop(connection);
    };
    connection.on('close', closed);
    connection.on('error', closed);
  }
}

export function inviteLink(code, location) {
  return location.origin + location.pathname + '?room=' + encodeURIComponent(code);
}

export const roomOptions =
  '<p>Direct connections may fail on restricted networks.</p>' +
  '<label><input type="checkbox" class="relay" autocomplete="off"> ' +
  'Request relay settings from the original site for this attempt</label>';

export function roomStatus(room) {
  const status = room.status;
  if (!['opening', 'waiting', 'joining', 'error', 'lost'].includes(status)) return '';
  let notice = '';
  if (status === 'opening' && room.relayPending) {
    notice = 'Trying the optional relay setup…';
  } else if (!room.relay && status !== 'lost') {
    notice = (room.relayRequested && !room.relayPending ? 'Relay unavailable. ' : '') +
      'Direct connections only. Some networks may block them.';
  }
  return (notice ? '<p class="stat" role="status">' + notice + '</p>' : '') +
    '<div class="acts"><button class="btn quiet local" type="button">Play locally</button></div>';
}

export function bindRoomActions(ui, link) {
  const live = ui.liveEl;
  const relay = live.querySelector('.relay');
  const consumeChoice = () => {
    const chosen = relay?.checked === true;
    if (relay) relay.checked = false;
    return chosen;
  };
  live.querySelector('.mk')?.addEventListener('click', () => ui.on.host(consumeChoice()));
  live.querySelector('.local')?.addEventListener('click', () => {
    ui.on.leave();
    ui.openLobby(false);
  });
  for (const button of live.querySelectorAll('.leave')) {
    button.addEventListener('click', () => ui.on.leave());
  }
  live.querySelector('.copy')?.addEventListener('click', event => {
    ui.on.shared?.('invite');
    navigator.clipboard?.writeText(link).then(
      () => { event.target.textContent = 'Link copied'; },
      () => { event.target.textContent = link; }
    );
  });
  const form = live.querySelector('.join');
  if (!form) return;
  const input = form.elements.code;
  input.addEventListener('input', () => {
    input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (input.value.length >= 4) ui.on.join(input.value, consumeChoice());
    else input.focus();
  });
}

// Webserver ohne Abhängigkeiten: statische Dateien, Räume, Live-Updates (SSE) und Hörproben.
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { GUESS_MS, Game, RuleError } from './game.js';
import { findTrack, loadSongs } from './lib.js';

const PORT = Number(process.env.PORT) || 3000;
const CLAIM_MS = 20_000;
const HOST_AWAY_MS = 60_000;
const MAX_ROOMS = 300;
const ROOM_IDLE_MS = 2 * 60 * 60 * 1000;

const previewFile = new URL('./data/previews.json', import.meta.url);
const previews = existsSync(previewFile) ? JSON.parse(readFileSync(previewFile, 'utf8')) : {};
const songs = loadSongs(new URL('./data/songs.txt', import.meta.url))
  .filter((s) => previews[s.key])
  .map((s) => ({ ...s, ...{ preview: previews[s.key].preview, link: previews[s.key].link } }));

// Ändert sich mit jeder neuen Fassung der Oberfläche. Offene Seiten merken daran, dass sie veraltet sind.
const VERSION = ['index.html', 'app.js', 'style.css']
  .reduce((h, f) => h.update(readFileSync(new URL(`./public/${f}`, import.meta.url))), createHash('sha256')).digest('hex').slice(0, 12);

const rooms = new Map();
const audio = new Map();
const id = (bytes = 9) => randomBytes(bytes).toString('base64url');

// ---------- Hörproben ----------

async function download(url) {
  const { protocol, hostname } = new URL(url);
  if (protocol !== 'https:' || !/\.(apple\.com|mzstatic\.com)$/.test(hostname)) throw new Error('Unerwartete Audioquelle');
  const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`Hörprobe: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** Zieht den nächsten Song und lädt ihn vor. Die Adresse verrät nichts über den Titel. */
async function prepare(room) {
  for (let tries = 0; tries < 6; tries++) {
    const song = room.game.draw();
    if (!song) return null;
    try {
      let data;
      try { data = await download(song.preview); } catch {
        const fresh = await findTrack(song);
        if (!fresh) throw new Error('Keine Hörprobe mehr verfügbar');
        song.preview = fresh.preview;
        song.link = fresh.link;
        data = await download(song.preview);
      }
      const clip = id(12);
      audio.set(clip, data);
      return { song, clip };
    } catch (e) {
      console.warn(`Übersprungen: ${song.key} (${e.message})`);
    }
  }
  throw new Error('Die Hörproben lassen sich gerade nicht laden.');
}

function dropClips(room) {
  audio.delete(room.clip);
  room.clip = null;
  room.upcoming?.then((u) => u && audio.delete(u.clip), () => {});
  room.upcoming = null;
}

/** Deckt nach Ablauf der Zeit auf, falls noch nicht alle entschieden haben. */
function startTimer(room, ms) {
  const { game } = room;
  const { phase } = game;
  clearTimeout(room.timer);
  room.limit = ms;
  room.deadline = Date.now() + ms;
  room.timer = setTimeout(() => {
    if (game.phase !== phase) return;
    game.reveal();
    broadcast(room);
  }, ms);
}

/** Wenn niemand mehr überlegt (auch weil jemand gegangen ist), wird sofort aufgedeckt. */
function revealIfDone(game) {
  const open = { claiming: () => game.openClaimers(), guessing: () => game.undecided() }[game.phase];
  if (open && !open().length) game.reveal();
}

async function loadSong(room) {
  const run = (room.run = {});
  clearTimeout(room.timer);
  room.error = null;
  broadcast(room);
  const pending = room.upcoming ?? prepare(room);
  room.upcoming = null;
  let next;
  try { next = await pending; } catch (e) {
    if (room.run !== run) return;
    room.error = e.message;
    return broadcast(room);
  }
  if (room.run !== run || !rooms.has(room.code)) return void (next && audio.delete(next.clip));
  audio.delete(room.clip);
  if (!next) {
    room.clip = null;
    room.game.finish();
  } else {
    room.clip = next.clip;
    room.game.beginSong(next.song);
    if (room.game.phase === 'guessing') {
      room.songAt = Date.now();
      startTimer(room, GUESS_MS);
    }
    room.upcoming = prepare(room);
    room.upcoming.catch(() => { room.upcoming = null; });
  }
  broadcast(room);
}

// ---------- Räume ----------

function createRoom() {
  if (rooms.size >= MAX_ROOMS) throw new RuleError('Gerade sind alle Räume belegt. Versuch es später noch einmal.');
  const letters = 'ABCDEFGHJKLMNPRSTUVWXYZ';
  let code;
  do { code = Array.from({ length: 4 }, () => letters[randomInt(letters.length)]).join(''); } while (rooms.has(code));
  const room = { code, game: new Game(songs), members: new Map(), clip: null, upcoming: null, deadline: null, timer: null, error: null, touched: Date.now() };
  rooms.set(code, room);
  return room;
}

function closeRoom(room) {
  clearTimeout(room.timer);
  room.run = null;
  for (const m of room.members.values()) for (const s of m.streams) s.end();
  rooms.delete(room.code);
  dropClips(room);
}

function join(room, name) {
  const playerId = id(6);
  const token = id(18);
  room.game.addPlayer(playerId, name);
  room.members.set(token, { playerId, streams: new Set() });
  room.mainHost ??= playerId;
  broadcast(room);
  return { code: room.code, id: playerId, token };
}

function broadcast(room) {
  const state = {
    ...room.game.view(),
    code: room.code,
    clip: room.game.phase === 'loading' ? null : room.clip,
    msLeft: ['claiming', 'guessing'].includes(room.game.phase) ? Math.max(0, room.deadline - Date.now()) : null,
    limitMs: room.limit,
    error: room.error,
    version: VERSION,
  };
  const message = `data: ${JSON.stringify(state)}\n\n`;
  for (const m of room.members.values()) for (const s of m.streams) s.write(message);
}

function removeMember(room, playerId) {
  for (const [token, m] of room.members) {
    if (m.playerId !== playerId) continue;
    for (const s of m.streams) { s.write('event: removed\ndata: 1\n\n'); s.end(); }
    room.members.delete(token);
  }
  const { game } = room;
  const needsTurn = game.removePlayer(playerId);
  if (room.mainHost === playerId) room.mainHost = game.hostId;
  if (!game.players.length) return closeRoom(room);
  if (needsTurn) {
    if (game.winnerId) return game.finish();
    game.nextTurn();
    loadSong(room);
  } else {
    revealIfDone(game);
  }
}

function act(room, playerId, body) {
  const { game } = room;
  const host = () => { if (game.hostId !== playerId) throw new RuleError('Das darf nur der Host.'); };
  switch (body.type) {
    case 'configure': host(); game.configure(body); break;
    case 'start': host(); dropClips(room); game.start(); return loadSong(room);
    case 'aim': game.setAim(playerId, body.gap); break;
    case 'place':
      game.place(playerId, body.gap, body.guess);
      if (game.phase === 'claiming') startTimer(room, CLAIM_MS);
      break;
    case 'answer': game.answer(playerId, body.gap, Date.now() - room.songAt); break;
    case 'claim': game.claim(playerId, body.gap); break;
    case 'pass': game.pass(playerId); break;
    case 'skipSong': game.skipSong(playerId); return loadSong(room);
    case 'buySafe': game.buySafe(playerId); break;
    case 'next':
      if (game.phase !== 'reveal') return;
      if (game.winnerId || game.lastRound) { game.finish(); break; }
      game.nextTurn();
      return loadSong(room);
    case 'retry': if (game.phase === 'loading' && room.error) return loadSong(room); return;
    case 'skipTurn':
      host();
      if (game.together || !['placing', 'loading'].includes(game.phase)) return;
      game.nextTurn();
      return loadSong(room);
    case 'lobby': host(); if (game.phase !== 'over') return; dropClips(room); game.backToLobby(); break;
    case 'remove': host(); if (body.playerId !== playerId) removeMember(room, body.playerId); break;
    case 'ping': return; // Gerät fragt nach, ob es den Raum noch gibt.
    case 'leave': removeMember(room, playerId); break;
    default: throw new RuleError('Unbekannte Aktion.');
  }
  if (!['claiming', 'guessing'].includes(game.phase)) clearTimeout(room.timer);
  broadcast(room);
}

function openStream(req, res, room, member) {
  const { game } = room;
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
  res.write('retry: 1500\n\n');
  member.streams.add(res);
  const player = game.player(member.playerId);
  player.online = true;
  if (room.mainHost === player.id) game.hostId = player.id; // Zurück am Hauptgerät: Musik und Leitung auch.
  broadcast(room);
  req.on('close', () => {
    member.streams.delete(res);
    // Kurze Aussetzer (Handy gesperrt, Neuladen) sollen nicht sofort auffallen.
    setTimeout(() => {
      if (member.streams.size || !rooms.has(room.code) || !game.player(member.playerId)) return;
      player.online = false;
      revealIfDone(game);
      broadcast(room);
    }, 5000);
    // Die Musik gehört zum Host. Deshalb übernimmt erst jemand anderes, wenn er länger weg ist.
    setTimeout(() => {
      if (member.streams.size || !rooms.has(room.code) || game.hostId !== player.id) return;
      const substitute = game.players.find((p) => p.online);
      if (!substitute) return;
      game.hostId = substitute.id;
      broadcast(room);
    }, HOST_AWAY_MS).unref();
  });
}

setInterval(() => {
  for (const room of rooms.values()) {
    if ([...room.members.values()].some((m) => m.streams.size)) room.touched = Date.now();
    else if (Date.now() - room.touched > ROOM_IDLE_MS) { closeRoom(room); continue; }
    for (const m of room.members.values()) for (const s of m.streams) s.write(': ping\n\n');
  }
}, 20_000).unref();

// ---------- HTTP ----------

const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
};

const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' data: blob:; frame-ancestors 'none'",
};

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 4096) throw new RuleError('Anfrage zu groß.');
  }
  try {
    const body = JSON.parse(text || '{}');
    if (body && typeof body === 'object') return body;
  } catch { /* unten behandelt */ }
  throw new RuleError('Ungültige Anfrage.');
}

/** Safari spielt Audio nur ab, wenn der Server Teilabrufe (Range) beherrscht. */
function sendAudio(req, res, data) {
  const headers = { 'Content-Type': 'audio/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (!m || (!m[1] && !m[2])) {
    res.writeHead(200, { ...headers, 'Content-Length': data.length });
    return res.end(data);
  }
  const start = m[1] ? Number(m[1]) : Math.max(0, data.length - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), data.length - 1) : data.length - 1;
  if (start > end) {
    res.writeHead(416, { 'Content-Range': `bytes */${data.length}` });
    return res.end();
  }
  res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${data.length}`, 'Content-Length': end - start + 1 });
  res.end(data.subarray(start, end + 1));
}

function findMember(code, token) {
  const room = rooms.get(String(code ?? '').toUpperCase());
  const member = room?.members.get(token);
  return member ? { room, member } : null;
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const path = url.pathname;
  for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);

  if (req.method === 'POST') {
    const body = await readBody(req);
    if (['/api/create', '/api/join'].includes(path) && body.v !== VERSION) {
      return json(res, 409, { error: 'Es gibt eine neue Version. Bitte lade die Seite neu.' });
    }
    if (path === '/api/create') {
      const room = createRoom();
      try { return json(res, 200, join(room, body.name)); } catch (e) { closeRoom(room); throw e; }
    }
    if (path === '/api/join') {
      const room = rooms.get(String(body.code ?? '').trim().toUpperCase());
      if (!room) return json(res, 404, { error: 'Diesen Raum gibt es nicht. Prüfe den Code.' });
      return json(res, 200, join(room, body.name));
    }
    if (path === '/api/action') {
      const found = findMember(body.code, body.token);
      if (!found) return json(res, 410, { error: 'Dieser Raum ist nicht mehr offen.' });
      act(found.room, found.member.playerId, body);
      return json(res, 200, { ok: true });
    }
  }
  if (req.method === 'GET') {
    if (path === '/api/events') {
      const found = findMember(url.searchParams.get('code'), url.searchParams.get('token'));
      if (!found) return void res.writeHead(204).end(); // 204 beendet die automatischen Neuversuche
      return openStream(req, res, found.room, found.member);
    }
    if (path.startsWith('/api/audio/')) {
      const data = audio.get(path.slice('/api/audio/'.length));
      return data ? sendAudio(req, res, data) : json(res, 404, { error: 'Hörprobe abgelaufen.' });
    }
    const file = Object.hasOwn(FILES, path) && FILES[path];
    if (file) {
      let data = await readFile(new URL(`./public/${file[0]}`, import.meta.url));
      if (path === '/') data = data.toString().replaceAll('%VERSION%', VERSION);
      res.writeHead(200, { 'Content-Type': file[1], 'Cache-Control': 'no-cache' });
      return res.end(data);
    }
  }
  json(res, 404, { error: 'Nicht gefunden.' });
}

createServer((req, res) => {
  handle(req, res).catch((e) => {
    const rule = e instanceof RuleError;
    if (!rule) console.error(e);
    if (res.headersSent) res.end();
    else json(res, rule ? 400 : 500, { error: rule ? e.message : 'Da ist etwas schiefgelaufen.' });
  });
}).on('error', (e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  console.error(`Port ${PORT} ist schon belegt. Wahrscheinlich läuft Zeitrille bereits: http://localhost:${PORT}`);
  console.error(`Sonst starte es auf einem anderen Port: PORT=${PORT + 1} npm start`);
  process.exit(1);
}).listen(PORT, () => {
  console.log(`Zeitrille läuft mit ${songs.length} Songs: http://localhost:${PORT}`);
  for (const net of Object.values(networkInterfaces()).flat()) {
    if (net.family === 'IPv4' && !net.internal) console.log(`Im selben WLAN: http://${net.address}:${PORT}`);
  }
  if (!songs.length) console.warn('Keine Hörproben gefunden. Führe zuerst "npm run songs" aus.');
});

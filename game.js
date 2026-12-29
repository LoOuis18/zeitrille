// Spielregeln ohne Netzwerk. Alles hier ist synchron und direkt testbar.
import { norm } from './lib.js';

export const MAX_PLAYERS = 10;
export const MAX_CHIPS = 5;
export const START_CHIPS = 2;
export const SKIP_COST = 1;
export const SAFE_COST = 3;

// Alle tippen gleichzeitig: Punkte und Zeitlimit.
export const GUESS_MS = 30_000;
export const POINTS = { right: 100, speed: 50, near: 40 };
const TABLE_MAX = 4; // Mehr Karten passen am Handy nicht auf einen Blick.

export const FILTERS = {
  mix: () => true,
  de: (s) => s.de,
  old: (s) => s.year < 1990,
  new: (s) => s.year >= 1990,
};

/** Passt das Jahr in die Lücke? Lücke i liegt vor Karte i. Gleiche Jahre dürfen beliebig liegen. */
export function fits(timeline, gap, year) {
  return Number.isInteger(gap) && gap >= 0 && gap <= timeline.length
    && (gap === 0 || timeline[gap - 1].year <= year)
    && (gap === timeline.length || timeline[gap].year >= year);
}

function insert(timeline, song) {
  const at = timeline.findIndex((s) => s.year > song.year);
  timeline.splice(at < 0 ? timeline.length : at, 0, song);
}

function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/** Tippfehler sind erlaubt: etwa einer pro fünf Zeichen. */
function similar(guess, targets) {
  const g = norm(guess).replaceAll(' ', '');
  return Boolean(g) && targets.some((t) => {
    const x = norm(t).replaceAll(' ', '');
    return x && distance(g, x) <= Math.floor(x.length / 5);
  });
}

export function guessedRight(song, guess) {
  if (!guess) return false;
  const artists = [song.artist, ...song.artist.split(/ & |, /)];
  for (const a of [...artists]) {
    const last = norm(a).split(' ').at(-1);
    if (last.length >= 4) artists.push(last);
  }
  return similar(guess.title, [song.title, song.title.replace(/[()]/g, '')]) && similar(guess.artist, artists);
}

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

export class RuleError extends Error {}
const need = (ok, message) => { if (!ok) throw new RuleError(message); };

export class Game {
  constructor(songs) {
    this.songs = songs;
    this.players = [];
    this.hostId = null;
    // mode: 'together' = alle gleichzeitig, 'easy' = nacheinander, 'pro' = nacheinander mit Chips.
    // sound: 'active' = Musik nur auf einem Gerät (Host oder Person am Zug), 'all' = auf allen.
    this.settings = { target: 5, rounds: 10, filter: 'mix', mode: 'together', sound: 'active' };
    this.phase = 'lobby'; // lobby → loading → guessing | placing → claiming → reveal → … → over
    this.reset();
  }

  reset() {
    this.deck = [];
    this.activeId = null;
    this.song = null;
    this.gap = null;
    this.aim = null;
    this.guess = null;
    this.claims = [];
    this.passed = new Set();
    this.result = null;
    this.winnerId = null;
    this.table = []; // gemeinsame Kartenreihe
    this.round = 0;
    this.answers = new Map();
    for (const p of this.players) p.points = 0;
  }

  get together() { return this.settings.mode === 'together'; }
  get lastRound() { return this.together && this.round >= this.settings.rounds; }

  player(id) { return this.players.find((p) => p.id === id); }
  get active() { return this.player(this.activeId); }

  addPlayer(id, name) {
    need(this.players.length < MAX_PLAYERS, 'Der Raum ist voll.');
    need(this.phase !== 'over', 'Diese Runde ist gerade vorbei. Warte, bis eine neue startet.');
    const clean = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 16);
    need(clean, 'Gib einen Namen ein.');
    need(!this.players.some((p) => p.name.toLowerCase() === clean.toLowerCase()), 'Diesen Namen gibt es im Raum schon.');
    const player = { id, name: clean, timeline: [], chips: START_CHIPS, points: 0, online: false };
    if (this.phase !== 'lobby' && !this.together) this.deal(player);
    this.players.push(player);
    this.hostId ??= id;
    return player;
  }

  deal(player) {
    const card = this.draw();
    if (card) player.timeline.push(card);
  }

  /** Entfernt jemanden. Gibt true zurück, wenn dadurch ein neuer Zug beginnen muss. */
  removePlayer(id) {
    const index = this.players.findIndex((p) => p.id === id);
    if (index < 0) return false;
    this.players.splice(index, 1);
    this.claims = this.claims.filter((c) => c.playerId !== id);
    if (this.hostId === id) this.hostId = (this.players.find((p) => p.online) ?? this.players[0])?.id ?? null;
    if (this.activeId !== id || !this.players.length) return false;
    // Der Vorgänger wird aktiv, damit nextTurn() bei der richtigen Person landet.
    this.activeId = this.players.at(index - 1).id;
    return ['loading', 'placing', 'claiming', 'reveal'].includes(this.phase);
  }

  draw() {
    if (!this.deck.length) {
      const used = new Set([...this.table, ...this.players.flatMap((p) => p.timeline)].map((s) => s.key));
      if (this.song) used.add(this.song.key);
      this.deck = shuffle(this.songs.filter((s) => FILTERS[this.settings.filter](s) && !used.has(s.key)));
    }
    return this.deck.pop() ?? null;
  }

  configure({ target, rounds, filter, mode, sound }) {
    need(this.phase === 'lobby', 'Das geht nur vor dem Start.');
    if ([5, 7, 10, 15].includes(target)) this.settings.target = target;
    if (Object.hasOwn(FILTERS, filter)) this.settings.filter = filter;
    if ([5, 10, 15].includes(rounds)) this.settings.rounds = rounds;
    if (['together', 'easy', 'pro'].includes(mode)) this.settings.mode = mode;
    if (['active', 'all'].includes(sound)) this.settings.sound = sound;
  }

  start() {
    need(this.phase === 'lobby', 'Das Spiel läuft schon.');
    need(this.players.length, 'Es ist niemand im Raum.');
    this.reset();
    for (const p of this.players) {
      p.timeline = [];
      p.chips = START_CHIPS;
    }
    this.phase = 'loading';
    if (this.together) {
      this.round = 1;
      const first = this.draw();
      if (first) this.table.push(first);
      return;
    }
    for (const p of this.players) this.deal(p);
    this.activeId = this.players[Math.floor(Math.random() * this.players.length)].id;
  }

  /** Nächste Runde: Der aufgedeckte Song kommt in die gemeinsame Reihe. */
  nextRound() {
    insert(this.table, this.song);
    if (this.table.length > TABLE_MAX) {
      // Die Karte weglassen, die am wenigsten fehlt: die mit den engsten Nachbarn.
      let drop = 0;
      let smallest = Infinity;
      for (let i = 1; i < this.table.length - 1; i++) {
        const span = this.table[i + 1].year - this.table[i - 1].year;
        if (span < smallest) [drop, smallest] = [i, span];
      }
      this.table.splice(drop, 1);
    }
    this.round++;
    this.phase = 'loading';
  }

  nextTurn() {
    if (this.together) return this.nextRound();
    const i = this.players.findIndex((p) => p.id === this.activeId);
    this.activeId = this.players[(i + 1) % this.players.length].id;
    this.phase = 'loading';
  }

  beginSong(song) {
    Object.assign(this, { song, gap: null, aim: null, guess: null, claims: [], passed: new Set(), answers: new Map(), result: null, phase: this.together ? 'guessing' : 'placing' });
  }

  /** Tipp abgeben. Solange noch jemand überlegt, darf man wechseln, dann zählt die spätere Zeit. */
  answer(id, gap, ms) {
    need(this.phase === 'guessing', 'Zu spät, der Song ist schon aufgedeckt.');
    need(this.player(id), 'Du bist nicht in diesem Spiel.');
    need(Number.isInteger(gap) && gap >= 0 && gap <= this.table.length, 'Diesen Platz gibt es nicht.');
    this.answers.set(id, { gap, ms });
    if (!this.undecided().length) this.reveal();
  }

  undecided() {
    return this.players.filter((p) => p.online && !this.answers.has(p.id));
  }

  score() {
    const { table, song } = this;
    const right = (gap) => fits(table, gap, song.year);
    const factor = this.lastRound ? 2 : 1;
    const scores = {};
    for (const p of this.players) {
      const a = this.answers.get(p.id);
      const hit = Boolean(a) && right(a.gap);
      // Bei nur zwei oder drei Plätzen wäre "knapp daneben" geschenkt.
      const near = Boolean(a) && !hit && table.length >= 3 && (right(a.gap - 1) || right(a.gap + 1));
      const left = a ? Math.min(1, Math.max(0, (GUESS_MS - a.ms) / (GUESS_MS - 3000))) : 0;
      const speed = hit ? Math.round((left * POINTS.speed) / 5) * 5 : 0;
      const points = ((hit ? POINTS.right : near ? POINTS.near : 0) + speed) * factor;
      p.points += points;
      scores[p.id] = { gap: a?.gap ?? null, right: hit, near, speed: speed * factor, points };
    }
    this.result = { scores, double: factor === 2 };
    this.phase = 'reveal';
  }

  requireActive(id) {
    need(this.phase === 'placing', 'Das geht gerade nicht.');
    need(this.activeId === id, 'Du bist gerade nicht dran.');
  }

  validGap(gap) {
    return Number.isInteger(gap) && gap >= 0 && gap <= this.active.timeline.length;
  }

  setAim(id, gap) {
    this.requireActive(id);
    need(gap === null || this.validGap(gap), 'Diese Lücke gibt es nicht.');
    this.aim = gap;
  }

  place(id, gap, guess) {
    this.requireActive(id);
    need(this.validGap(gap), 'Wähle zuerst eine Lücke im Zeitstrahl.');
    this.gap = gap;
    const pro = this.settings.mode === 'pro';
    this.guess = pro && guess && { title: String(guess.title ?? '').slice(0, 80), artist: String(guess.artist ?? '').slice(0, 80) };
    if (!pro) return this.reveal();
    this.phase = 'claiming';
    if (!this.openClaimers().length) this.reveal();
  }

  /** Wer noch dagegenhalten könnte und sich noch nicht entschieden hat. */
  openClaimers() {
    return this.players.filter((p) => p.id !== this.activeId && p.online && p.chips > 0
      && !this.passed.has(p.id) && !this.claims.some((c) => c.playerId === p.id));
  }

  claim(id, gap) {
    need(this.phase === 'claiming', 'Zu spät, die Karte ist schon aufgedeckt.');
    need(this.openClaimers().some((p) => p.id === id), 'Du kannst hier nicht dagegenhalten.');
    need(this.validGap(gap), 'Diese Lücke gibt es nicht.');
    need(gap !== this.gap && !this.claims.some((c) => c.gap === gap), 'Diese Lücke ist schon belegt.');
    this.player(id).chips--;
    this.claims.push({ playerId: id, gap });
    if (!this.openClaimers().length || this.claims.length >= this.active.timeline.length) this.reveal();
  }

  pass(id) {
    need(this.phase === 'claiming', 'Die Karte ist schon aufgedeckt.');
    this.passed.add(id);
    if (!this.openClaimers().length) this.reveal();
  }

  skipSong(id) {
    this.requireActive(id);
    need(this.settings.mode === 'pro', 'Das geht nur im Spiel mit Chips.');
    need(this.active.chips >= SKIP_COST, 'Dafür fehlt dir ein Chip.');
    this.active.chips -= SKIP_COST;
    this.phase = 'loading';
  }

  buySafe(id) {
    this.requireActive(id);
    need(this.settings.mode === 'pro', 'Das geht nur im Spiel mit Chips.');
    need(this.active.chips >= SAFE_COST, `Dafür brauchst du ${SAFE_COST} Chips.`);
    this.active.chips -= SAFE_COST;
    this.reveal(true);
  }

  reveal(safe = false) {
    if (this.phase === 'reveal') return;
    if (this.together) return this.score();
    const { active, song } = this;
    const right = safe || fits(active.timeline, this.gap, song.year);
    const thief = right ? null : this.claims.find((c) => fits(active.timeline, c.gap, song.year));
    const winner = right ? active : this.player(thief?.playerId);
    if (winner) insert(winner.timeline, song);
    const bonus = guessedRight(song, this.guess);
    if (bonus) active.chips = Math.min(MAX_CHIPS, active.chips + 1);
    this.result = { right, safe, bonus, guessed: Boolean(this.guess?.title || this.guess?.artist), cardTo: winner?.id ?? null };
    this.phase = 'reveal';
    if (winner && winner.timeline.length >= this.settings.target) this.winnerId = winner.id;
  }

  finish() {
    this.phase = 'over';
    if (this.together) {
      this.winnerId = [...this.players].sort((a, b) => b.points - a.points)[0]?.id ?? null;
      return;
    }
    this.winnerId ??= [...this.players].sort((a, b) => b.timeline.length - a.timeline.length || b.chips - a.chips)[0]?.id ?? null;
  }

  backToLobby() {
    this.phase = 'lobby';
    this.reset();
    for (const p of this.players) {
      p.timeline = [];
      p.chips = START_CHIPS;
    }
  }

  /** Was die Geräte sehen dürfen. Der laufende Song bleibt bis zum Aufdecken geheim. */
  view() {
    const card = ({ key, year, artist, title }) => ({ key, year, artist, title });
    const open = this.phase === 'reveal' || this.phase === 'over';
    return {
      phase: this.phase,
      hostId: this.hostId,
      activeId: this.activeId,
      settings: this.settings,
      players: this.players.map((p) => ({ id: p.id, name: p.name, chips: p.chips, points: p.points, online: p.online, timeline: p.timeline.map(card) })),
      gap: this.phase === 'placing' ? this.aim : this.gap,
      claims: this.claims,
      waitingFor: { claiming: () => this.openClaimers(), guessing: () => this.undecided() }[this.phase]?.().map((p) => p.id) ?? [],
      answered: this.phase === 'guessing' ? [...this.answers.keys()] : [],
      table: this.table.map(card),
      round: this.round,
      lastRound: this.lastRound,
      song: open && this.song ? { ...card(this.song), link: this.song.link } : null,
      result: open ? this.result : null,
      winnerId: open ? this.winnerId : null,
    };
  }
}

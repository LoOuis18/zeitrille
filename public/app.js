const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const store = (area, key, value) => {
  try {
    if (value === undefined) return JSON.parse(area.getItem(key));
    if (value === null) area.removeItem(key); else area.setItem(key, JSON.stringify(value));
  } catch { /* privater Modus: dann eben ohne Merken */ }
  return null;
};

const DECADES = [1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020];
const decade = (year) => Math.min(2020, Math.max(1950, Math.floor(year / 10) * 10));
const FILTER_NAMES = { mix: 'Alles gemischt', de: 'Nur deutschsprachig', old: 'Vor 1990', new: 'Ab 1990' };

let me = null; // { code, id, token }
let state = null;
let stream = null;
let pick = null; // gewählter Platz
let moreOpen = false; // weitere Einstellungen aufgeklappt
let deadline = 0;
let muted = store(localStorage, 'zr-muted') === true;

// ---------- Ton ----------

const audio = new Audio();
audio.preload = 'auto';
audio.muted = muted;
let clip = null;

/** Handys erlauben automatisches Abspielen erst, nachdem ein Tippen einmal Ton gestartet hat. */
function unlockAudio() {
  if (clip) return;
  audio.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
  audio.play().catch(() => {});
}

/** Die Musik läuft immer nur auf dem Gerät des Hosts, sonst klingt sie doppelt. */
const together = () => state.settings.mode === 'together';
const hearsMusic = () => Boolean(state) && isHost();

function syncAudio() {
  const wanted = state?.phase === 'over' || !hearsMusic() ? null : state?.clip ?? null;
  if (wanted === clip) return;
  clip = wanted;
  audio.pause();
  if (!clip) return;
  audio.src = `/api/audio/${clip}`;
  audio.play().catch(() => {}); // Dann zeigt die Platte den Abspielknopf.
}
for (const e of ['play', 'pause', 'ended']) audio.addEventListener(e, () => renderDisc());

// ---------- Verbindung ----------

/** Nach einem Update passt eine noch offene Seite nicht mehr zum Server. Dann lädt sie sich einmal selbst neu. */
const VERSION = document.querySelector('meta[name=version]').content;
function refresh(to) {
  if (store(sessionStorage, 'zr-refreshed') === to) return false;
  store(sessionStorage, 'zr-refreshed', to);
  location.reload();
  return true;
}

async function post(path, data) {
  const res = await fetch(path, { method: 'POST', body: JSON.stringify(data) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error ?? 'Der Server antwortet nicht.'), { status: res.status });
  return body;
}

async function send(type, data = {}) {
  try { await post('/api/action', { ...data, type, code: me.code, token: me.token }); return true; } catch (e) {
    toast(e instanceof TypeError ? 'Keine Verbindung. Prüfe dein Internet.' : e.message);
    return false;
  }
}

function connect(session) {
  me = session;
  store(sessionStorage, 'zr-me', me);
  store(localStorage, 'zr-last', me);
  history.replaceState(null, '', `/?raum=${me.code}`);
  stream?.close();
  stream = new EventSource(`/api/events?${new URLSearchParams({ code: me.code, token: me.token })}`);
  stream.onmessage = (e) => update(JSON.parse(e.data));
  stream.addEventListener('removed', () => goHome('Du bist nicht mehr in diesem Raum.'));
  stream.onerror = () => { if (stream?.readyState === EventSource.CLOSED) recover(session); };
}

/** Verbindung weg: Nur wenn der Server den Raum nicht mehr kennt (410), ist das Spiel wirklich vorbei. */
let leaving = false;
window.addEventListener('pagehide', () => { leaving = true; });
window.addEventListener('pageshow', () => { leaving = false; });
async function recover(session) {
  await new Promise((r) => setTimeout(r, 1500));
  if (leaving || me !== session) return;
  try {
    const res = await fetch('/api/action', { method: 'POST', body: JSON.stringify({ type: 'ping', code: me.code, token: me.token }) });
    if (me !== session) return;
    if (res.status === 410) return goHome('Dieses Spiel gibt es nicht mehr. Startet einfach ein neues.');
  } catch { /* offline: gleich noch einmal versuchen */ }
  connect(session);
}

function goHome(message) {
  stream?.close();
  stream = state = me = pick = null;
  syncAudio();
  store(sessionStorage, 'zr-me', null);
  store(localStorage, 'zr-last', null);
  history.replaceState(null, '', '/');
  showHome();
  if (message) toast(message);
}

let toastTimer;
function toast(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4000);
}

// ---------- Darstellung ----------

/** Ändert nur, was sich wirklich geändert hat. So bleiben Eingaben, Fokus und Animationen erhalten. */
const shown = new Map();
function html(id, markup) {
  if (shown.get(id) === markup) return false;
  shown.set(id, markup);
  const el = $(id);
  const focus = el.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
  el.innerHTML = markup;
  if (focus) el.querySelector(`[data-focus="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  return true;
}

function rings(cls, lit) {
  return DECADES.map((d, i) => `<circle class="${cls}${lit === d ? ' lit' : ''}" cx="200" cy="200" r="${82 + i * 14}" fill="none" stroke="var(--d${d})" stroke-width="${lit === d ? 13 : 7}"/>`).join('');
}

/** Zeigt immer nur einen Weg ins Spiel: neu starten, eingeladen sein oder Code eintippen. */
let entry = 'create';
function setEntry(mode) {
  entry = mode;
  const create = mode === 'create';
  $('lead').textContent = mode === 'invited'
    ? 'Du bist zu einem Musikspiel eingeladen. Gib deinen Namen ein und mach mit.'
    : 'Das Musikspiel für Freunde: Ein Song läuft, und alle tippen gleichzeitig, wann er rauskam.';
  $('create').hidden = $('create').disabled = !create;
  $('joinbox').hidden = $('join').disabled = create;
  $('codelabel').hidden = mode === 'invited';
  $('switch').textContent = create ? 'Ich habe einen Code bekommen' : 'Lieber selbst ein neues Spiel starten';
}

function showHome() {
  $('room').hidden = true;
  $('home').hidden = false;
  if (!$('art').firstChild) {
    const bands = DECADES.map((d, i) => {
      const r = 66 + i * 28;
      return `<circle cx="300" cy="300" r="${r}" fill="none" stroke="var(--d${d})" stroke-width="25"/><path id="arc${d}" d="M ${300 - r + 7} 300 A ${r - 7} ${r - 7} 0 0 1 ${300 + r - 7} 300" fill="none"/><text><textPath href="#arc${d}" startOffset="${i % 2 ? 42 : 30}%">${d}er</textPath></text>`;
    }).join('');
    $('art').innerHTML = `<svg class="rings" viewBox="0 0 600 600">${bands}<circle cx="300" cy="300" r="14" fill="var(--chalk)"/></svg>`;
  }
  const invited = new URLSearchParams(location.search).get('raum');
  if (invited) $('code').value = invited.slice(0, 4).toUpperCase();
  setEntry(invited ? 'invited' : 'create');
  $('name').value ||= store(localStorage, 'zr-name') ?? '';
  const last = store(localStorage, 'zr-last');
  $('resume').hidden = !last;
  if (last) $('resume').innerHTML = `<button class="btn" data-act="resume">Zurück ins letzte Spiel (${esc(last.code)})</button>`;
}

function update(next) {
  if (next.version !== VERSION && refresh(next.version)) return;
  const newSong = next.clip !== state?.clip || next.phase !== state?.phase;
  const moved = next.phase !== state?.phase;
  if (next.msLeft !== null) deadline = Date.now() + next.msLeft;
  state = next;
  if (newSong) pick = null;
  syncAudio();
  render();
  if (moved && ['guessing', 'reveal', 'over'].includes(next.phase)) window.scrollTo({ top: 0 });
}

const player = (id) => state.players.find((p) => p.id === id);
const isHost = () => state.hostId === me.id;
const hostName = () => esc(player(state.hostId)?.name ?? 'der Host');
const isActive = () => state.activeId === me.id;
const cards = (n) => (n === 1 ? '1 Karte' : `${n} Karten`);
const chipDots = (n) => `<span class="chips" role="img" aria-label="${n} Chips">${'<i></i>'.repeat(n)}</span>`;

function render() {
  $('home').hidden = true;
  $('room').hidden = false;
  const lobby = state.phase === 'lobby';
  $('lobby').hidden = !lobby;
  $('game').hidden = lobby;
  $('game').dataset.phase = state.phase;
  $('roomcode').textContent = state.code;
  $('mute').hidden = !isHost();
  $('mute').innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="${muted ? 'M16 9l5 6M21 9l-5 6' : 'M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11'}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
  $('mute').setAttribute('aria-label', muted ? 'Ton einschalten' : 'Ton ausschalten');
  if (lobby) return renderLobby();
  renderPlayers();
  renderDisc();
  renderStatus();
  renderGuess();
  renderTracks();
  renderActions();
}

const STEPS = {
  together: [['Hören', 'Alle hören denselben Song.'], ['Tippen', 'Alle tippen gleichzeitig: Wo passt er hin?'], ['Punkte', 'Richtig und schnell bringt am meisten.']],
  easy: [['Hören', 'Ein Song läuft.'], ['Schätzen', 'Ist er älter oder neuer als deine Karten?'], ['Aufdecken', 'Richtig? Dann gehört die Karte dir.']],
};
const steps = (mode) => `<ol class="steps">${(STEPS[mode] ?? STEPS.easy).map(([t, d]) => `<li><b>${t}</b>${d}</li>`).join('')}</ol>`;
const POINTS = '<ul class="points"><li><b>100</b> richtiger Platz</li><li><b>bis +50</b> schnell getippt</li><li><b>40</b> knapp daneben</li></ul>';

function renderLobby() {
  const { settings: s, players } = state;
  const people = players.map((p) => `<li><span>${esc(p.name)}${p.id === me.id ? ' (du)' : ''}</span>${isHost() && p.id !== me.id ? `<button class="link" data-act="remove" data-id="${p.id}">Entfernen</button>` : ''}</li>`).join('');
  const select = (key, label, options) => `<label>${label}<select data-set="${key}" data-focus="${key}">${options.map(([v, l]) => `<option value="${v}"${v === s[key] ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`;
  const local = ['localhost', '127.0.0.1'].includes(location.hostname)
    ? '<p class="hint">Dieser Link geht nur auf diesem Computer. Öffne die Seite über die WLAN-Adresse aus dem Terminal, damit andere mitspielen können.</p>' : '';
  const start = isHost()
    ? `<button class="btn main big" data-act="start" data-focus="start">${players.length > 1 ? 'Los geht’s' : 'Allein spielen'}</button>
       <div class="settings"><p class="hint">Die Musik läuft nur auf diesem Gerät. Mach es laut.</p>
       <details data-more${moreOpen ? ' open' : ''}><summary>Mehr Einstellungen</summary>
       ${select('filter', 'Welche Musik?', Object.entries(FILTER_NAMES))}
       ${together() ? select('rounds', 'Wie viele Songs?', [[5, '5 (kurz)'], [10, '10'], [15, '15 (lang)']]) : select('target', 'Wie viele Karten braucht man zum Gewinnen?', [[5, '5 (kurz)'], [7, '7'], [10, '10 (lang)'], [15, '15 (sehr lang)']])}
       ${select('mode', 'Spielart', [['together', 'Alle gleichzeitig'], ['easy', 'Nacheinander'], ['pro', 'Nacheinander mit Chips (schwer)']])}</details></div>`
    : `<h2>Du bist dabei!</h2><p class="waiting">Warte kurz, ${hostName()} startet gleich das Spiel. Du musst nichts tippen.</p><p class="hint">Die Musik läuft bei ${hostName()}.</p>`;
  const how = `<section class="how"><h2>So geht’s</h2>${steps(s.mode)}${together() ? `${POINTS}<p>Nach ${s.rounds} Songs gewinnt, wer die meisten Punkte hat. Der letzte Song zählt doppelt.</p>` : `<p>Wer zuerst ${s.target} Karten hat, gewinnt.</p>`}</section>`;
  const who = `<section><h2>Wer spielt mit?</h2><ul class="people">${people}</ul>
    <button class="btn" data-act="share" data-focus="share">Freunde einladen</button><p class="hint">Oder sag ihnen den Code: <b class="inline-code">${state.code}</b></p>${local}</section>`;
  html('lobby', isHost() ? `${who}<section>${start}</section>${how}` : `<section>${start}</section>${who}${how}`);
}

const ranked = () => [...state.players].sort((x, y) => y.points - x.points);

function renderPlayers() {
  if (together()) {
    html('players', ranked().map((p) => `<li class="${state.answered.includes(p.id) ? 'on' : ''}${p.online ? '' : ' off'}"><b>${p.id === me.id ? 'Du' : esc(p.name)}</b><span class="count">${p.points}</span>${state.answered.includes(p.id) ? '<span aria-label="hat getippt">✓</span>' : ''}${p.online ? '' : '<small>offline</small>'}${isHost() && !p.online ? `<button data-act="remove" data-id="${p.id}" aria-label="${esc(p.name)} entfernen">✕</button>` : ''}</li>`).join(''));
    return;
  }
  const { target, mode } = state.settings;
  html('players', state.players.map((p) => `<li class="${p.id === state.activeId ? 'on' : ''}${p.online ? '' : ' off'}"><b>${p.id === me.id ? 'Du' : esc(p.name)}</b><span>${p.timeline.length} von ${target}</span>${mode === 'pro' ? chipDots(p.chips) : ''}${p.online ? '' : '<small>offline</small>'}${isHost() && !p.online ? `<button data-act="remove" data-id="${p.id}" aria-label="${esc(p.name)} entfernen">✕</button>` : ''}</li>`).join(''));
}

function renderDisc() {
  if (!state || state.phase === 'lobby') return;
  const song = state.phase === 'reveal' ? state.song : null;
  const playing = !audio.paused && !audio.ended && Boolean(clip);
  const lit = song && decade(song.year);
  const center = song
    ? `<text class="label-year" x="200" y="216">${song.year}</text>`
    : playing
      ? '<path d="M180 178h14v44h-14zM206 178h14v44h-14z" fill="var(--ink)"/>'
      : hearsMusic() ? '<path d="M184 174l40 26-40 26z" fill="var(--ink)"/>'
        : '<path d="M190 222V178l28-7v43" fill="none" stroke="var(--ink)" stroke-width="7"/><circle cx="182" cy="222" r="10" fill="var(--ink)"/><circle cx="210" cy="215" r="10" fill="var(--ink)"/>';
  html('disc', `<svg viewBox="0 0 400 400" aria-hidden="true"><circle cx="200" cy="200" r="198" fill="#071712"/><g class="turn">${rings('groove', lit)}<path d="M200 12v44" stroke="var(--chalk-soft)" stroke-width="3"/></g><g class="label"><circle cx="200" cy="200" r="66" fill="${lit ? `var(--d${lit})` : 'var(--chalk)'}"/>${center}</g><circle id="progress" cx="200" cy="200" r="194" fill="none" stroke="var(--lamp)" stroke-width="7" pathLength="100" stroke-dasharray="0 100" transform="rotate(-90 200 200)"/></svg>`);
  const elsewhere = !hearsMusic() && Boolean(state.clip);
  $('disc').className = `disc${playing || elsewhere ? ' playing' : ''}${song ? ' open' : ''}`;
  $('caption').textContent = elsewhere || !clip ? '' : playing ? 'Song läuft' : audio.ended ? 'Nochmal hören' : 'Hier tippen für Musik';
  $('caption').className = clip && !playing && !audio.ended ? 'call' : '';
  $('disc').disabled = !clip;
  $('disc').setAttribute('aria-label', playing ? 'Pause' : 'Song abspielen');
}

/** Beschreibt einen Platz in Worten, zum Beispiel "zwischen 1971 und 1985". */
function place(timeline, i, form) {
  const [before, after] = [timeline[i - 1]?.year, timeline[i]?.year];
  const [older, newer, both] = form === 'text' ? ['vor', 'nach', 'zwischen'] : ['Älter als', 'Neuer als', 'Zwischen'];
  if (before === undefined) return `${older} ${after}`;
  if (after === undefined) return `${newer} ${before}`;
  return before === after ? `${form === 'text' ? 'zu' : 'Auch'} ${before}` : `${both} ${before} und ${after}`;
}

/** Der Platz, an den der aufgedeckte Song gehört hätte. */
const rightPlace = (timeline, year) => { const i = timeline.findIndex((s) => s.year > year); return i < 0 ? timeline.length : i; };

function nextPlayer() {
  const i = state.players.findIndex((p) => p.id === state.activeId);
  return state.players[(i + 1) % state.players.length];
}

const scoreList = (gains) => `<ol class="ranking">${ranked().map((p) => {
  const g = gains?.[p.id];
  const note = !g ? '' : g.right ? 'richtig' : g.near ? 'knapp daneben' : g.gap === null ? 'nicht getippt' : 'falsch';
  return `<li${p.id === me.id ? ' class="me"' : ''}><span>${p.id === me.id ? 'Du' : esc(p.name)}${note ? ` <small>${note}</small>` : ''}</span>${g ? `<span class="${g.points ? 'good' : 'soft'}">+${g.points}</span>` : ''}<span class="total">${p.points}</span></li>`;
}).join('')}</ol>`;

function renderTogether() {
  const { phase, result: r, song, table, round, settings } = state;
  const counter = `Song ${round} von ${settings.rounds}${state.lastRound ? ': zählt doppelt!' : ''}`;
  let out = '';
  if (phase === 'loading') {
    out = state.error ? `<h2>Keine Musik</h2><p class="bad">${esc(state.error)}</p>` : `<p class="turn">${counter}</p><h2>Gleich geht’s los</h2>`;
  } else if (phase === 'guessing') {
    const others = state.waitingFor.filter((id) => id !== me.id).map((id) => esc(player(id).name));
    const done = state.answered.includes(me.id);
    const only = table.length === 1 ? table[0].year : null;
    const where = hearsMusic() ? '' : ` Die Musik läuft bei ${hostName()}.`;
    out = `<p class="turn">${counter}</p>${done
      ? `<h2>Getippt!</h2><p>${others.length ? `Warte auf ${others.join(', ')}. So lange kannst du noch wechseln.` : 'Gleich wird aufgedeckt.'}</p>`
      : `<h2>${only ? `Älter oder neuer als ${only}?` : 'Aus welchem Jahr?'}</h2><p>Tippe schnell auf den Platz.${where}</p>`}`;
  } else if (phase === 'reveal' && song) {
    const mine = r.scores[me.id];
    const verdict = !mine || mine.gap === null ? 'Nicht getippt' : mine.right ? 'Richtig!' : mine.near ? 'Knapp daneben' : 'Leider falsch';
    const why = mine?.right && mine.speed ? `Davon ${mine.speed} fürs schnelle Tippen.` : '';
    out = `<h2 class="${mine?.right ? 'good' : mine?.near ? 'close' : 'bad'}">${verdict}${mine?.points ? ` +${mine.points}` : ''}</h2><p class="artist"><b>${esc(song.title)}</b> von ${esc(song.artist)} kam <b>${song.year}</b> raus.</p>${why ? `<p>${why}</p>` : ''}${song.link ? `<p><a class="link" href="${esc(song.link)}" target="_blank" rel="noopener">Bei Apple Music anhören</a></p>` : ''}`;
  } else if (phase === 'over') {
    const [first, second] = ranked();
    const tie = second && first.points === second.points;
    out = `<h2>${tie ? 'Unentschieden!' : first?.id === me.id ? 'Du hast gewonnen!' : `${esc(first?.name ?? 'Niemand')} hat gewonnen!`}</h2>`;
  }
  html('status', out);
  html('guess', phase === 'reveal' ? scoreList(r.scores) : phase === 'over' ? scoreList() : '');
  $('timer').hidden = phase !== 'guessing';
}

/** Gemeinsame Kartenreihe. Nach dem Aufdecken liegt der neue Song an seinem richtigen Platz. */
function renderTable() {
  const { phase, table, song, result } = state;
  html('mine', '');
  $('trackname').textContent = phase === 'over' ? '' : table.length > 1 ? 'Von alt nach neu' : '';
  if (phase === 'over') return void html('strip', '');
  const mine = phase === 'reveal' ? result.scores[me.id] : null;
  const correct = song ? rightPlace(table, song.year) : -1;
  const slot = (i) => {
    if (phase === 'reveal') {
      const fresh = i === correct ? cardHtml(song, true) : '';
      const miss = mine && !mine.right && mine.gap === i ? '<div class="ghost wrong"><b>✕</b><span>Dein Tipp</span></div>' : '';
      return fresh + miss;
    }
    if (phase !== 'guessing') return '';
    const chosen = pick === i;
    return `<button class="gap${chosen ? ' chosen' : ''}" data-act="gap" data-gap="${i}" data-focus="gap${i}" aria-pressed="${chosen}">${chosen ? '✓ ' : ''}${place(table, i)}</button>`;
  };
  html('strip', table.map((s, i) => slot(i) + cardHtml(s, false)).join('') + slot(table.length));
}

function renderStatus() {
  if (together()) return renderTogether();
  const a = player(state.activeId);
  const name = esc(a?.name ?? '');
  const { phase, result: r, song, settings } = state;
  const mineNow = isActive();
  let out = '';
  if (phase === 'loading') {
    out = state.error ? `<h2>Keine Musik</h2><p class="bad">${esc(state.error)}</p>` : `<h2>${mineNow ? 'Du bist dran' : `${name} ist dran`}</h2><p>Der Song kommt gleich.</p>`;
  } else if (phase === 'placing') {
    if (mineNow) {
      const only = a.timeline.length === 1 ? a.timeline[0].year : null;
      const hint = pick !== null ? 'Sicher? Dann tippe unten auf „Hier hinlegen“.'
        : only ? 'Hör kurz zu und tippe dann auf „Älter“ oder „Neuer“.' : 'Hör kurz zu und tippe dann auf den passenden Platz.';
      out = `<p class="turn">Du bist dran!</p><h2>${only ? `Ist der Song älter oder neuer als ${only}?` : 'Wann kam dieser Song raus?'}</h2><p>${hint}</p>`;
    } else {
      out = `<h2>${name} ist dran</h2><p>Du musst gerade nichts tun. ${hearsMusic() ? 'Hör mit und rate im Kopf.' : `Die Musik läuft bei ${hostName()}.`}</p>`;
    }
  } else if (phase === 'claiming') {
    out = state.waitingFor.includes(me.id)
      ? `<h2>Hat ${name} recht?</h2><p>Wenn nicht, tippe auf den richtigen Platz. Das kostet 1 Chip. Stimmt deiner, bekommst du die Karte.</p>`
      : `<h2>Gleich wird aufgedeckt</h2><p>Es fehlt noch: ${state.waitingFor.map((id) => esc(player(id).name)).join(', ')}</p>`;
  } else if (phase === 'reveal' && song) {
    const to = player(r.cardTo);
    const missing = to ? settings.target - to.timeline.length : 0;
    const who = to?.id === me.id ? 'dir' : esc(to?.name ?? '');
    const where = place(a.timeline, rightPlace(a.timeline, song.year), 'text');
    let text = r.right ? '' : `Er gehört ${where}. `;
    text += to ? `Die Karte gehört jetzt ${who}.${missing > 0 ? ` Noch ${missing} bis zum Sieg.` : ''}` : `${mineNow ? 'Du bekommst' : `${name} bekommt`} diesmal keine Karte.`;
    if (r.bonus) text += ' Titel und Interpret stimmen: 1 Chip dazu.';
    else if (r.guessed) text += ' Titel und Interpret waren nicht beide richtig.';
    const verdict = mineNow ? (r.right ? 'Richtig!' : 'Leider falsch') : `${name} lag ${r.right ? 'richtig' : 'falsch'}`;
    out = `<h2 class="${r.right ? 'good' : 'bad'}">${verdict}</h2><p class="artist"><b>${esc(song.title)}</b> von ${esc(song.artist)} kam <b>${song.year}</b> raus.</p><p>${text}</p>${song.link ? `<p><a class="link" href="${esc(song.link)}" target="_blank" rel="noopener">Bei Apple Music anhören</a></p>` : ''}`;
  } else if (phase === 'over') {
    const w = player(state.winnerId);
    const list = [...state.players].sort((x, y) => (y.id === state.winnerId) - (x.id === state.winnerId) || y.timeline.length - x.timeline.length || y.chips - x.chips);
    out = `<h2>${w?.id === me.id ? 'Du hast gewonnen!' : `${esc(w?.name ?? 'Niemand')} hat gewonnen!`}</h2><ol class="ranking">${list.map((p) => `<li><span>${esc(p.name)}</span><span>${cards(p.timeline.length)}</span></li>`).join('')}</ol>`;
  }
  html('status', out);
  $('timer').hidden = phase !== 'claiming';
}

function renderGuess() {
  if (together()) return;
  const on = state.phase === 'placing' && isActive() && state.settings.mode === 'pro';
  html('guess', on ? `<div class="guess" data-clip="${state.clip}"><p>Extra: Kennst du Titel und Interpret? Das bringt 1 Chip.</p><input id="g-title" aria-label="Titel" placeholder="Titel" maxlength="80" autocomplete="off"><input id="g-artist" aria-label="Interpret" placeholder="Interpret" maxlength="80" autocomplete="off"></div>` : '');
}

function cardHtml(song, fresh) {
  return `<div class="card${fresh ? ' new' : ''}" style="--c:var(--d${decade(song.year)})"><strong>${song.year}</strong><span>${esc(song.title)}</span><small>${esc(song.artist)}</small></div>`;
}

function renderTracks() {
  if (together()) return renderTable();
  const { phase, result: r, song } = state;
  const owner = phase === 'over' ? player(state.winnerId) : player(state.activeId);
  if (!owner) return;
  const choosing = (phase === 'placing' && isActive()) || (phase === 'claiming' && state.waitingFor.includes(me.id));
  const placed = phase === 'placing' && isActive() ? pick : state.gap;
  const wrong = phase === 'reveal' && !r.right;
  const correct = wrong ? rightPlace(owner.timeline, song.year) : -1;
  const slot = (i) => {
    if (!['placing', 'claiming'].includes(phase) && !wrong) return '';
    const label = place(owner.timeline, i);
    if (i === correct) {
      const thief = r.cardTo && player(r.cardTo);
      return `<div class="ghost right" data-ghost><b>${song.year}</b><span>${thief ? `${esc(thief.name)} hatte recht` : 'Hier wäre es richtig'}</span></div>`;
    }
    if (placed === i) {
      if (wrong) return `<div class="ghost wrong"><b>✕</b><span>${isActive() ? 'Dein Platz' : `Platz von ${esc(owner.name)}`}</span></div>`;
      return `<div class="ghost" data-ghost><b>?</b><span>${phase === 'placing' && isActive() ? label : `${esc(owner.name)}: ${label}`}</span></div>`;
    }
    const claim = state.claims.find((c) => c.gap === i);
    if (claim) return `<div class="ghost claimed"><b>${wrong ? '✕' : '!'}</b><span>${esc(player(claim.playerId)?.name ?? '')}</span></div>`;
    if (!choosing) return '';
    if (phase === 'claiming' && pick === i) return `<div class="ghost claimed" data-ghost><b>!</b><span>Du: ${label}</span></div>`;
    return `<button class="gap" data-act="gap" data-gap="${i}" data-focus="gap${i}">${label}</button>`;
  };
  $('trackname').textContent = `${owner.id === me.id ? 'Deine Karten' : `Karten von ${owner.name}`}${owner.timeline.length > 1 ? ', von alt nach neu' : ''}`;
  const fresh = phase === 'reveal' ? song?.key : null;
  const changed = html('strip', owner.timeline.map((s, i) => slot(i) + cardHtml(s, s.key === fresh)).join('') + slot(owner.timeline.length));
  if (changed) {
    const target = $('strip').querySelector('[data-ghost], .new');
    const strip = $('strip');
    const smooth = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    if (target && getComputedStyle(strip).flexDirection === 'column') target.scrollIntoView({ block: 'nearest', behavior: smooth });
    else if (target) strip.scrollTo({ left: target.offsetLeft - strip.offsetLeft - (strip.clientWidth - target.clientWidth) / 2, behavior: smooth });
  }
  const mine = player(me.id);
  html('mine', mine && owner.id !== me.id ? `<h2>Deine Karten</h2><div class="strip">${mine.timeline.map((s) => cardHtml(s, s.key === fresh)).join('')}</div>` : '');
}

function renderActions() {
  const { phase } = state;
  const chips = player(me.id)?.chips ?? 0;
  const btn = (act, label, main, disabled) => `<button class="btn${main ? ' main' : ''}" data-act="${act}" data-focus="${act}"${disabled ? ' disabled' : ''}>${label}</button>`;
  let out = '';
  if (phase === 'placing' && isActive()) {
    out = btn('place', pick === null ? 'Tippe zuerst auf einen Platz' : 'Hier hinlegen', true, pick === null);
    if (state.settings.mode === 'pro') {
      out += btn('skipSong', 'Anderer Song <span class="cost">(1 Chip)</span>', false, chips < 1)
        + btn('buySafe', 'Karte sicher bekommen <span class="cost">(3 Chips)</span>', false, chips < 3);
    }
  } else if (phase === 'claiming' && state.waitingFor.includes(me.id)) {
    out = btn('pass', `${esc(player(state.activeId).name)} hat recht`) + btn('claim', pick === null ? 'Nein: Platz antippen' : 'Nein, hier ist es richtig', true, pick === null);
  } else if (phase === 'reveal') {
    const next = nextPlayer();
    out = btn('next', state.winnerId || state.lastRound ? 'Zum Ergebnis' : together() ? 'Nächster Song' : state.players.length === 1 ? 'Nächster Song' : next.id === me.id ? 'Weiter: Du bist dran' : `Weiter: ${esc(next.name)} ist dran`, true);
  } else if (phase === 'over') {
    out = isHost() ? btn('lobby', 'Nochmal spielen', true) : `<p class="soft">${esc(player(state.hostId)?.name ?? 'Der Host')} kann ein neues Spiel starten.</p>`;
  } else if (phase === 'loading' && state.error) {
    out = btn('retry', 'Noch einmal versuchen', true);
  }
  if (isHost() && !isActive() && phase === 'placing') out += btn('skipTurn', `${esc(player(state.activeId).name)} überspringen`);
  html('actions', out);
}

(function tick() {
  if (state) {
    if (['claiming', 'guessing'].includes(state.phase)) $('timer').firstElementChild.style.transform = `scaleX(${Math.max(0, Math.min(1, (deadline - Date.now()) / state.limitMs))})`;
    const share = clip && audio.duration ? (audio.currentTime / audio.duration) * 100 : 0;
    $('progress')?.setAttribute('stroke-dasharray', `${share} 100`);
  }
  requestAnimationFrame(tick);
})();

// ---------- Bedienung ----------

const actions = {
  rules: () => $('rules').showModal(),
  switchEntry: () => { setEntry(entry === 'create' ? 'code' : 'create'); $(entry === 'code' ? 'code' : 'name').focus(); },
  resume: () => { unlockAudio(); connect(store(localStorage, 'zr-last')); },
  play: () => { if (audio.paused) audio.play().catch(() => toast('Der Song lässt sich nicht abspielen.')); else audio.pause(); },
  mute: () => {
    muted = !muted;
    audio.muted = muted;
    store(localStorage, 'zr-muted', muted);
    render();
  },
  async leave() {
    if (!confirm('Spiel verlassen? Deine Karten gehen dabei verloren.')) return;
    if (await send('leave')) goHome();
  },
  async share() {
    const url = `${location.origin}/?raum=${state.code}`;
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'Zeitrille', text: 'Spiel mit mir Zeitrille! Tippe auf den Link und gib deinen Namen ein:', url });
      else { await navigator.clipboard.writeText(url); toast('Link kopiert.'); }
    } catch (e) { if (e.name !== 'AbortError') toast(`Link zum Teilen: ${url}`); }
  },
  remove: (el) => send('remove', { playerId: el.dataset.id }),
  gap(el) {
    pick = Number(el.dataset.gap);
    if (state.phase === 'guessing') send('answer', { gap: pick });
    if (state.phase === 'placing') send('aim', { gap: pick });
    render();
  },
  place: () => send('place', { gap: pick, guess: { title: $('g-title')?.value, artist: $('g-artist')?.value } }),
  claim: () => send('claim', { gap: pick }),
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const { act } = el.dataset;
  if (actions[act]) actions[act](el); else send(act);
});

document.addEventListener('change', (e) => {
  const key = e.target.dataset?.set;
  if (key) send('configure', { [key]: ['target', 'rounds'].includes(key) ? Number(e.target.value) : e.target.value });
});

document.addEventListener('toggle', (e) => { if (e.target.matches?.('[data-more]')) moreOpen = e.target.open; }, true);

function formError(message, field) {
  $('formerror').textContent = message ?? '';
  $('formerror').hidden = !message;
  if (field) $(field).focus();
}
$('entry').addEventListener('input', () => formError());

let entering = false;
$('entry').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (entering) return;
  const name = $('name').value.trim();
  const code = $('code').value.trim();
  const join = entry !== 'create';
  if (!name) return formError('Gib zuerst deinen Namen ein.', 'name');
  if (join && code.length !== 4) return formError('Der Code hat 4 Buchstaben.', 'code');
  formError();
  if (!join) unlockAudio();
  document.activeElement?.blur(); // Tastatur zu
  store(localStorage, 'zr-name', name);
  // Sofort zeigen, dass der Tipp ankam. Der kostenlose Server braucht nach einer Pause bis zu einer Minute.
  const button = $(join ? 'join' : 'create');
  const label = button.textContent;
  entering = true;
  button.textContent = 'Moment …';
  const slow = setTimeout(() => { button.textContent = 'Der Server wacht auf …'; }, 3000);
  try { connect(await post(join ? '/api/join' : '/api/create', { name, code, v: VERSION })); } catch (err) {
    if (err.status !== 409 || !refresh('409')) formError(err instanceof TypeError ? 'Keine Verbindung zum Server.' : err.message);
  } finally {
    clearTimeout(slow);
    button.textContent = label;
    entering = false;
  }
});

const saved = store(sessionStorage, 'zr-me');
const link = new URLSearchParams(location.search).get('raum')?.toUpperCase();
// Ein neuer Einladungslink zählt mehr als ein altes Spiel in diesem Tab.
if (saved && (!link || link === saved.code)) connect(saved); else showHome();

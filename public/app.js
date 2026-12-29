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
let pick = null; // gewählte Lücke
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

function syncAudio() {
  const wanted = state?.phase === 'over' ? null : state?.clip ?? null;
  if (wanted === clip) return;
  clip = wanted;
  audio.pause();
  if (!clip) return;
  audio.src = `/api/audio/${clip}`;
  audio.play().catch(() => {}); // Dann zeigt die Platte den Abspielknopf.
}
for (const e of ['play', 'pause', 'ended']) audio.addEventListener(e, () => renderDisc());

// ---------- Verbindung ----------

async function post(path, data) {
  const res = await fetch(path, { method: 'POST', body: JSON.stringify(data) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? 'Der Server antwortet nicht.');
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
  stream.onerror = () => { if (stream?.readyState === EventSource.CLOSED) goHome('Der Raum ist nicht mehr offen.'); };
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
  const wanted = new URLSearchParams(location.search).get('raum');
  if (wanted) $('code').value = wanted.slice(0, 4).toUpperCase();
  $('name').value ||= store(localStorage, 'zr-name') ?? '';
  const last = store(localStorage, 'zr-last');
  $('resume').hidden = !last;
  if (last) $('resume').innerHTML = `<button class="btn" data-act="resume">Zurück in Raum ${esc(last.code)}</button>`;
}

function update(next) {
  const newSong = next.clip !== state?.clip || next.phase !== state?.phase;
  if (next.phase === 'claiming' && next.msLeft !== null) deadline = Date.now() + next.msLeft;
  state = next;
  if (newSong) pick = null;
  syncAudio();
  render();
}

const player = (id) => state.players.find((p) => p.id === id);
const isHost = () => state.hostId === me.id;
const isActive = () => state.activeId === me.id;
const cards = (n) => (n === 1 ? '1 Karte' : `${n} Karten`);
const chipDots = (n) => `<span class="chips" role="img" aria-label="${n} Chips">${'<i></i>'.repeat(n)}</span>`;

function render() {
  $('home').hidden = true;
  $('room').hidden = false;
  const lobby = state.phase === 'lobby';
  $('lobby').hidden = !lobby;
  $('game').hidden = lobby;
  $('roomcode').textContent = state.code;
  $('mute').textContent = muted ? 'Ton an' : 'Ton aus';
  if (lobby) return renderLobby();
  renderPlayers();
  renderDisc();
  renderStatus();
  renderGuess();
  renderTracks();
  renderActions();
}

function renderLobby() {
  const { settings: s, players } = state;
  const people = players.map((p) => `<li><span>${esc(p.name)}${p.id === me.id ? ' (du)' : ''}</span>${p.id === state.hostId ? '<small class="soft">Host</small>' : ''}${isHost() && p.id !== me.id ? `<button class="link" data-act="remove" data-id="${p.id}">Entfernen</button>` : ''}</li>`).join('');
  const option = (v, label, current) => `<option value="${v}"${v === current ? ' selected' : ''}>${label}</option>`;
  const local = ['localhost', '127.0.0.1'].includes(location.hostname)
    ? '<p class="hint">Dieser Link geht nur auf diesem Computer. Öffne die Seite über die WLAN-Adresse aus dem Terminal, damit andere mitspielen können.</p>' : '';
  const right = isHost()
    ? `<label>Musik<select data-set="filter" data-focus="filter">${Object.entries(FILTER_NAMES).map(([v, l]) => option(v, l, s.filter)).join('')}</select></label>
       <label>Karten bis zum Sieg<select data-set="target" data-focus="target">${[5, 7, 10, 15].map((v) => option(v, v, s.target)).join('')}</select></label>
       <button class="btn main" data-act="start">${players.length > 1 ? 'Spiel starten' : 'Allein starten'}</button>`
    : `<p>${FILTER_NAMES[s.filter]}, ${s.target} Karten bis zum Sieg.</p><p class="soft">${esc(player(state.hostId)?.name ?? 'Der Host')} startet das Spiel.</p>`;
  html('lobby', `<section><h2>Euer Raumcode</h2><p class="bigcode">${state.code}</p><button class="btn" data-act="share">Einladung teilen</button>${local}</section>
    <section><h2>Im Raum</h2><ul class="people">${people}</ul></section><section class="settings">${right}</section>`);
}

function renderPlayers() {
  html('players', state.players.map((p) => `<li class="${p.id === state.activeId ? 'on' : ''}${p.online ? '' : ' off'}"><b>${esc(p.name)}</b><span class="count" title="Karten">${p.timeline.length}/${state.settings.target}</span>${chipDots(p.chips)}${p.online ? '' : '<small>offline</small>'}${isHost() && !p.online ? `<button data-act="remove" data-id="${p.id}" aria-label="${esc(p.name)} entfernen">✕</button>` : ''}</li>`).join(''));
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
      : '<path d="M184 174l40 26-40 26z" fill="var(--ink)"/>';
  html('disc', `<svg viewBox="0 0 400 400" aria-hidden="true"><circle cx="200" cy="200" r="198" fill="#071712"/><g class="turn">${rings('groove', lit)}<path d="M200 12v44" stroke="var(--chalk-soft)" stroke-width="3"/></g><g class="label"><circle cx="200" cy="200" r="66" fill="${lit ? `var(--d${lit})` : 'var(--chalk)'}"/>${center}</g><circle id="progress" cx="200" cy="200" r="194" fill="none" stroke="var(--lamp)" stroke-width="7" pathLength="100" stroke-dasharray="0 100" transform="rotate(-90 200 200)"/></svg>`);
  $('disc').className = `disc${playing ? ' playing' : ''}${song ? ' open' : ''}`;
  $('disc').disabled = !clip;
  $('disc').setAttribute('aria-label', playing ? 'Pause' : 'Song abspielen');
}

function renderStatus() {
  const a = player(state.activeId);
  const name = esc(a?.name ?? '');
  const { phase, result: r, song } = state;
  let out = '';
  if (phase === 'loading') {
    out = state.error ? `<h2>Keine Musik</h2><p class="bad">${esc(state.error)}</p>` : `<h2>${isActive() ? 'Du bist dran' : `${name} ist dran`}</h2><p class="soft">Der Song wird geladen.</p>`;
  } else if (phase === 'placing') {
    out = isActive()
      ? `<h2>Du bist dran</h2><p>${pick === null ? 'Hör zu und wähle unten die Lücke, in die der Song gehört.' : 'Passt die Lücke? Dann leg die Karte.'}</p>`
      : `<h2>${name} ist dran</h2><p>Hör mit. Gleich kannst du dagegenhalten.</p>`;
  } else if (phase === 'claiming') {
    const open = state.waitingFor.includes(me.id);
    out = open
      ? `<h2>Liegt ${name} richtig?</h2><p>Wenn nicht, wähle eine andere Lücke. Das kostet einen Chip.</p>`
      : `<h2>Gleich wird aufgedeckt</h2><p class="soft">Noch am Überlegen: ${state.waitingFor.map((id) => esc(player(id).name)).join(', ')}</p>`;
  } else if (phase === 'reveal' && song) {
    const to = player(r.cardTo);
    let text = r.right
      ? `${isActive() ? 'Du behältst' : `${name} behält`} die Karte.`
      : to ? `Falsche Lücke. ${to.id === me.id ? 'Du schnappst dir' : `${esc(to.name)} schnappt sich`} die Karte.`
        : 'Falsche Lücke. Niemand bekommt die Karte.';
    if (r.bonus) text += ' Titel und Interpret stimmen: 1 Chip dazu.';
    else if (r.guessed) text += ' Titel und Interpret waren nicht beide richtig.';
    out = `<h2>${esc(song.title)}</h2><p class="artist">${esc(song.artist)}, ${song.year}</p><p class="${r.right || to ? '' : 'bad'}">${text}</p>${song.link ? `<p><a class="link" href="${esc(song.link)}" target="_blank" rel="noopener">Bei Apple Music anhören</a></p>` : ''}`;
  } else if (phase === 'over') {
    const w = player(state.winnerId);
    const list = [...state.players].sort((x, y) => (y.id === state.winnerId) - (x.id === state.winnerId) || y.timeline.length - x.timeline.length || y.chips - x.chips);
    out = `<h2>${w?.id === me.id ? 'Du hast gewonnen!' : `${esc(w?.name ?? 'Niemand')} gewinnt!`}</h2><ol class="ranking">${list.map((p) => `<li><span>${esc(p.name)}</span><span>${cards(p.timeline.length)}</span></li>`).join('')}</ol>`;
  }
  html('status', out);
  $('timer').hidden = phase !== 'claiming';
}

function renderGuess() {
  const on = state.phase === 'placing' && isActive();
  html('guess', on ? `<div class="guess" data-clip="${state.clip}"><p>Erkannt? Titel und Interpret bringen einen Chip.</p><input id="g-title" aria-label="Titel" placeholder="Titel" maxlength="80" autocomplete="off"><input id="g-artist" aria-label="Interpret" placeholder="Interpret" maxlength="80" autocomplete="off"></div>` : '');
}

function cardHtml(song, fresh) {
  return `<div class="card${fresh ? ' new' : ''}" style="--c:var(--d${decade(song.year)})"><strong>${song.year}</strong><span>${esc(song.title)}</span><small>${esc(song.artist)}</small></div>`;
}

function renderTracks() {
  const { phase, result: r, song } = state;
  const owner = phase === 'over' ? player(state.winnerId) : player(state.activeId);
  if (!owner) return;
  const choosing = (phase === 'placing' && isActive()) || (phase === 'claiming' && state.waitingFor.includes(me.id));
  const placed = phase === 'placing' && isActive() ? pick : state.gap;
  const showGhosts = ['placing', 'claiming'].includes(phase) || (phase === 'reveal' && !r.right);
  const slot = (i) => {
    if (!showGhosts) return '';
    if (placed === i) return `<div class="ghost${phase === 'reveal' ? ' wrong' : ''}" data-ghost><b>${phase === 'reveal' ? '✕' : '?'}</b>${phase === 'placing' && isActive() ? '' : esc(owner.name)}</div>`;
    const claim = state.claims.find((c) => c.gap === i);
    if (claim) {
      const hit = phase === 'reveal' && r.cardTo === claim.playerId;
      return `<div class="ghost claimed"><b>${phase === 'reveal' ? (hit ? '✓' : '✕') : '!'}</b>${esc(player(claim.playerId)?.name ?? '')}</div>`;
    }
    if (!choosing) return '';
    if (phase === 'claiming' && pick === i) return '<div class="ghost claimed" data-ghost><b>!</b>Du</div>';
    const [before, after] = [owner.timeline[i - 1], owner.timeline[i]];
    const label = !before ? `Vor ${after?.year}` : !after ? `Nach ${before.year}` : `Zwischen ${before.year} und ${after.year}`;
    return `<button class="gap" data-act="gap" data-gap="${i}" data-focus="gap${i}" aria-label="${label}">+</button>`;
  };
  $('trackname').textContent = owner.id === me.id ? 'Dein Zeitstrahl' : `Zeitstrahl von ${owner.name}`;
  const fresh = phase === 'reveal' ? song?.key : null;
  const changed = html('strip', owner.timeline.map((s, i) => slot(i) + cardHtml(s, s.key === fresh)).join('') + slot(owner.timeline.length));
  if (changed) {
    const target = $('strip').querySelector('[data-ghost], .new');
    const strip = $('strip');
    if (target) strip.scrollTo({ left: target.offsetLeft - strip.offsetLeft - (strip.clientWidth - target.clientWidth) / 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  const mine = player(me.id);
  html('mine', mine && owner.id !== me.id ? `<h2>Dein Zeitstrahl</h2><div class="strip">${mine.timeline.map((s) => cardHtml(s, s.key === fresh)).join('')}</div>` : '');
}

function renderActions() {
  const { phase } = state;
  const chips = player(me.id)?.chips ?? 0;
  const btn = (act, label, main, disabled) => `<button class="btn${main ? ' main' : ''}" data-act="${act}" data-focus="${act}"${disabled ? ' disabled' : ''}>${label}</button>`;
  let out = '';
  if (phase === 'placing' && isActive()) {
    out = btn('place', 'Karte legen', true, pick === null)
      + btn('skipSong', 'Anderer Song <span class="cost">(1 Chip)</span>', false, chips < 1)
      + btn('buySafe', 'Sicher legen <span class="cost">(3 Chips)</span>', false, chips < 3);
  } else if (phase === 'claiming' && state.waitingFor.includes(me.id)) {
    out = btn('claim', 'Dagegenhalten', true, pick === null) + btn('pass', 'Passt so');
  } else if (phase === 'reveal') {
    out = isActive() || isHost() ? btn('next', state.winnerId ? 'Zum Ergebnis' : 'Nächster Zug', true) : '';
  } else if (phase === 'over') {
    out = isHost() ? btn('lobby', 'Neue Runde', true) : '<p class="soft">Der Host kann eine neue Runde öffnen.</p>';
  } else if (phase === 'loading' && state.error) {
    out = btn('retry', 'Noch einmal versuchen', true);
  }
  if (isHost() && !isActive() && phase === 'placing') out += btn('skipTurn', 'Zug überspringen');
  html('actions', out);
}

(function tick() {
  if (state) {
    if (state.phase === 'claiming') $('timer').firstElementChild.style.transform = `scaleX(${Math.max(0, Math.min(1, (deadline - Date.now()) / state.claimMs))})`;
    const share = clip && audio.duration ? (audio.currentTime / audio.duration) * 100 : 0;
    $('progress')?.setAttribute('stroke-dasharray', `${share} 100`);
  }
  requestAnimationFrame(tick);
})();

// ---------- Bedienung ----------

const actions = {
  rules: () => $('rules').showModal(),
  resume: () => { unlockAudio(); connect(store(localStorage, 'zr-last')); },
  play: () => { if (audio.paused) audio.play().catch(() => toast('Der Song lässt sich nicht abspielen.')); else audio.pause(); },
  mute: () => {
    muted = !muted;
    audio.muted = muted;
    store(localStorage, 'zr-muted', muted);
    render();
  },
  async leave() {
    if (!confirm('Raum verlassen? Deine Karten gehen dabei verloren.')) return;
    if (await send('leave')) goHome();
  },
  async share() {
    const url = `${location.origin}/?raum=${state.code}`;
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'Zeitrille', text: `Spiel mit im Raum ${state.code}`, url });
      else { await navigator.clipboard.writeText(url); toast('Link kopiert.'); }
    } catch (e) { if (e.name !== 'AbortError') toast(`Link zum Teilen: ${url}`); }
  },
  remove: (el) => send('remove', { playerId: el.dataset.id }),
  gap(el) {
    pick = Number(el.dataset.gap);
    if (state.phase === 'placing') send('aim', { gap: pick });
    render();
  },
  place: () => send('place', { gap: pick, guess: { title: $('g-title').value, artist: $('g-artist').value } }),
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
  if (key) send('configure', { [key]: key === 'target' ? Number(e.target.value) : e.target.value });
});

$('entry').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('name').value.trim();
  const code = $('code').value.trim();
  // Enter-Taste: mit Code beitreten, ohne Code einen Raum öffnen.
  const byKey = e.submitter?.value === 'join' && !code && document.activeElement !== e.submitter;
  const join = e.submitter?.value === 'join' && !byKey;
  if (join && code.length !== 4) { $('code').focus(); return toast('Der Raumcode hat 4 Buchstaben.'); }
  unlockAudio();
  store(localStorage, 'zr-name', name);
  try { connect(await post(join ? '/api/join' : '/api/create', { name, code })); } catch (err) {
    toast(err instanceof TypeError ? 'Keine Verbindung zum Server.' : err.message);
  }
});

const saved = store(sessionStorage, 'zr-me');
if (saved) connect(saved); else showHome();

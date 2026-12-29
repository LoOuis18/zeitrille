import { readFileSync } from 'node:fs';

/** Vereinfacht Titel/Namen, damit "Männer (Live)" und "maenner" vergleichbar werden. */
export function norm(s) {
  return String(s)
    .toLowerCase()
    .replace(/[([].*?[)\]]/g, ' ')
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' ').replace(/['’`´]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(the|and|und|feat|ft)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

export function loadSongs(url) {
  return readFileSync(url, 'utf8').split('\n')
    .filter((l) => l.trim() && !l.startsWith('#'))
    .map((l) => {
      const [year, artist, title, lang] = l.split('|');
      return { key: `${artist}|${title}`, year: Number(year), artist, title, de: lang === 'de' };
    });
}

const UNWANTED = /\b(karaoke|tribute|covers?|live|unplugged|remix(es)?|vs|rmx|country mix|hippy|mixed|instrumental|made famous|in the style|acoustic|akustik|demo|sped up|slowed|re-?recorded|orchestr\w*|medley|lullab\w*|piano|workout|8d|hommage|wedding|extended|en fran.ais)\b/i;
// "Single Version" oder "Remastered Version" sind Originalaufnahmen, "Disco Version 1977" nicht.
const OTHER_VERSION = /(?<!single |original |album |lp |remastered |mono |stereo )\b(version|fassung)\b/i;

/** Sucht bei Apple die Originalaufnahme mit Hörprobe. Gibt null zurück, wenn nichts sicher passt. */
export async function findTrack(song) {
  return (await searchStore(song, 'DE')) ?? searchStore(song, 'US');
}

async function searchStore(song, country) {
  const term = `${song.artist} ${song.title}`.replace(/["()&|]/g, ' ');
  const url = `https://itunes.apple.com/search?${new URLSearchParams({ term, media: 'music', entity: 'song', limit: '50', country })}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`Apple antwortet mit ${res.status}`);
  const { results } = await res.json();
  const title = norm(song.title) || norm(song.title.replace(/[()]/g, ''));
  const artists = song.artist.split(/ & |, /).map(norm).filter(Boolean);
  const hits = results.filter((r) => {
    if (!r.previewUrl || !r.trackName) return false;
    const t = norm(r.trackName);
    const a = norm(r.artistName);
    return (t === title || t.startsWith(`${title} `)) && artists.some((x) => ` ${a} `.includes(` ${x} `) || ` ${x} `.includes(` ${a} `));
  });
  const rate = (r) => {
    const extra = `${r.trackName} ${r.collectionName}`.toLowerCase().replace(song.title.toLowerCase(), '');
    const y = Number(r.releaseDate?.slice(0, 4)) || 9999;
    return (UNWANTED.test(extra) || OTHER_VERSION.test(r.trackName) ? 1000 : 0) + Math.abs(y - song.year) + (norm(r.trackName) === title ? 0 : 5);
  };
  hits.sort((a, b) => rate(a) - rate(b));
  const r = hits[0];
  if (!r || rate(r) >= 1000) return null;
  return { preview: r.previewUrl, link: r.trackViewUrl, found: `${r.artistName} – ${r.trackName} [${r.collectionName}]`, appleYear: Number(r.releaseDate?.slice(0, 4)) };
}

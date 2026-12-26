// Turns a request in plain words into music: an artist, a song, an album, a playlist or a style.
import { get } from './core.js'

const plain = t => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const title = t => plain(t.replace(/ - .*$| [([](feat|with|ft)\b.*$/i, ''))
/** 0 to 1: how alike two names are, so a typo still finds the artist. */
export function alike(a, b) {
  if (!a || !b) return 0
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] !== b[j - 1])); row = next }
  return 1 - row[b.length] / Math.max(a.length, b.length)
}
const START = /^(hey|hi|ok|dj|please|can you|could you|would you|i want( to (hear|listen to))?|i d like( to hear)?|let s hear|play( me)?|put on|give me|listen to|find( me)?|some(thing)?|songs? (by|from)|music (by|from)|by|the song|the artist|the album|the playlist|soita|laita|haluan( kuunnella)?|kappale|artisti)\s+/
const END = /\s+(please|songs?|music|tracks?|kiitos|musiikkia|biiseja|biisi)$/
export function ask(text) {
  // "Song - Artist" is a separator, but only with spaces around it.
  let t = plain(text.replace(/\s[-–—]\s/g, ' by ')), was
  do { was = t; t = t.replace(START, '').replace(END, '') } while (t !== was)
  return t || plain(text)
}
const GENRES = ['pop', 'rock', 'hip hop', 'rap', 'electronic', 'metal', 'indie', 'r and b', 'jazz', 'classical', 'folk', 'punk', 'soul', 'house', 'techno', 'ambient', 'country', 'latin', 'k pop', 'reggae', 'blues', 'disco', 'funk']
const MOODS = /\b(calm|chill|relax\w*|sad|happy|sleep\w*|study\w*|focus|party|workout|gym|running|driving|road ?trip|romantic|love|angry|rainy|summer|winter|christmas|morning|night|dinner|cooking|hits|best of|mix|vibes?|mood|day|instrumental|acoustic|lofi|lo fi|piano|guitar)\b/
/** Only what the words really say: a genre and a decade, if nothing else is asked for. */
export function style(q) {
  const m = q.match(/\b(?:(19|20)?(\d)0) ?s\b/), from = m && +((m[1] ?? (m[2] < 3 ? '20' : '19')) + m[2] + '0')
  const genre = GENRES.filter(g => (' ' + q + ' ').includes(' ' + g + ' ')).sort((a, b) => b.length - a.length)[0]
  const rest = q.replace(m?.[0] ?? '', '').replace(genre ?? '', '').trim()
  const filter = [genre && `genre:"${genre.replace('r and b', 'r&b').replace('k pop', 'k-pop')}"`, from && `year:${from}-${from + 9}`].filter(Boolean).join(' ')
  return { filter: rest ? '' : filter, mood: !!(genre || from || MOODS.test(q)) }
}

const search = (q, type, offset = 0) => get(`/search?q=${encodeURIComponent(q)}&type=${type}&limit=10&offset=${offset}`, 60)
const items = r => (r?.items ?? []).filter(Boolean)
const pages = async (q, n = 3) => (await Promise.all(Array.from({ length: n }, (_, i) => search(q, 'track', i * 10).catch(() => null)))).flatMap(r => items(r?.tracks))
export const once = tracks => [...new Map(tracks.filter(t => t.is_playable !== false).map(t => [title(t.name) + t.artists[0]?.id, t])).values()].slice(0, 25)
const songsBy = async a => once((await pages(`artist:"${a.name}"`)).filter(t => t.artists.some(x => x.id === a.id)))

const KIND = {
  artist: a => ({ label: `${a.name}, artist`, load: async () => { const set = await songsBy(a); return set.length ? { title: a.name, set, line: `Here's ${a.name}, starting with ${set[0].name}.` } : { title: a.name, set: [], context: a.uri, line: `Here's ${a.name}.` } } }),
  track: t => ({ label: `${t.name}, song by ${t.artists[0]?.name}`, load: async () => ({ title: t.name, set: once([t, ...await songsBy(t.artists[0]).catch(() => [])]), line: `${t.name}, by ${t.artists[0]?.name}. More from them after this.` }) }),
  album: a => ({ label: `${a.name}, album`, load: async () => ({ title: a.name, set: [], context: a.uri, shuffle: false, line: `The album ${a.name}, by ${a.artists[0]?.name}, from the start.` }) }),
  playlist: p => ({ label: `${p.name}, playlist`, load: async () => ({ title: p.name, set: [], context: p.uri, shuffle: true, line: `I found a playlist for that: ${p.name}.` }) }),
}
const songs = (q, set) => ({ label: `Songs for “${q}”`, load: async () => ({ title: q, set, line: `${q}, coming up. First, ${set[0].artists[0]?.name}.` }) })

/** The best answer, and up to three others. */
export async function djFind(text) {
  const q = ask(text), { filter, mood } = style(q), found = []
  const add = (score, kind, x) => x && found.push({ score, uri: x.uri, ...KIND[kind](x) })
  const near = q.match(/^(?:like|similar to|same as|kuten) (.+)$/)?.[1]
  const [name, who] = q.match(/^(.+) by (.+)$/)?.slice(1) ?? []
  const [all, exact, own, styled] = await Promise.all([
    search(near ? `${near} radio` : q, 'track,artist,album,playlist'), name && search(`track:"${name}" artist:"${who}"`, 'track').catch(() => null),
    get('/me/playlists?limit=50').catch(() => null), filter && pages(filter, 2),
  ])
  for (const p of items(own)) add(alike(plain(p.name), q) >= .85 ? 1.2 : 0, 'playlist', p)
  for (const t of [...items(exact?.tracks), ...items(all.tracks)]) {
    const n = title(t.name), a = plain(t.artists[0]?.name ?? '')
    add(name ? (alike(n, name) + Math.max(...t.artists.map(x => alike(plain(x.name), who)))) / 2 + .05 : Math.max(alike(n, q) - .04, alike(`${n} ${a}`, q), alike(`${a} ${n}`, q)), 'track', t)
  }
  // "Mood" words are also song titles. People who type "workout" want a playlist.
  if (mood && !name) found.forEach(f => { if (f.score < 1.2) f.score *= .7 })
  for (const a of items(all.artists)) add(alike(plain(a.name), q) * (mood ? .85 : 1), 'artist', a)
  for (const a of items(all.albums)) add(Math.max(alike(title(a.name), q), alike(`${title(a.name)} ${plain(a.artists[0]?.name ?? '')}`, q)) - .08, 'album', a)
  const words = (near ?? q).split(' ')
  for (const p of items(all.playlists)) {
    const n = ` ${plain(p.name)} `, size = p.items?.total ?? p.tracks?.total ?? 50
    add((words.filter(w => n.includes(` ${w} `)).length / words.length) * (mood || near ? .95 : .72) - (size < 10 ? .2 : 0), 'playlist', p)
  }
  const tracks = once(styled || [])
  if (tracks.length > 2) found.push({ score: .8, uri: 'style', ...songs(q, tracks) })
  // Nothing by that name: whatever Spotify ranks first is a better guess than giving up.
  const loose = once(items(all.tracks))
  if (loose.length) found.push({ score: .5, uri: 'loose', ...songs(q, loose) })
  const best = [...new Map(found.filter(f => f.score >= .5).sort((a, b) => b.score - a.score).map(f => [f.label, f]).reverse()).values()].sort((a, b) => b.score - a.score)
  return { found: best[0], others: best.slice(1, 4) }
}

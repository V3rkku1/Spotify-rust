// Kaiku's own DJ. Spotify's has no public API, and its terms keep its data out of AI models,
// so sets come from your listening by simple rules, spoken by a voice built into Windows.
import { $, h, icon, get, act, norm, toast } from './core.js'
import { S, play, pause, position, volume } from './player.js'

const SIZE = 5
export const dj = { on: false, line: '', set: [], title: '' }
const played = new Set()
let order = [], busy = false, seen = false, last = false, run = 0, voices = [], name = ''
const any = a => a[Math.floor(Math.random() * a.length)]
const mix = a => a.map(x => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1])
const changed = () => dispatchEvent(new Event('dj'))
export const djName = n => { name = n ?? '' }

const top = (what, range) => get(`/me/top/${what}?limit=50&time_range=${range}`, 60).then(r => r.items)
const find = (q, offset = 0) => get(`/search?q=${encodeURIComponent(q)}&type=track&limit=10&offset=${offset}`, 60).then(r => r.tracks.items.filter(Boolean))
const by = t => t.artists[0]?.name ?? 'someone new'

/** Each returns a set and what to say about it. */
const IDEAS = {
  async lately() {
    return ['On repeat', await top('tracks', 'short_term'), t => any([`You can't stop playing these lately. Starting with ${t.name}.`, `Straight to your current favorites. Here's ${by(t)}.`])]
  },
  async back() {
    const now = new Set((await top('tracks', 'short_term')).map(t => t.uri))
    return ['Throwback', (await top('tracks', 'long_term')).filter(t => !now.has(t.uri)), t => any([`Let's go back a bit. You used to play ${by(t)} all the time.`, `Remember this one? ${t.name}, by ${by(t)}.`])]
  },
  async liked() {
    const { total } = await get('/me/tracks?limit=50')
    const r = await get(`/me/tracks?limit=50&offset=${Math.floor(Math.random() * Math.ceil(total / 50)) * 50}`)
    return ['From your liked songs', r.items.map(i => i.track), t => any([`I dug through your liked songs and found ${t.name}.`, `You saved these and maybe forgot about them. First, ${by(t)}.`])]
  },
  async fresh() {
    const artists = mix(await top('artists', 'medium_term')).slice(0, 4), year = Date.now() - 365 * 864e5
    const news = await Promise.all(artists.map(async a => {
      const newest = (await get(`/artists/${a.id}/albums?include_groups=album,single&limit=10`, 60)).items.filter(x => new Date(x.release_date) > year).sort((a, b) => b.release_date.localeCompare(a.release_date))[0]
      return newest ? (await get(`/albums/${newest.id}/tracks?limit=50`, 60)).items.slice(0, 2).map(t => ({ ...t, album: newest })) : []
    }))
    return ['New from your artists', news.flat(), t => any([`Something newer now, from artists you love. This is ${by(t)}.`, `Have you heard the latest from ${by(t)}? Here's ${t.name}.`])]
  },
  async deep() {
    const a = any(await top('artists', 'medium_term')), known = new Set((await top('tracks', 'long_term')).map(t => t.uri))
    const all = await Promise.all([0, 10, 20].map(o => find(`artist:"${a.name}"`, o)))
    return [`More ${a.name}`, all.flat().filter(t => !known.has(t.uri) && t.artists.some(x => x.id === a.id)), () => any([`You like ${a.name}. These are ones you haven't played as much.`, `Time to go deeper into ${a.name}.`])]
  },
  async genre() {
    const g = any((await top('artists', 'medium_term')).flatMap(a => a.genres ?? []))
    return g ? [g, await find(`genre:"${g}"`, 10 * Math.floor(Math.random() * 4)), t => any([`Your taste says ${g}, so here's some you may not know. First up, ${by(t)}.`, `Let's explore some ${g}.`])] : ['', []]
  },
}

const GENRES = ['pop', 'rock', 'hip hop', 'rap', 'electronic', 'metal', 'indie', 'r&b', 'jazz', 'classical', 'folk', 'punk', 'soul', 'house', 'techno', 'ambient', 'country', 'latin', 'k-pop', 'reggae', 'blues', 'disco', 'funk']
/** "90s rock" becomes a genre and a year range; anything else is searched as written. */
export function wish(text) {
  const t = text.toLowerCase(), decade = t.match(/\b(?:(19|20)?(\d)0)['’]?s\b/), genre = GENRES.filter(g => new RegExp(`(^|\\W)${g}($|\\W)`).test(t)).sort((a, b) => b.length - a.length)[0]
  const from = decade && +((decade[1] ?? (decade[2] < 3 ? '20' : '19')) + decade[2] + '0')
  return genre || from ? [genre && `genre:"${genre}"`, from && `year:${from}-${from + 9}`].filter(Boolean).join(' ') : text
}

/** Talks over the start of the song, with the music turned down. */
function say(text) {
  dj.line = text; changed()
  if (localStorage.djVoice === 'off' || !window.speechSynthesis) return
  speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(text), full = S.volume, low = Math.round(full * .35)
  u.voice = voices.find(v => v.name === localStorage.djVoice) ?? voices.find(v => v.default) ?? null
  let started
  // Only undo our own change: the listener may have moved the slider meanwhile.
  const back = () => { if (started && S.volume === low) volume(full); started = false }
  u.onstart = () => { started = true; volume(low) }
  u.onend = u.onerror = back
  setTimeout(back, 15e3)
  speechSynthesis.speak(u)
}
const listVoices = () => { voices = window.speechSynthesis?.getVoices().filter(v => v.localService) ?? []; changed() }
listVoices()
window.speechSynthesis?.addEventListener?.('voiceschanged', listVoices)

const pickSet = tracks => mix([...new Map(tracks.filter(t => t && !played.has(t.uri) && t.is_playable !== false).map(t => [t.uri, t])).values()]).slice(0, SIZE)

async function idea() {
  // Go through every kind before repeating one. Some are empty for new accounts.
  for (let i = 0; i < Object.keys(IDEAS).length * 2; i++) {
    if (!order.length) order = mix(Object.keys(IDEAS))
    try {
      const [title, tracks, talk] = await IDEAS[order.pop()](), set = pickSet(tracks)
      if (set.length > 2) return { title, set, line: talk(set[0]) }
    } catch (e) { if (e?.status === 401 || e?.status === 429) throw e }
  }
  if (played.size) { played.clear(); return idea() }
  throw new Error('The DJ needs some listening history first. Play or save a few songs, or make a request.')
}
async function next(made) {
  if (busy) return
  busy = true
  const mine = run
  try {
    const s = await (made ?? idea())
    if (mine !== run) return
    const first = !dj.on
    await play({ uris: s.set.map(t => t.uri), shuffle: false })
    if (mine !== run) return
    s.set.forEach(t => played.add(t.uri))
    Object.assign(dj, { on: true, set: s.set.map(norm), title: s.title })
    seen = last = false
    const hour = new Date().getHours()
    say((first ? `${hour < 5 ? 'Still up' : hour < 12 ? 'Good morning' : hour < 18 ? 'Hey' : 'Good evening'}${name ? `, ${name}` : ''}. ` : '') + s.line)
  } finally { busy = false; changed() }
}
export const start = () => next()
export function stop() { run++; dj.on = false; dj.line = ''; window.speechSynthesis?.cancel(); changed() }
export async function request(text) {
  const q = wish(text), tracks = (await Promise.all([0, 10].map(o => find(q, o)))).flat(), set = pickSet(tracks)
  if (!set.length) throw new Error(`The DJ found nothing for “${text}”.`)
  await next({ title: text, set, line: any([`You asked for ${text}. Here's ${by(set[0])}.`, `${text}, coming up.`]) })
}

// Spotify may play another release of the same song, with its own address.
const same = t => S.item && (t.uri === S.item.uri || t.name === S.item.name && by(t) === by(S.item))
const advance = () => next().catch(e => { stop(); toast(e?.message ?? String(e)) })
setInterval(() => {
  if (!dj.on || busy || !S.item) return
  const at = dj.set.findIndex(same)
  if (at >= 0) {
    seen = true; last = at === dj.set.length - 1
    if (last && S.item.dur - position() < 900) { last = false; advance() }
  } else if (seen) last ? advance() : stop() // past the end of the set, or the listener chose something else
}, 500)

export function djPage() {
  const orb = h('.orb', { ariaHidden: 'true' }, h('i'), h('i'), h('i')), text = h('p.says', { role: 'status' }), title = h('p.dim')
  const main = h('button.solid', { onclick: act(async () => { if (dj.on) { stop(); await pause() } else { main.disabled = true; try { await start() } finally { main.disabled = false } } }) })
  const other = h('button.quiet', { onclick: act(() => next()) }, icon('shuffle'), 'Change it up')
  const ask = h('input', { placeholder: 'Ask for something: 90s rock, calm piano, an artist…', ariaLabel: 'Request', required: true, maxLength: 80 })
  const voice = h('select', { ariaLabel: 'DJ voice', onchange: () => { localStorage.djVoice = voice.value; if (voice.value === 'off') window.speechSynthesis?.cancel() } })
  const list = h('div')
  const draw = () => {
    if (orb.dataset.shown && !orb.isConnected) return ['dj', 'playing'].forEach(e => removeEventListener(e, draw))
    orb.classList.toggle('live', dj.on && S.playing)
    text.textContent = dj.on ? dj.line : 'Your own radio, from the music you play and love.'
    title.textContent = dj.on ? dj.title : ''
    main.textContent = dj.on ? 'Stop the DJ' : 'Start the DJ'
    other.hidden = !dj.on
    list.replaceChildren(...dj.on ? dj.set.map(t => h(same(t) ? 'span.chip.on' : 'span.chip', null, `${t.name} · ${by(t)}`)) : [])
    voice.replaceChildren(...[['', 'Default voice'], ...voices.map(v => [v.name, v.name]), ['off', 'No voice, text only']].map(([value, t]) => h('option', { value, selected: value === (localStorage.djVoice ?? '') }, t)))
  }
  draw()
  addEventListener('dj', draw); addEventListener('playing', draw)
  queueMicrotask(() => { orb.dataset.shown = 1 })
  return [h('.dj', null, orb, h('h1', null, 'DJ'), title, text, h('.bar', null, main, other),
    h('form.bar', { onsubmit: act(async e => { e.preventDefault(); await request(ask.value.trim()); ask.value = '' }) }, ask, h('button.quiet', null, 'Ask')), h('.bar', { ariaLabel: 'Ideas' }, ['80s pop', '90s rock', 'Calm piano', 'Hip hop', 'House', 'Jazz'].map(t => h('button.chip', { type: 'button', onclick: act(() => request(t)) }, t))),
    list, h('label', null, 'Voice ', voice))]
}

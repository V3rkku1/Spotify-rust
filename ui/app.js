import { $, h, icon, toast, act, reason, api, get, recall, write, forget, invoke, throttle, norm, pic, time, pick, idOf, hrefOf, plural, menu, under, dialog, BASE } from './core.js'
import { tint } from './glass.js'
import { lyricsPage, lyricsCard } from './lyrics.js'
import { DEFAULTS, clean, prefs, look, loadTheme, themePage, turnPage, fly, morph, morphs, gallery, everyday, slide, list, opt, group, flip, choose } from './theme.js'
import { djPage, djName, mix, find } from './dj.js'
import { once } from './find.js'
import { S, engine, play, playNext, current, queueAdd, toggle, skip, seek, volume, like, mute, position, until, latest, startEngine, rememberVolume, expired, setSignedIn, loadQueue, devices, played } from './player.js'

let me = {}
const page = $('#page')
const enc = encodeURIComponent
const link = uri => `https://open.spotify.com/${uri.split(':').slice(1).join('/')}`
const canEdit = p => p.owner?.id === me.id || p.collaborative
const DAY = new Intl.DateTimeFormat([], { dateStyle: 'medium', timeZone: 'UTC' }) // made once: a new one for every row took 10 ms per list
const day = d => d?.length === 10 ? DAY.format(new Date(d)) : d // some only have a year
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n))
const wait = () => h('.ghosts', { role: 'status', ariaLabel: 'Loading' }, Array.from({ length: 7 }, () => h('i')))

// ---- library state
async function saved(uris) {
  const out = []
  for (let i = 0; i < uris.length; i += 40) out.push(...await get(`/me/library/contains?uris=${enc(uris.slice(i, i + 40).join())}`))
  return out
}
const setSaved = (uri, on) => write(on ? 'PUT' : 'DELETE', `/me/library?uris=${enc(uri)}`)
const unsaved = uri => toast('Removed from your library', () => setSaved(uri, true))
/** Heart/follow button that shows and toggles saved state. `state` is a boolean or a promise of one. */
function saveButton(uri, state, words) {
  let on = false
  const b = h('button', { ariaLabel: words ? null : 'Save' })
  const draw = () => { b.replaceChildren(words ? words[+on] : icon('heart', on)); b.classList.toggle('on', on); b.ariaPressed = on }
  if (words) b.className = 'quiet'
  Promise.resolve(state).then(v => { on = !!v; draw() }, () => {})
  b.onclick = act(async () => { await setSaved(uri, !on); on ? toast('Saved to your library') : unsaved(uri) })
  draw()
  b.dataset.save = uri; b.show = v => { on = v; draw() }
  return b
}
addEventListener('saved', ({ detail: d }) => document.querySelectorAll('[data-save]').forEach(b => { if (b.dataset.save === d.uri) b.show(d.on) }))

// ---- menus
async function myPlaylists() {
  const all = []
  for (let next = '/me/playlists?limit=50'; next;) { const r = await get(next); all.push(...r.items.filter(Boolean)); next = r.next }
  return all
}
const songsOf = id => `/playlists/${id}/items?limit=100&additional_types=track,episode`
const putSongs = async (id, uris) => { for (const some of chunks(uris, 100)) await write('POST', `/playlists/${id}/items`, { uris: some }) }
/** Adds songs, but asks first about ones the playlist already has. */
async function addInto({ id, name }, uris) {
  const have = new Set()
  // shortcut: only the first 2,000 songs are checked. Raise it if longer playlists matter.
  try { for (let next = songsOf(id), n = 0; next && n < 20; n++) { const r = await get(next); r.items.forEach(i => have.add((i.item ?? i.track)?.uri)); next = r.next } } catch { /* adding reports its own error */ }
  const put = list => act(async () => { $('#dlg').close(); await putSongs(id, list); toast(`Added to ${name}`) })
  const fresh = uris.filter(u => !have.has(u)), twice = uris.length - fresh.length
  if (!twice) return put(uris)()
  dialog('Already in this playlist', h('p', null, `“${name}” already has ${uris.length === 1 ? 'this song' : `${twice} of these ${uris.length} songs`}.`), h('.bar', null,
    fresh.length > 0 && h('button.solid', { onclick: put(fresh) }, `Add the ${fresh.length} new`), h('button.quiet', { onclick: put(uris) }, 'Add anyway'), h('button.quiet', { onclick: () => $('#dlg').close() }, 'Don’t add')))
}
async function addTo(uris) {
  const lists = (await myPlaylists()).filter(canEdit)
  const line = (cover, name, note, fn) => h('button.item', { onclick: act(fn) }, cover, h('div', null, h('b', null, name), note && h('p', null, note)))
  const box = h('.pickone', null, line(pic(null, 44, 'add'), 'New playlist…', '', () => editPlaylist(null, id => putSongs(id, uris))),
    lists.map(p => line(pic(p.images, 44), p.name, p.items?.total == null ? '' : plural(p.items.total, 'song'), () => { $('#dlg').close(); return addInto(p, uris) })))
  dialog('Add to playlist', lists.length > 8 && h('input', { type: 'search', placeholder: 'Find a playlist', ariaLabel: 'Find a playlist', oninput: e => { for (const b of box.children) b.hidden = !b.textContent.toLowerCase().includes(e.target.value.toLowerCase()) } }), box)
}
const share = uri => [
  ['Copy link', async () => { await navigator.clipboard.writeText(link(uri)); toast('Link copied') }, 'link'],
  ['Open in Spotify', () => invoke('open_spotify', { url: link(uri) }), 'open'],
]
const trackMenu = (t, extra = []) => [
  ['Add to queue', () => queueAdd(t.uri), 'sort'],
  /^spotify:(track|episode):/.test(t.uri) && ['Add to playlist…', () => addTo([t.uri]), 'add'],
  ...extra, '-',
  ...t.artists.slice(0, 3).filter(a => a.uri).map(a => [`Go to ${a.name}`, () => { location.hash = hrefOf(a.uri) }, 'person']),
  t.album?.uri && [`Go to ${t.album.name}`, () => { location.hash = hrefOf(t.album.uri) }, 'orb'],
  ...share(t.uri),
]

// ---- pieces
// Ctrl and Shift select songs, as in a file list.
let dragged = [], anchor
const songRows = () => [...page.querySelectorAll('.track[data-uri]:not([hidden])')], picked = () => songRows().filter(r => r.classList.contains('picked'))
const unpick = () => { page.querySelectorAll('.picked').forEach(r => r.classList.remove('picked')); showPicks() }
const picks = h('.picks', { role: 'toolbar', ariaLabel: 'Selected songs' })
const saveAll = async (uris, on) => { for (const some of chunks(uris, 40)) await setSaved(some.join(), on) }
/** `remove` returns what puts them back. */
const dropSongs = async (remove, uris) => { const undo = await remove(uris); toast('Removed', async () => { await undo(); route() }); route() }
/** What can be done with the selected songs: [icon, label, action]. */
function pickActions() {
  const all = picked().map(r => r.dataset.uri), uris = [...new Set(all.filter(u => SONG.test(u)))], remove = [...page.children].find(e => e.removeSongs)?.removeSongs
  return [
    ['play', 'Play', () => play({ uris: all, shuffle: false })],
    ['sort', 'Add to queue', () => queueAdd(...all)],
    uris.length && ['add', 'Add to playlist…', () => addTo(uris)],
    uris.length && ['heart', 'Save', async () => { await saveAll(uris, true); toast(`Saved ${plural(uris.length, 'song')} to your library`) }],
    remove && ['close', 'Remove…', () => dialog(`Remove ${plural(new Set(all).size, 'song')}?`, h('.bar', null, h('button.solid', { onclick: act(async () => { $('#dlg').close(); await dropSongs(remove, [...new Set(all)]) }) }, 'Remove'), h('button.quiet', { onclick: () => $('#dlg').close() }, 'Keep')))],
  ].filter(Boolean)
}
function showPicks() {
  const n = picked().length
  if (!n) return picks.remove()
  picks.replaceChildren(h('b', { role: 'status' }, `${n} selected`), ...pickActions().map(([i, label, fn]) => h('button', { ariaLabel: label, onclick: act(fn) }, icon(i, i === 'play'))), h('button.quiet', { onclick: unpick }, 'Clear'))
  if (!picks.isConnected) page.append(picks)
}
async function pickAll() {
  await [...page.children].find(e => e.all)?.all()
  songRows().forEach(r => r.classList.add('picked')); showPicks()
}
page.addEventListener('click', e => {
  const r = e.target.closest('.track[data-uri]'), ctrl = e.ctrlKey || e.metaKey
  if (r && (ctrl || e.shiftKey)) {
    e.preventDefault(); e.stopPropagation()
    if (e.shiftKey && anchor?.isConnected) {
      const all = songRows(), [a, b] = [all.indexOf(anchor), all.indexOf(r)].sort((x, y) => x - y)
      if (!ctrl) unpick()
      all.slice(a, b + 1).forEach(x => x.classList.add('picked'))
    } else { r.classList.toggle('picked'); anchor = r }
    showPicks()
  } else if (!e.target.closest('.picks, button, input, select')) { anchor = r; if (picks.isConnected) unpick() }
}, true)
addEventListener('playing', () => { if (picks.isConnected) setTimeout(showPicks) }) // the queue may have replaced its rows
const SONG = /^spotify:(track|episode):/

const barsOn = (el, on) => { el.classList.toggle('playing', on); const b = el.querySelector('.bars'); on ? b ?? el.querySelector('.num').append(h('.bars', null, h('i'), h('i'), h('i'))) : b?.remove() }
/** What plays something turns into a pause button while that's playing. `from`: only when it plays from that list. */
const plays = (b, uri, start, from) => { b.dataset.plays = uri; b.on = () => current(uri) && (from == null || from === S.context); b.onclick = act(() => b.on() ? toggle() : start()); return showPlays(b) }
function showPlays(b) {
  const on = S.playing && b.on(), old = [...b.querySelectorAll('svg')].at(-1), word = t => t.replace(/^(Play|Pause)\b/, on ? 'Pause' : 'Play')
  if (on === (b.dataset.on === 'true')) return b
  const now = icon(on ? 'pause' : 'play', true)
  now.setAttribute('class', old.getAttribute('class')); old.replaceWith(now); b.dataset.on = on
  if (b.ariaLabel) b.ariaLabel = word(b.ariaLabel)
  else if (b.title) b.title = word(b.title)
  else b.lastChild.textContent = word(b.lastChild.textContent)
  return b
}
addEventListener('playing', () => document.querySelectorAll('[data-plays]').forEach(showPlays))
function row(t, n, { onplay, extra, heart, album = true, from }) {
  const by = t.artists.length ? t.artists : t.album ? [t.album] : []
  const more = at => menu(at, el.classList.contains('picked') && picked().length > 1 ? pickActions().map(([i, label, fn]) => [label, fn, i])
    : [...trackMenu(t, extra), '-', ['Select', () => { el.classList.add('picked'); anchor = el; showPicks() }, 'check']])
  const go = act(onplay)
  const done = t.resume?.fully_played ? 1 : (t.resume?.resume_position_ms ?? 0) / t.dur
  const progress = done > 0 && h('i')
  if (progress) progress.style.width = done * 100 + '%'
  const el = h('.track', { draggable: true, ondragstart: e => { dragged = el.classList.contains('picked') ? [...new Set(picked().map(r => r.dataset.uri))] : [t.uri]; e.dataTransfer.setData('text/plain', dragged.map(link).join('\n')) }, ondragend: () => { dragged = [] }, ondblclick: e => { if (!e.ctrlKey && !e.shiftKey && !e.metaKey && !e.target.closest('button, a')) go() }, oncontextmenu: e => { e.preventDefault(); more([e.clientX, e.clientY]) } },
    plays(h('button.num', { ariaLabel: `Play ${t.name}` }, h('span', null, n), icon('play', true)), t.uri, onplay, from),
    pic(t.images, 42),
    h('.cell', null, h('.name.cell', { title: t.name }, t.name), h('p', null, t.explicit && h('span.e', { title: 'Explicit' }, 'E'), by.flatMap((a, i) => [i ? ', ' : '', h('a', { href: hrefOf(a.uri) }, a.name)])), progress && h('.bar100', null, progress)),
    h('.cell.album', null, album && t.album ? h('a', { href: hrefOf(t.album.uri) }, t.album.name) : t.date ?? ''),
    t.added && h('.cell.when', null, day(t.added.slice(0, 10))),
    heart ?? h('span'), h('span.len', null, time(t.dur)),
    h('button', { ariaLabel: `More for ${t.name}`, onclick: e => more(under(e.currentTarget)) }, icon('more')))
  el.dataset.uri = t.uri; el.song = t; el.classList.toggle('dated', !!t.added)
  el.classList.toggle('off', !!t.off)
  if (t.uri === S.item?.uri) barsOn(el, true)
  return el
}
addEventListener('playing', () => page.querySelectorAll('.track[data-uri]').forEach(r => { const on = r.dataset.uri === S.item?.uri; if (on !== r.classList.contains('playing')) barsOn(r, on) }))

function subtitle(x) {
  switch (x.type) {
    case 'album': return [x.release_date?.slice(0, 4), x.artists?.map(a => a.name).join(', ')].filter(Boolean).join(' · ')
    case 'playlist': return x.owner ? `By ${x.owner.display_name ?? 'unknown'}` : 'Playlist'
    case 'artist': return 'Artist'
    case 'audiobook': return x.authors?.map(a => a.name).join(', ') ?? 'Audiobook'
    case 'show': return x.publisher ?? 'Podcast'
    default: return x.artists?.map(a => a.name).join(', ') ?? x.show?.name ?? ''
  }
}
const playMenu = x => [['Play', () => play({ context: x.uri }), 'play'], /^(playlist|album|artist)$/.test(x.type) && ['Shuffle', () => play({ context: x.uri, shuffle: true }), 'shuffle'], x.type + 's' in KINDS && pinItem(x)]
function card(x) {
  const loose = x.type === 'track' || x.type === 'episode'
  const go = () => x.type === 'track' ? playLike(x) : play(loose ? { uris: [x.uri] } : { context: x.uri })
  const href = hrefOf(loose ? (x.album ?? x.show)?.uri : x.uri)
  return h(x.type === 'artist' ? '.card.round' : '.card', { oncontextmenu: e => { e.preventDefault(); menu([e.clientX, e.clientY], loose ? trackMenu(norm(x)) : [...playMenu(x), x.owner?.id !== me.id && ['Save to library', async () => { await setSaved(x.uri, true); toast('Saved to your library') }, 'heart'], '-', ...share(x.uri)]) } },
    h('a', { href }, pic(x.images ?? x.album?.images, 300), h('b', { title: x.name }, x.name), h('p', null, subtitle(x))),
    plays(h('button.go', { ariaLabel: `Play ${x.name}` }, icon('play', true)), x.uri, go))
}
const grid = (items, one) => h(one ? '.grid.row1' : '.grid', null, items.filter(Boolean).map(card))
/** Liquid glass bends the covers under the sidebar. Without any it looks the same as a plain tint, which costs nothing. */
const covered = () => $('#side').classList.toggle('over', !!page.querySelector('.moved'))
/** 'Title.class', items, link to all of them. One row that moves sideways. */
function section(title, items, href, row = grid(items, true)) {
  if (!items.length) return
  const [back, on] = [['back', -1, 'Back'], ['fwd', 1, 'More']].map(([i, way, t]) => h('button', { ariaLabel: `${t}: ${title.replace(/\.\w+$/, '')}`, onclick: () => row.scrollBy({ left: way * (row.clientWidth - parseFloat(getComputedStyle(row).paddingLeft)) * .85, behavior: prefs.lite || matchMedia('(prefers-reduced-motion:reduce)').matches ? 'instant' : 'smooth' }) }, icon(i)))
  const show = row.onscroll = () => { const far = row.scrollWidth - row.clientWidth; back.hidden = on.hidden = far < 2; back.disabled = row.scrollLeft < 2; on.disabled = row.scrollLeft > far - 2; row.classList.toggle('moved', row.scrollLeft > 2); covered() }
  new ResizeObserver(show).observe(row)
  return h('section' + (title.match(/\.\w+$/) ?? ''), null, h('h2', null, title.replace(/\.\w+$/, ''), h('span.ways', null, href && h('a', { href }, 'See all'), back, on)), row)
}
const empty = (text, button) => h('.empty', null, h('p', null, text), button)

/** Off-screen groups of rows are skipped entirely. Tracking each row alone was slow in long lists, and drawing 100 at once made scrolling stutter. */
const lumps = nodes => chunks(nodes, 20).map(some => {
  const g = h('.group', null, some)
  g.style.containIntrinsicHeight = `auto ${some.length * 46}px`
  return g
})
/** Endless list. `render(item, index)` may be async per page through `prepare(items)`. */
function pager(box, first, read, render) {
  let next = first, n = 0, busy, rush
  const end = h('div', null, wait())
  const el = h('div', null, box, end)
  const more = () => busy ??= (async () => {
    try {
      if (!next) return
      const r = read(await get(next))
      next = r.next
      // The first screen shows before the rest is made. By 40, because that's how many saved songs Spotify looks up at once.
      for (const [k, some] of chunks(r.items.filter(Boolean), 40).entries()) {
        if (k && !rush && !document.hidden) await new Promise(r => requestAnimationFrame(() => setTimeout(r)))
        const nodes = await render(some, n + k * 40)
        box.append(...nodes[0]?.matches('.track') ? lumps(nodes) : nodes)
      }
      n += r.items.length
      if (!n && !box.firstChild) box.replaceWith(empty('Nothing here yet.'))
    } catch (e) {
      const retry = h('button.quiet', { onclick: () => { end.replaceChildren(wait()); watch.observe(end) } }, 'Try again')
      watch.unobserve(end)
      end.replaceChildren(empty(e.message ?? String(e), retry))
      throw e
    } finally {
      busy = null
      if (!next) { watch.disconnect(); end.remove() }
    }
    // Re-observing fires again if the end is still in view.
    if (el.isConnected) { watch.unobserve(end); watch.observe(end) }
  })()
  const watch = new IntersectionObserver(e => { if (e.at(-1).isIntersecting) more().catch(() => {}) }, { root: page, rootMargin: '600px' })
  watch.observe(end)
  el.stop = () => watch.disconnect()
  el.all = async () => { rush = true; try { while (next) await more() } finally { rush = false } }
  return el
}

/** Rows for a page of tracks, with saved state fetched together. */
async function rows(tracks, start, opts) {
  const likes = saved(tracks.map(t => t.uri))
  return tracks.map((t, i) => row(t, start + i + 1, { ...opts, ...opts.each?.(t, start + i), heart: saveButton(t.uri, likes.then(l => l[i])) }))
}
function filter(list) {
  return h('input', { type: 'search', placeholder: 'Find in list', ariaLabel: 'Find in this list', oninput: act(async e => {
    const q = e.target.value.toLowerCase()
    if (q) await list.all()
    if (q !== e.target.value.toLowerCase()) return
    unpick()
    list.classList.toggle('filtering', !!q)
    list.querySelectorAll('.track, .card').forEach(r => { r.hidden = !r.textContent.toLowerCase().includes(q) })
  }) })
}
const abc = new Intl.Collator([], { numeric: true, sensitivity: 'base' }).compare
const SORTS = {
  title: ['Title', (a, b) => abc(a.name, b.name)], artist: ['Artist', (a, b) => abc(a.artists[0]?.name ?? '', b.artists[0]?.name ?? '')], album: ['Album', (a, b) => abc(a.album?.name ?? '', b.album?.name ?? '')],
  added: ['Newest added', (a, b) => (b.added ?? '').localeCompare(a.added ?? '')], length: ['Length', (a, b) => a.dur - b.dur],
}
/** Sorts a pager's songs. `list.sorted` then holds them in order, or nothing. */
function sorter(list) {
  let first
  const s = choose({ '': 'Sort', ...Object.fromEntries(Object.entries(SORTS).map(([k, v]) => [k, v[0]])) }, '', act(async by => {
    try { await list.all() } catch (e) { s.value = ''; throw e }
    if (by !== s.value) return
    first ??= [...list.querySelectorAll('.track')]
    if (!first.length) return
    const now = by ? first.toSorted((a, b) => SORTS[by][1](a.song, b.song)) : first, box = first[0].parentNode.parentNode
    list.sorted = by && now.map(r => r.song)
    now.forEach((r, i) => { r.querySelector('.num span').textContent = i + 1 })
    box.replaceChildren(...lumps(now))
  }), 'Sort songs')
  return s
}
/** From this song on, in the sorted order. */
const fromHere = (list, t) => play({ uris: list.sorted.slice(list.sorted.indexOf(t)).map(x => x.uri), shuffle: false })
function hero(x, kind, facts, images = x.images) {
  const src = pick(images, 60), wide = kind === 'Artist' && src
  const el = h(wide ? '.hero.wide' : '.hero', null, pic(images, wide ? 640 : 300), h('div', null, h('.kind', null, kind), h('h1', null, x.name), h('p', null, facts)))
  if (src) tint(src).then(color => { el.style.setProperty('--tint', color(0, 42)); el.tint = color; tintPage() }, () => {})
  return el
}
/** The page wears the colors of its own cover. Themes decide what follows them. */
function tintPage() {
  const color = page.querySelector(':scope>.hero')?.tint
  page.classList.toggle('tinted', !!color)
  for (const [v, turn, l] of [['--glow', 0, 46], ['--glow2', 48, 40], ['--glow3', -55, 38]]) color ? page.style.setProperty(v, color(turn, l)) : page.style.removeProperty(v)
}
/** Stays at the top while the page scrolls, and then shows the name too. */
const playButtons = ({ uri: context, name }, extra, list) => h('.bar.stick', null,
  plays(h('button.solid', null, icon('play', true), 'Play'), context, () => list?.sorted ? fromHere(list, list.sorted[0]) : play({ context, shuffle: false })), h('b', null, name),
  h('button.quiet', { onclick: act(() => play({ context, shuffle: true })) }, icon('shuffle'), 'Shuffle'), extra)

// ---- what was heard, searched and released lately
/** Playlists and albums, newest first: Kaiku's own record on top of Spotify's, which is late. */
const heard = items => [...played(), ...items.map(({ track, context: c, played_at }) => ({ uri: c?.type === 'playlist' ? c.uri : track.album?.uri, album: track.album, at: Date.parse(played_at) }))].sort((a, b) => b.at - a.at)

const searches = () => JSON.parse(localStorage.searches ?? '[]'), names = new Set()
/** The search box suggests old searches and names seen lately. Spotify has no public suggestions. */
function hint(more = []) {
  for (const n of more) { names.delete(n); names.add(n); if (names.size > 200) names.delete(names.values().next().value) }
  $('#hints').replaceChildren(...[...new Set([...searches(), ...names])].map(value => h('option', { value })))
}
/** Kept once it led somewhere, so half-typed words aren't. */
function keepSearch(q) {
  if (!q || /^genre:|open\.spotify\.com|^spotify:/.test(q)) return
  localStorage.searches = JSON.stringify([q, ...searches().filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 10)); hint()
}
page.addEventListener('click', e => { if (location.hash.startsWith('#/search/') && e.target.closest('.track, .card')) keepSearch(decodeURIComponent(location.hash.split('/')[3] ?? '')) }, true)

const slim = ({ id, uri, type, name, images, owner, collaborative, publisher, artists, release_date }) => ({ id, uri, type, name, images, owner, collaborative, publisher, artists: artists?.map(a => ({ name: a.name })), release_date })
let checking
/** One search per followed artist, a few at a time, kept for half a day. */
async function findNews() {
  const mine = me.id, artists = [], found = new Map(), day = 864e5
  for (let next = '/me/following?type=artist&limit=50'; next && artists.length < 150;) { const r = await get(next); artists.push(...r.artists.items); next = r.artists.next }
  const since = new Date(Date.now() - 90 * day).toISOString().slice(0, 10), years = [...new Set([since.slice(0, 4), new Date().getFullYear()].map(String))].join('-'), left = [...artists]
  let failed
  await Promise.all([1, 2, 3, 4].map(async () => {
    for (let a; a = left.shift();) try {
      const r = await api('GET', `/search?q=${enc(`artist:"${a.name.replaceAll('"', '')}" year:${years}`)}&type=album&limit=10`)
      for (const x of r.albums.items) if (x && x.release_date >= since && x.artists.some(y => y.id === a.id)) found.set(a.id + x.name, slim(x))
      if ($('#checked')) $('#checked').textContent = `Checked ${artists.length - left.length} of ${plural(artists.length, 'artist')}…`
    } catch (e) { failed = e; left.length = 0 }
  }))
  if (mine !== me.id) return
  const items = [...new Map([...found.values()].map(x => [x.id, x])).values()].sort((a, b) => b.release_date.localeCompare(a.release_date))
  // A check cut short by an error shows what it found, and is done again next time.
  if (items.length || !failed) localStorage['page:new'] = JSON.stringify({ at: failed ? 0 : Date.now(), items, artists: artists.length })
  if (failed) throw failed
}

// ---- pages
const aboutList = id => `/playlists/${id}?fields=id,uri,name,description,images,owner,public,collaborative,snapshot_id,items.total`
const PAGES = {
  async home() {
    const hour = new Date().getHours()
    const [recent, lists, artists, tracks, fresh] = await Promise.allSettled([
      recall('/me/player/recently-played?limit=50', 2), recall('/me/playlists?limit=50'), recall('/me/top/artists?limit=10&time_range=short_term', 60),
      recall('/me/top/tracks?limit=10&time_range=short_term', 60), recall('/search?q=tag:new&type=album&limit=10', 60)])
    const val = (r, f) => r.status === 'fulfilled' ? f(r.value) ?? [] : []
    // What was played from: the playlist, or else the song's album. Kaiku's own record comes on top of Spotify's, which is late.
    const mine = val(lists, r => r.items), from = new Map()
    hint(val(artists, r => r.items).map(a => a.name))
    for (const { uri, at, album, ...known } of heard(val(recent, r => r.items))) {
      if (uri) from.set(uri, { album, ...known, ...from.get(uri) })
    }
    const jump = await Promise.all([...from].slice(0, 6).map(([uri, { album, name, images }]) => {
      if (album?.uri === uri) return album
      if (uri.startsWith('spotify:album:')) return recall(`/albums/${idOf(uri)}`, 1440).catch(() => null)
      // Spotify refuses its own playlists. Those show the way they looked while playing.
      return mine.find(p => p?.uri === uri) ?? recall(`/playlists/${idOf(uri)}?fields=id,uri,type,name,images,owner`, 1440).catch(() => null).then(p => p ?? (name ? { type: 'playlist', uri, name, images } : album))
    }))
    const recents = new Map(jump.filter(Boolean).map(x => [x.uri, x]))
    // Only these six are kept for next time, or storage fills up.
    for (const k of Object.keys(localStorage)) if (/^page:\/(albums|playlists)\//.test(k) && ![...from.keys()].slice(0, 6).some(uri => k.includes(idOf(uri)))) localStorage.removeItem(k)
    if ([recent, lists, artists, tracks, fresh].every(r => r.status === 'rejected')) throw recent.reason
    return [h('h1.hello', null, `${hour < 5 ? 'Still up' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}${me.display_name ? `, ${me.display_name}` : ''}`),
      recents.size > 0 && h('section.recent', null, h('h2', null, 'Jump back in', h('a', { href: '#/stats/recent' }, 'See all')), h('.tiles', null, [...recents.values()].map(card))),
      section('Your playlists.lists', [{}], '#/library/playlists', h('.grid.row1', null, likedCard(), val(lists, r => r.items.slice(0, 20)).filter(Boolean).map(card))),
      section('On repeat this month.repeat', val(tracks, r => r.items), '#/stats/short_term'),
      section('Your artists.artists', val(artists, r => r.items)),
      section('New albums.fresh', val(fresh, r => r.albums?.items))]
  },

  async new() {
    const box = h('div'), say = h('p.dim', { id: 'checked', role: 'status' }), again = h('button.quiet', { onclick: () => check() }, 'Check again')
    const news = () => JSON.parse(localStorage['page:new'] ?? 'null')
    const draw = () => {
      const { items, artists } = news() ?? {}, age = x => (Date.now() - Date.parse(x.release_date)) / 864e5
      if (!items) return
      say.textContent = `From the last 3 months, by the ${plural(artists, 'artist')} you follow`
      const parts = [['This week', x => age(x) < 7], ['This month', x => age(x) >= 7 && age(x) < 31], ['Earlier', x => age(x) >= 31]].map(([t, f]) => [t, items.filter(f)]).filter(p => p[1].length)
      box.replaceChildren(...parts.length ? parts.map(([t, x]) => h('section', null, h('h2', null, t), grid(x))) : [empty(artists ? 'Nothing new right now.' : 'Follow artists to see their new music here.')])
    }
    const check = act(async () => {
      again.disabled = true
      if (!news()) say.textContent = 'Looking for new music…'
      try { await (checking ??= findNews().finally(() => { checking = null })) } catch (e) { say.textContent = ''; throw e } finally { again.disabled = false; draw() }
    })
    draw()
    if (Date.now() - (news()?.at ?? 0) > 12 * 3600e3) check()
    return [h('.bar', null, h('h1', null, 'What’s new'), again), say, box]
  },

  async search(type, q) {
    const TYPES = { track: 'Songs', artist: 'Artists', album: 'Albums', playlist: 'Playlists', show: 'Podcasts', episode: 'Episodes', audiobook: 'Audiobooks' }
    if (!q) return [h('h1', null, 'Find something'), searches().length > 0 && h('section', null, h('h2', null, 'Recent searches', h('a', { href: '#/search', onclick: e => { e.preventDefault(); localStorage.removeItem('searches'); hint(); route() } }, 'Clear')), h('.bar', null, searches().map(x => h('a.chip', { href: `#/search/all/${enc(x)}` }, x)))),
      h('h2', null, 'Browse by genre'), h('.genres', null, ['pop', 'rock', 'hip hop', 'electronic', 'metal', 'indie', 'r&b', 'jazz', 'classical', 'folk', 'punk', 'soul', 'house', 'techno', 'ambient', 'country', 'latin', 'k-pop', 'reggae', 'blues'].map((g, i) => {
      const a = h('a', { href: `#/search/all/${enc(`genre:"${g}"`)}` }, g)
      a.style.setProperty('--hue', i * 47)
      return a
    }))]
    const chips = h('.bar', null, Object.entries({ all: 'All', ...TYPES }).map(([k, v]) => h('a.chip', { href: `#/search/${k}/${enc(q)}`, 'aria-current': k === type ? 'page' : null }, v)))
    const songs = (items, start = 0) => { const t = items.map(norm); return rows(t, start, { each: (_, i) => ({ onplay: () => t[i - start].uri.startsWith('spotify:track:') ? playLike(t[i - start]) : play({ uris: t.slice(i - start).map(x => x.uri) }) }) }) }
    if (type !== 'all') {
      const list = type === 'track' || type === 'episode'
      return [chips, pager(list ? h('div') : h('.grid'), `/search?q=${enc(q)}&type=${type}&limit=10`, r => r[type + 's'], (items, n) => list ? songs(items, n) : items.map(card))]
    }
    const r = await get(`/search?q=${enc(q)}&type=${Object.keys(TYPES)}&limit=10&best_match=true`)
    const best = r.best_match?.items?.[0]
    const tracks = r.tracks?.items.filter(Boolean) ?? []
    hint([...r.artists?.items ?? [], ...tracks].filter(Boolean).map(x => x.name))
    if (!Object.keys(TYPES).some(k => r[k + 's']?.items.length)) return [chips, empty(`No results for “${q}”.`)]
    return [chips, h('.top', null, best && best.type !== 'track' && h('section', null, h('h2', null, 'Best match'), card(best)),
      tracks.length > 0 && h('section', null, h('h2', null, 'Songs', h('a', { href: `#/search/track/${enc(q)}` }, 'See all')), await songs(tracks.slice(0, 5)))),
      ...Object.entries(TYPES).slice(1).map(([k, v]) => section(v, r[k + 's']?.items.filter(Boolean) ?? [], `#/search/${k}/${enc(q)}`))]
  },

  async library(tab = 'playlists') {
    const TABS = {
      playlists: ['Playlists', '/me/playlists?limit=50'], tracks: ['Liked songs'], albums: ['Albums', '/me/albums?limit=50', i => i.album], artists: ['Artists', '/me/following?type=artist&limit=50'],
      shows: ['Podcasts', '/me/shows?limit=50', i => i.show], episodes: ['Episodes'], audiobooks: ['Audiobooks', '/me/audiobooks?limit=50', i => i.audiobook ?? i],
    }
    const chips = Object.entries(TABS).map(([k, v]) => h('a.chip', { href: `#/library/${k}`, 'aria-current': k === tab ? 'page' : null }, v[0]))
    const all = []
    let list, extra
    if (tab === 'tracks' || tab === 'episodes') {
      const key = tab === 'tracks' ? 'track' : 'episode'
      list = pager(h('div'), `/me/${tab}?limit=50`, r => r, (items, n) => {
        const t = items.map(i => ({ ...norm(i[key]), added: i.added_at }))
        all.push(...t)
        return t.map((x, i) => row(x, n + i + 1, { onplay: () => list.sorted ? fromHere(list, x) : tab === 'tracks' ? playLiked(x, all.slice(n + i).map(y => y.uri)) : play({ uris: all.slice(n + i).map(y => y.uri), shuffle: false }), heart: saveButton(x.uri, true) }))
      })
      list.removeSongs = async uris => { await saveAll(uris, false); return () => saveAll(uris.toReversed(), true) }
      extra = sorter(list)
    } else {
      const [, path, open = i => i] = TABS[tab]
      list = pager(h('.grid', null, tab === 'playlists' && likedCard()), path, r => r.artists ?? r, items => items.map(i => card(open(i))))
      if (tab === 'playlists') extra = h('button.solid', { onclick: () => editPlaylist() }, 'New playlist')
    }
    if (tab === 'tracks') {
      const { total } = await get('/me/tracks?limit=50'), head = hero({ name: 'Liked songs' }, 'Your library', plural(total, 'song'))
      head.classList.add('liked'); head.style.setProperty('--tint', '#8b4bd8'); head.tint = (turn, l) => `hsl(${267 + turn} 55% ${l}%)`; head.querySelector('.pic').replaceChildren(icon('heart', true))
      const go = () => { if (!total) throw new Error('No liked songs yet.'); return list.sorted ? fromHere(list, list.sorted[0]) : playLiked(null, all.map(t => t.uri), false) }
      return [head, h('.bar.stick', null, plays(h('button.solid', null, icon('play', true), 'Play'), liked(), go), h('b', null, 'Liked songs'), h('button.quiet', { onclick: act(shuffleLiked) }, icon('shuffle'), 'Shuffle'), sorter(list), filter(list)), list]
    }
    const albums = tab === 'albums' && prefs.frame === 'aurora' ? (await get(TABS.albums[1])).items.map(i => i.album) : []
    return [h('h1', null, 'Library'), h('.bar', null, [chips, extra, filter(list)].flat()), albums.length > 3 && section('Flip through', albums, null, h('.flow', null, h('div', null, albums.map(card)))), list]
  },

  async album(id) {
    const songs = `/albums/${id}/tracks?limit=50`
    get(songs) // asked for early, so the list is there as soon as the page is
    const a = await get(`/albums/${id}`)
    const total = a.tracks.items.reduce((s, t) => s + t.duration_ms, 0)
    const list = pager(h('div'), songs, r => r, (items, n) => rows(items.map(t => ({ ...norm(t), images: a.images })), n, { album: false, each: (t, i) => ({ from: a.uri, onplay: () => play({ context: a.uri, offset: { position: i } }) }) }))
    list.classList.add('onecover')
    return [hero(a, { single: 'Single', compilation: 'Compilation' }[a.album_type] ?? 'Album', [a.artists.flatMap((x, i) => [i ? ', ' : '', h('a', { href: hrefOf(x.uri) }, x.name)]), ` · ${day(a.release_date)} · ${plural(a.total_tracks, 'track')}${a.tracks.next ? '' : ` · ${time(total)}`}`].flat()),
      playButtons(a, [saveButton(a.uri, saved([a.uri]).then(r => r[0]), ['Save', 'Saved']), moreButton(a)]), list,
      h('p.dim', null, [a.label, ...(a.copyrights ?? []).map(c => c.text)].filter(Boolean).join(' · '))]
  },

  async artist(id) {
    const albums = kind => get(`/artists/${id}/albums?include_groups=${kind}&limit=10`).then(r => r.items, () => [])
    const records = ['album', 'single', 'appears_on'].map(albums)
    const a = await get(`/artists/${id}`)
    // The top-tracks endpoint is gone; search by artist is the closest thing left.
    const [found, full, singles, on] = await Promise.all([get(`/search?q=${enc(`artist:"${a.name}"`)}&type=track&limit=10`).then(r => r.tracks.items, () => []), ...records])
    const songs = found.filter(t => t?.artists.some(x => x.id === id)).map(norm)
    return [hero(a, 'Artist', a.genres?.join(', ')), playButtons(a, [saveButton(a.uri, saved([a.uri]).then(r => r[0]), ['Follow', 'Following']), moreButton(a)]),
      songs.length > 0 && h('section', null, h('h2', null, 'Songs'), await rows(songs, 0, { each: (_, i) => ({ onplay: () => play({ uris: songs.slice(i).map(t => t.uri) }) }) })),
      section('Albums', full, `#/discography/${id}/album`), section('Singles and EPs', singles, `#/discography/${id}/single`), section('Appears on', on, `#/discography/${id}/appears_on`)]
  },
  async discography(id, kind) {
    const a = await get(`/artists/${id}`)
    return [h('h1', null, h('a', { href: `#/artist/${id}` }, a.name)), h('h2', null, { album: 'Albums', single: 'Singles and EPs', appears_on: 'Appears on' }[kind]), pager(h('.grid'), `/artists/${id}/albums?include_groups=${kind}&limit=10`, r => r, i => i.map(card))]
  },

  async playlist(id) {
    const songs = songsOf(id)
    get(songs)
    const p = await get(aboutList(id))
    const mine = canEdit(p)
    const count = p.items?.total ?? p.tracks?.total
    const about = h('span')
    about.textContent = new DOMParser().parseFromString(p.description ?? '', 'text/html').body.textContent // descriptions arrive HTML-escaped
    const buttons = [p.owner.id === me.id ? h('button.quiet', { onclick: () => editPlaylist(p) }, 'Edit') : saveButton(p.uri, saved([p.uri]).then(r => r[0]), ['Save', 'Saved']), moreButton(p)]
    const box = h('div')
    let from
    const list = pager(box, songs, r => r, async (items, n) => {
      const all = items.map((i, k) => ({ t: i.item ?? i.track, at: n + k, added: i.added_at })).filter(x => x.t?.uri).map(({ t, ...x }) => ({ ...norm(t), ...x }))
      const nodes = await rows(all, n, { each: t => ({
        from: p.uri,
        onplay: () => list.sorted ? fromHere(list, t) : play({ context: p.uri, offset: { position: t.at } }),
        extra: mine ? [['Remove from this playlist', () => dropSongs(list.removeSongs, [t.uri]), 'close']] : [],
      }) })
      if (mine) nodes.forEach((el, k) => {
        const at = all[k].at
        el.addEventListener('dragstart', () => { if (!list.sorted && dragged.length < 2) from = at })
        el.ondragover = e => { if (from != null) { e.preventDefault(); el.classList.add(from < at ? 'under' : 'over') } }
        el.ondragleave = () => el.classList.remove('over', 'under')
        el.addEventListener('dragend', () => { from = null })
        el.ondrop = act(async e => {
          e.preventDefault(); el.classList.remove('over', 'under')
          const start = from; from = null
          if (start == null || start === at) return
          await write('PUT', `/playlists/${id}/items`, { range_start: start, insert_before: start < at ? at + 1 : at })
          route()
        })
      })
      return nodes
    })
    if (mine) list.removeSongs = async uris => {
      // Spotify takes away every copy of a song. What goes, in runs of neighbours, to put them back where they were.
      // shortcut: only songs loaded so far come back. Load the whole list first if copies far down in long lists matter.
      const gone = [], known = [...list.querySelectorAll('.track')].map(r => r.song).filter(t => uris.includes(t.uri)).sort((a, b) => a.at - b.at)
      for (const { at, uri } of known) { const r = gone.at(-1); r && r.at + r.uris.length === at && r.uris.length < 100 ? r.uris.push(uri) : gone.push({ at, uris: [uri] }) }
      for (const some of chunks(uris, 100)) await write('DELETE', `/playlists/${id}/items`, { items: some.map(uri => ({ uri })) })
      return async () => { for (const r of gone) await write('POST', `/playlists/${id}/items`, { uris: r.uris, position: r.at }) }
    }
    return [hero(p, p.collaborative ? 'Collaborative playlist' : p.public ? 'Playlist' : 'Private playlist', [`By ${p.owner.display_name ?? p.owner.id}${count == null ? '' : ` · ${plural(count, 'track')}`}`, p.description && h('br'), about]),
      playButtons(p, [h('button.quiet', { ariaLabel: 'Smart shuffle: mixes in songs that fit', onclick: act(() => smartShuffle(songs)) }, icon('smart')), ...buttons, sorter(list), filter(list)], list), list]
  },

  async show(id) {
    const s = await get(`/shows/${id}`)
    return [hero(s, 'Podcast', [s.publisher, h('br'), s.description]), h('.bar', null, saveButton(s.uri, saved([s.uri]).then(r => r[0]), ['Follow', 'Following']), moreButton(s)), episodes(`/shows/${id}/episodes?limit=50`, s)]
  },
  async episode(id) {
    const e = await get(`/episodes/${id}`)
    return [hero(e, 'Episode', [h('a', { href: hrefOf(e.show.uri) }, e.show.name), ` · ${day(e.release_date)} · ${time(e.duration_ms)}`]),
      h('.bar', null, h('button.solid', { onclick: act(() => play({ uris: [e.uri] })) }, icon('play', true), 'Play'), saveButton(e.uri, saved([e.uri]).then(r => r[0]), ['Save', 'Saved']), moreButton(e)), h('p', null, e.description)]
  },
  async track(id) {
    location.replace(hrefOf((await get(`/tracks/${id}`)).album.uri))
    return [wait()]
  },
  async audiobook(id) {
    const b = await get(`/audiobooks/${id}`)
    return [hero(b, 'Audiobook', [b.authors.map(a => a.name).join(', '), ` · Read by ${b.narrators.map(n => n.name).join(', ')}`]), h('.bar', null, saveButton(b.uri, saved([b.uri]).then(r => r[0]), ['Save', 'Saved']), moreButton(b)), episodes(`/audiobooks/${id}/chapters?limit=50`, b)]
  },

  async queue() {
    await loadQueue()
    const box = h('div')
    let shown
    const draw = () => {
      // Rebuilding on every event would lose the row under the mouse.
      const now = [S.item, ...S.queue].map(t => t?.uri).join()
      if (shown === now) return
      shown = now
      box.replaceChildren(...S.item ? [h('h2', null, 'Now playing'), row(S.item, '', { onplay: toggle })] : [], h('h2', null, 'Up next'),
        ...S.queue.length ? S.queue.map((t, i) => row(t, i + 1, { from: '', onplay: () => playNext(i) })) : [empty('Nothing yet. Right-click a song and pick “Add to queue”.')])
    }
    draw()
    const on = () => box.isConnected || !box.dataset.shown ? draw() : removeEventListener('playing', on)
    addEventListener('playing', on)
    queueMicrotask(() => { box.dataset.shown = 1 })
    return [h('h1', null, 'Queue'), box]
  },

  async stats(range = 'short_term') {
    const RANGES = { short_term: 'Last 4 weeks', medium_term: 'Last 6 months', long_term: 'Last year', recent: 'Recent plays' }
    const head = [h('h1', null, 'Your stats'), h('.bar', null, Object.entries(RANGES).map(([k, v]) => h('a.chip', { href: `#/stats/${k}`, 'aria-current': k === range ? 'page' : null }, v)))]
    if (range === 'recent') {
      const r = await get('/me/player/recently-played?limit=50', 1)
      return [...head, ...r.items.map(i => { const t = norm(i.track); return row(t, '', { onplay: () => playLike(t), heart: h('span.dim', null, new Date(i.played_at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })) }) })]
    }
    const [artists, tracks] = await Promise.all(['artists?limit=20', 'tracks?limit=50'].map(k => get(`/me/top/${k}&time_range=${range}`, 60)))
    const t = tracks.items.map(norm), uris = t.map(x => x.uri)
    return [...head, section('Top artists', artists.items),
      h('h2', null, 'Top tracks'), h('.bar', null, h('button.solid', { disabled: !t.length, onclick: act(() => play({ uris })) }, icon('play', true), 'Play all'), h('button.quiet', { disabled: !t.length, onclick: act(() => editPlaylist({ name: `Top tracks, ${RANGES[range].toLowerCase()}`, public: false }, id => write('POST', `/playlists/${id}/items`, { uris }))) }, 'Save as playlist')),
      ...await rows(t, 0, { each: (_, i) => ({ onplay: () => play({ uris: uris.slice(i) }) }) })]
  },
}
const moreButton = x => h('button.quiet', { ariaLabel: 'More', onclick: e => menu(under(e.currentTarget), [x.type + 's' in KINDS && pinItem(x), ...share(x.uri)]) }, icon('more'))
function episodes(path, parent) {
  const all = []
  return pager(h('div'), path, r => r, (items, n) => {
    const t = items.map(i => ({ ...norm(i), images: i.images?.length ? i.images : parent.images }))
    all.push(...t)
    return t.map((x, i) => row(x, n + i + 1, { onplay: () => play({ uris: all.slice(n + i).map(y => y.uri) }) }))
  })
}
/** Two random pages of a list: a fair mix without downloading all of it. */
async function sample(path, size) {
  const { total } = await get(path)
  if (!total) throw new Error('No songs here yet.')
  return (await Promise.all(mix(Array.from({ length: Math.ceil(total / size) }, (_, i) => i)).slice(0, 2).map(p => get(`${path}&offset=${p * size}`)))).flatMap(r => r.items)
}
// Spotify plays Liked songs as a list, but its documentation doesn't say so. The songs themselves are the way out.
const liked = () => `spotify:user:${me.id}:collection`
async function playLiked(t, uris, shuffle) {
  const before = S.item?.uri
  await play({ context: liked(), ...t && { offset: { uri: t.uri } }, uris, shuffle })
  const mine = latest(), moved = () => S.playing && S.item?.uri !== before
  if (t && t.uri !== before && await until(moved, 5e3) && mine === latest() && S.item.uri !== t.uri && S.item.name !== t.name) await play({ uris, shuffle: false })
}
const likedCard = () => h('.card.liked', null, h('a', { href: '#/library/tracks' }, pic(null, 300, 'heart'), h('b', null, 'Liked songs'), h('p', null, 'Your saved tracks')),
  plays(h('button.go', { ariaLabel: 'Play Liked songs' }, icon('play', true)), liked(), async () => playLiked(null, (await get('/me/tracks?limit=50')).items.map(i => i.track.uri))))
const shuffleLiked = async () => playLiked(null, mix(await sample('/me/tracks?limit=50', 50)).map(i => i.track.uri), true)
/** Songs of the same genre and time, with one by the same artist after every three. Without a known genre, the artist's own. */
async function similar(t) {
  const a = t.artists[0], year = +t.album?.release_date?.slice(0, 4), songs = (q, ...from) => Promise.all(from.map(o => find(q, o).catch(() => []))).then(r => r.flat())
  const genres = (await get(`/artists/${a.id ?? idOf(a.uri)}`, 1440).catch(() => null))?.genres ?? []
  const [own, others] = await Promise.all([songs(`artist:"${a.name.replaceAll('"', '')}"`, ...genres.length ? [0] : [0, 10, 20]),
    Promise.all(genres.slice(0, 2).map(g => songs(`genre:"${g}"${year ? ` year:${year - 5}-${year + 5}` : ''}`, 0, 10))).then(r => mix(r.flat()))])
  const fits = list => once(list).filter(x => x.uri !== t.uri && x.name !== t.name), mine = fits(own)
  return [...new Set((others.length ? fits(others).flatMap((x, i) => i % 3 === 2 && mine.length ? [x, mine.shift()] : [x]) : mine).map(x => x.uri))]
}
let goesOn = true // Spotify adds similar songs after a single one, unless the account or device has that off
async function playLike(t) {
  const more = async () => [t.uri, ...await similar(t).catch(() => [])]
  if (!goesOn) return play({ uris: await more(), shuffle: false })
  S.queue = []
  await play({ uris: [t.uri], shuffle: false })
  const mine = latest(), still = () => mine === latest() && S.playing && S.item?.uri === t.uri
  if (!await until(still, 8e3) || await until(() => !still() || S.queue.some(q => q.uri !== t.uri && q.source !== 'queue'), 3e3)) return
  const uris = await more()
  if (!still() || uris.length < 2) return
  goesOn = false
  await play({ uris, shuffle: false, from: position() })
}
/** Up to 75 of the playlist's songs, with one that fits after every three: same artists, or their genres. */
async function smartShuffle(path) {
  const own = mix(await sample(path, 100)).map(i => i.item ?? i.track).filter(t => t?.artists?.[0]?.id).slice(0, 75), has = new Set(own.map(t => t.uri))
  if (!own.length) throw new Error('There are no songs to mix here.')
  const artists = [...new Map(own.map(t => [t.artists[0].id, t.artists[0]])).values()].slice(0, 6)
  const genres = (await Promise.all(artists.slice(0, 3).map(a => get(`/artists/${a.id}`, 60).catch(() => null)))).flatMap(a => a?.genres ?? [])
  const found = await Promise.all([...artists.map(a => `artist:"${a.name.replaceAll('"', '')}"`), ...[...new Set(genres)].slice(0, 3).map(g => `genre:"${g}"`)].map(q => find(q, Math.random() < .5 ? 0 : 10).catch(() => [])))
  const extra = mix(found.flat()).filter(t => !has.has(t.uri) && has.add(t.uri)).slice(0, Math.ceil(own.length / 3)).map(t => t.uri), n = extra.length
  await play({ uris: [...own.flatMap((t, i) => i % 3 === 2 && extra.length ? [t.uri, extra.pop()] : [t.uri]), ...extra], shuffle: false })
  toast(n ? `Mixed in ${plural(n, 'song')} that fit` : 'Found nothing new that fits, so it’s a plain shuffle')
}

// ---- playlist editor
async function coverJpeg(file) {
  const img = await createImageBitmap(file)
  const side = Math.min(img.width, img.height), c = h('canvas', { width: 640, height: 640 })
  c.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 640, 640)
  for (let q = .9; q > .2; q -= .15) { const s = c.toDataURL('image/jpeg', q).split(',')[1]; if (s.length < 256e3) return s }
  throw new Error('That image is too detailed. Try another.')
}
/** p.id: edit. Otherwise create, then run `then(id)`. */
function editPlaylist(p, then) {
  const name = h('input', { value: p?.name ?? '', required: true, maxLength: 100 }), about = h('textarea', { value: p?.description ?? '', maxLength: 300, rows: 3 })
  const pub = h('input', { type: 'checkbox', checked: p?.public ?? false }), file = h('input', { type: 'file', accept: 'image/*' })
  const save = act(async e => {
    e.preventDefault()
    const jpeg = file.files[0] && await coverJpeg(file.files[0])
    const body = { name: name.value.trim(), public: pub.checked, ...about.value.trim() && { description: about.value.trim() } }
    const id = p?.id ?? (await write('POST', '/me/playlists', body)).id
    if (p?.id) await write('PUT', `/playlists/${id}`, body)
    if (jpeg) await write('PUT', `/playlists/${id}/images`, null, jpeg)
    await then?.(id)
    $('#dlg').close()
    location.hash === `#/playlist/${id}` ? route() : location.hash = `#/playlist/${id}`
  })
  const remove = p?.id && h('button.quiet', { type: 'button', onclick: () => dialog(`Delete “${p.name}”?`, h('p', null, 'It disappears from your library on every device.'), h('.bar', null,
    h('button.solid', { onclick: act(async () => { await setSaved(p.uri, false); $('#dlg').close(); location.hash = '#/library/playlists'; toast('Playlist deleted', () => setSaved(p.uri, true)) }) }, 'Delete playlist'), h('button.quiet', { onclick: () => $('#dlg').close() }, 'Keep it'))) }, 'Delete…')
  dialog(p?.id ? 'Edit playlist' : 'New playlist', h('form', { onsubmit: save }, h('label', null, 'Name', name), h('label', null, 'Description', about), h('label', null, 'Cover image', file), h('label.check', null, pub, 'Public'),
    h('.bar', null, h('button.solid', null, p?.id ? 'Save' : 'Create'), h('button.quiet', { type: 'button', onclick: () => $('#dlg').close() }, 'Cancel'), remove)))
}

// ---- setup: one step at a time, always starting at the first unfinished one
const ext = (url, text, tag = 'a') => h(tag, { type: 'button', onclick: act(() => invoke('open_spotify', { url })) }, text)
const DASHBOARD = 'https://developer.spotify.com/dashboard'
const copyRow = (name, text) => h('.copy', null, h('span', null, name), h('code', null, text), h('button.quiet', { type: 'button', ariaLabel: `Copy ${name}`, onclick: act(async e => { const b = e.currentTarget; await navigator.clipboard.writeText(text); b.textContent = 'Copied' }) }, 'Copy'))
const CALLBACK = 'http://127.0.0.1:8000/callback'
// Coming back from Spotify's page with a copied Client ID is all it takes. Rust only hands over text shaped like one.
let watching = false, tried = ''
addEventListener('focus', act(async () => {
  const input = $('#dlg').open && step === 1 && watching && $('#dlg form input')
  if (!input || $('#dlg .solid').disabled) return
  const id = await invoke('copied_id')
  if (id && id !== tried) { tried = input.value = id; input.form.requestSubmit() }
}))
let step = 0, anew = false
/** Opens the Spotify app and starts a song there: Kaiku often shows up in its device list only while music plays. */
async function openSpotify() {
  const byHand = 'Play any song in Spotify, then click its devices icon and pick Kaiku.'
  await invoke('open_spotify', { url: 'spotify:' })
  for (let i = 0; i < 15 && $('#dlg').open && step === 3; i++) {
    const app = (await devices()).find(d => d.type === 'Computer' && !d.is_restricted)
    if (app) {
      if (!(await api('GET', '/me/player'))?.is_playing) {
        const song = (await get('/me/player/recently-played?limit=50', 2)).items[0]?.track.uri
        if (!song) return byHand
        await api('PUT', `/me/player/play?device_id=${app.id}`, { uris: [song] })
      }
      return 'A song is playing. In Spotify, click the devices icon at the bottom right and pick Kaiku.'
    }
    await new Promise(r => setTimeout(r, 2000))
  }
  return byHand
}
const setupStep = s => !s.logged_in ? 1 : engine.paired ? 4 : engine.state === 'running' ? 3 : 2
async function setup() {
  const s = await invoke('status')
  step = setupStep(s)
  const say = h('p.say', { role: 'status' }), later = h('button.quiet', { type: 'button', onclick: () => { localStorage.setup = 'done'; $('#dlg').close() } }, 'Skip, I’ll play on other devices')
  /** Run a step's work with its button off; stay on the step and show why if it fails. */
  const work = (text, fn) => async e => {
    e?.preventDefault?.()
    const b = $('#dlg .solid')
    b.disabled = true; say.textContent = text
    try { say.textContent = await fn() ?? '' } catch (x) { say.textContent = x?.message ?? String(x) }
    b.disabled = false
  }
  const paste = (label, text, busy, fn) => {
    const input = h('input', { type: step === 2 ? 'password' : 'text', placeholder: label, ariaLabel: label, required: true, spellcheck: false, autocomplete: 'off', value: step === 1 ? s.client_id : '' })
    const go = work(busy, () => fn(input.value.trim()))
    // Once it's pasted there's nothing left to press.
    input.onpaste = () => setTimeout(() => { if (step === 2 ? input.value.trim() : /^[0-9a-f]{32}$/i.test(input.value.trim())) go() })
    return h('form', { onsubmit: go }, input, say, h('.bar', null, h('button.solid', null, text), step > 1 && later))
  }
  const body = {
    1: () => ['Connect to Spotify', h('p', null, 'Spotify wants everyone to have their own free app ID. Create one, then paste it here.'),
      h('ol', null,
        h('li', null, h('button.quiet', { type: 'button', onclick: act(async () => { await navigator.clipboard.writeText(CALLBACK); await invoke('open_spotify', { url: DASHBOARD + '/create' }); watching = true; say.textContent = 'The Redirect URI is copied. Paste it on Spotify’s page.' }) }, 'Open Spotify’s “Create app” page')),
        h('li', null, 'Type any name and description. Paste the ', h('b', null, 'Redirect URI'), ', tick ', h('b', null, 'Web API'), ' and save.', copyRow('Redirect URI', CALLBACK)),
        h('li', null, 'Copy the ', h('b', null, 'Client ID'), s.os === 'windows' ? ' and come back. Kaiku fills it in by itself.' : ' and paste it here.')),
      paste('Client ID', 'Sign in', 'Finish signing in in your browser…', async clientId => { await invoke('login', { clientId }); forget(true); await begin(); await setup() })],
    2: () => ['Turn on sound', h('p', null, 'Kaiku plays through Soloist, Spotify’s own player. It downloads it from Spotify and keeps it up to date.'),
      ...s.key && !anew ? [say, h('.bar', null, h('button.solid', { onclick: work('Starting the player…', async () => { await startEngine(expired()); return 'Starting the player…' }) }, 'Start the player'), h('button.quiet', { onclick: () => { anew = true; act(setup)() } }, 'Use a new key'), later)]
        : [h('ol', null, h('li', null, ext(DASHBOARD + '/soloist', 'Open Spotify’s player key page', 'button.quiet')), h('li', null, 'Copy your key and paste it here. It stays on this computer.')),
          paste('Player key', 'Download and start', 'Downloading the player…', async key => { await invoke('player_key', { key }); return 'Starting the player…' })]],
    3: () => {
      const help = h('details', null, h('summary', null, 'Kaiku isn’t in the list'), h('ul', null, h('li', null, 'Keep a song playing in Spotify while you look. Kaiku often shows up only then.'), h('li', null, 'Try the Spotify app on this computer first. Phones may not list it until it’s been picked once.'), h('li', null, 'Turn off any VPN, and don’t use guest Wi-Fi.'), h('li', null, 'If Windows asks about network access for Soloist, allow it.')))
      setTimeout(() => { help.open = true }, 40e3)
      return ['Pick Kaiku in Spotify', h('p', null, 'Only needed once. This page moves on by itself.'),
        h('ol', null, h('li', null, 'Press the button. Kaiku opens the Spotify app and starts a song.'), h('li', null, 'In Spotify, click the devices icon and pick ', h('b', null, 'Kaiku'), '.')),
        h('p.dim', null, 'No Spotify app here? Play a song on a phone on the same Wi-Fi and pick Kaiku there.'),
        (say.classList.add('wait'), say), help, h('.bar', null, h('button.solid', { onclick: work('Opening Spotify…', openSpotify) }, 'Open Spotify'), later)]
    },
    4: () => { localStorage.setup = 'done'; return ['You’re ready', h('p', null, 'Music now plays on this computer. Pick a look; you can change everything later.'), gallery(), h('.bar', null, h('button.solid', { onclick: () => $('#dlg').close() }, 'Start listening'),)] },
  }[step]()
  const d = dialog(body[0], h('.steps', { role: 'img', ariaLabel: `Step ${Math.min(step, 3)} of 3` }, [1, 2, 3].map(n => h(n < step ? 'i.done' : n === step ? 'i.now' : 'i')).flat()), ...body.slice(1))
  d.oncancel = e => { if (step === 1) e.preventDefault() }
  if (step === 2) say.textContent = why()
}
// Soloist quits without a key. That's what step 2 asks for, not an error.
const why = () => /needs your key/.test(engine.message) ? '' : engine.message
// The player's own events move steps 2 and 3 along.
addEventListener('playing', () => {
  if (!$('#dlg').open || !$('#dlg .steps') || step < 2 || step > 3) return
  if (setupStep({ logged_in: true }) !== step) { anew = false; act(setup)() } else if (step === 2 && why()) $('#dlg .say').textContent = why()
})
addEventListener('signedout', () => { setSignedIn(false); if (!$('#dlg').open) act(setup)() })
addEventListener('setup', act(setup))

// ---- settings page
PAGES.lyrics = async () => lyricsPage()
PAGES.theme = themePage
PAGES.dj = async () => djPage()
let part = 'sound'
PAGES.settings = async to => {
  if (['sound', 'look', 'layout', 'app', 'keys'].includes(to)) part = to
  const s = await invoke('status')
  let { normalization, exclusive } = s
  const options = act(() => {
    level.value = normalization; alone.checked = exclusive; best.checked = exclusive && normalization === 'off'
    return invoke('player_options', { normalization, exclusive })
  })
  const level = choose({ auto: 'Don’t change', off: 'Off', quiet: 'Quiet', normal: 'Normal', loud: 'Loud' }, normalization, v => { normalization = v; options() })
  const alone = flip(exclusive, on => { exclusive = on; options() })
  const best = flip(exclusive && normalization === 'off', on => { exclusive = on; if (on) normalization = 'off'; options() })
  const fadeOut = h('output'), fade = h('input', { type: 'range', min: 0, max: 12, value: s.fade, ariaLabel: 'Fade between songs', onchange: act(() => invoke('set_fade', { secs: +fade.value })), oninput: () => { fadeOut.textContent = +fade.value ? fade.value + ' s' : 'Off'; fade.style.setProperty('--fill', fade.value / .12 + '%') } })
  fade.oninput()
  const state = h('small'), dot = h('i.dot'), fix = h('button.quiet', { onclick: act(setup) })
  const update = () => {
    if (state.dataset.shown && !state.isConnected) return removeEventListener('playing', update)
    const ready = engine.paired
    state.textContent = ready ? `Ready as “${engine.name}”` : engine.message || (s.key ? 'Setup isn’t finished' : 'Not set up. Music plays on your other devices.')
    fix.textContent = s.key ? 'Fix' : 'Set up'
    fix.hidden = ready; dot.classList.toggle('good', ready)
  }
  update()
  addEventListener('playing', update)
  queueMicrotask(() => { state.dataset.shown = 1 })
  // One part at a time. A search looks through all of them.
  const find = h('input', { type: 'search', placeholder: 'Search settings', ariaLabel: 'Search settings', oninput: () => {
    const q = find.value.trim().toLowerCase()
    for (const x of sections) {
      x.hidden = !q && x.id !== 'set-' + part
      x.querySelectorAll('.opt').forEach(o => { o.hidden = !(o.textContent + x.firstChild.textContent).toLowerCase().includes(q) })
    }
    box.classList.toggle('finding', !!q)
    none.hidden = !q || sections.some(x => x.querySelector('.opt:not([hidden])'))
    for (const b of tabs) b.ariaSelected = b.ariaPressed = !q && b.value === part
  } }), none = h('p.empty', { role: 'status' }, 'No setting with that name.')
  const button = (text, fn) => h('button.quiet', { onclick: act(fn) }, text)
  const keys = { 'Play or pause': 'Space', 'Next or previous': 'Ctrl + → ←', 'Skip 10 seconds': 'Shift + → ←', Volume: 'Ctrl + ↑ ↓', Mute: 'M', 'Save the song': 'L', 'Add the song to a playlist': 'P', Equalizer: 'E', 'Select songs': 'Ctrl or Shift + click', 'Select every song': 'Ctrl + A', 'Full-screen player': 'F', Lyrics: 'Y', 'Shrink the library': 'Ctrl + B', 'Standard look': 'Ctrl + Shift + R', Search: 'Ctrl + K', 'Find in a list': 'Ctrl + F', 'See these shortcuts': '?' }
  eq = s.eq
  const presets = Object.keys(curves()), nameNow = curveName()
  const preset = choose({ ...!nameNow && { '': 'My own mix' }, ...Object.fromEntries(presets.map(n => [n, n])) }, nameNow ?? '', act(async n => { if (n) { await setEq({ on: true, gains: [...curves()[n]] }); power.checked = true } }), 'Preset')
  const power = flip(eq.on, act(on => setEq({ ...eq, on })))
  power.ariaLabel = 'Equalizer'
  const sections = [
    group('sound', 'Sound',
      h('.opt', null, h('span', null, 'Sound on this computer', dot, state), h('span.bar', null, s.key && button('Restart player', async () => { await startEngine(); toast('Player restarted') }), fix)),
      opt('Best sound', 'Straight to your speakers: no mixing by Windows, no levelling, no equalizer, no fade. Other apps go silent while music plays', best),
      s.eq_ready && opt('Equalizer', s.exclusive ? 'No effect while exclusive audio output is on' : 'Pick a preset, or make your own', h('span.bar', null, preset, button('Adjust', equalizer), power)),
      s.eq_ready && opt('Fade between songs', s.exclusive ? 'No effect while exclusive audio output is on' : 'Each song fades out, and the next one fades in', h('span.bar', null, fade, fadeOut)),
      opt('Volume levelling', 'Plays every track at a similar loudness', level),
      opt('Exclusive audio output', 'Other apps go silent while music plays. The equalizer and the fade have no effect', alone)),
    group('look', 'Look', everyday()),
    group('layout', 'Layout', opt('Show the now playing panel', 'On the right in wide windows', flip(!document.body.classList.contains('solo'), on => panel(!on))), opt('Shrink the library to icons', null, flip(document.body.classList.contains('rail'), fold)),
      list('Home, DJ and stats', 'layout'), list('Player', 'dock'), slide('Cover size', 'cards', ' px'), slide('Sidebar width', 'sidewidth', ' px'), slide('Now playing width', 'panelwidth', ' px'), opt('Hide parts', 'Choose what the sidebar, player and Home show', button('Choose', () => { location.hash = '#/theme/layout' }))),
    group('app', 'App',
      h('.opt.who', null, me.images?.length > 0 && pic(me.images, 44), h('span', null, me.display_name ?? 'Signed in', h('small', null, 'Your Spotify account')), button('Sign out', async () => { await invoke('logout'); forget(true); localStorage.removeItem('searches'); names.clear(); hint(); setSignedIn(false); await setup() })),
      s.os !== 'linux' && opt('Keep playing when the window closes', 'Kaiku stays in the tray', flip(s.tray, act(on => invoke('set_tray', { on })))),
      s.autostart != null && opt('Start with Windows', 'Opens quietly in the tray', flip(s.autostart, act(on => invoke('set_autostart', { on })))),
      s.game != null && opt('Gaming mode', 'While a game fills the screen, Kaiku rests, and these work inside the game: Ctrl + Alt + Space plays or pauses, ← → change the song, ↑ ↓ the volume', flip(s.game, act(on => invoke('set_game', { on })))),
      s.stand_in != null && opt('Open Kaiku instead of Spotify', 'Your Spotify shortcuts open Kaiku. Turn it off to get Spotify back', flip(s.stand_in, async on => { try { await invoke('set_stand_in', { on }) } catch (e) { toast(String(e)); route() } })),
      opt('Updates', `You have version ${s.version}. Checked at start and every 6 hours`, button('Check now', () => lookForUpdate(true)))),
    group('keys', 'Shortcuts', h('.keys', null, Object.entries(keys).map(([what, key]) => opt(what, null, h('kbd', null, key)))))]
  const tabs = sections.map((x, i) => h('button.chip', { role: 'tab', value: x.id.slice(4), onclick: e => { part = e.currentTarget.value; find.value = ''; find.oninput(); page.scrollTop = 0 } }, icon(['vol', 'brush', 'panel', 'device', 'keys'][i]), x.firstChild.textContent))
  const box = h('.settings.cards', null, h('header', null, h('.bar', null, h('h1', null, 'Settings'), find), h('.bar', { role: 'tablist' }, tabs)), sections, none,
    h('p.dim', null, 'Music, artwork and metadata provided by Spotify. Kaiku is not made or endorsed by Spotify.'))
  find.oninput()
  return [box]
}

// ---- equalizer
const HZ = ['32', '64', '125', '250', '500', '1k', '2k', '4k', '8k', '16k']
const CURVES = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 'Bass boost': [12, 12, 9, 3, -1, -1, 0, 0, 0, 0], 'More bass': [9, 8, 6, 3, 0, 0, 0, 0, 0, 0], 'More treble': [0, 0, 0, 0, 0, 0, 3, 6, 8, 9], 'Clear voice': [-6, -4, -1, 2, 5, 6, 6, 3, 0, -1],
  Lively: [8, 6, 3, 0, -1, -1, 0, 3, 6, 8], Warm: [5, 5, 5, 3, 2, 0, -1, -3, -4, -4], Rock: [6, 5, 3, 0, -1, 0, 3, 5, 5, 5], Pop: [-1, 2, 3, 3, 0, 2, 3, 3, 3, 2], Electronic: [9, 8, 3, 0, -3, 0, 2, 3, 6, 8],
  'Hip hop': [9, 8, 5, 3, -1, -1, 2, 0, 3, 5], Acoustic: [3, 3, 3, 2, 2, 2, 3, 5, 3, 2], 'Small speakers': [-9, -3, 5, 6, 3, 0, 2, 3, 3, 2], 'Late night': [-7, -6, -3, 0, 2, 3, 2, 0, -3, -4],
}
let eq = { on: false, gains: CURVES.Flat }
const ownCurves = () => JSON.parse(localStorage.curves ?? '{}'), curves = () => ({ ...CURVES, ...ownCurves() })
const curveName = () => Object.entries(curves()).find(([, c]) => c.join() === eq.gains.join())?.[0]
const showEq = () => $('#equalizer').classList.toggle('on', eq.on)
/** A line through all bands. Each piece levels out at its band, so it never swings past one. */
const wave = gains => `M0 ${12 - gains[0]}H5` + gains.slice(1).map((g, i) => `C${10 * i + 10} ${12 - gains[i]} ${10 * i + 10} ${12 - g} ${10 * i + 15} ${12 - g}`).join('') + 'H100'
function drawing(...paths) {
  const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg')
  s.setAttribute('viewBox', '0 0 100 24'); s.setAttribute('preserveAspectRatio', 'none'); s.setAttribute('aria-hidden', 'true')
  s.append(...paths.map(d => { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); return p }))
  return s
}
/** `save` is off while a slider still moves. */
const setEq = (next, save = true) => { eq = next; showEq(); return invoke('set_eq', { eq, save }) }
async function equalizer() {
  const s = await invoke('status')
  if (!s.eq_ready) return dialog('Equalizer', h('p', null, 'The equalizer only works on Windows.'))
  eq = s.eq
  const save = act(() => setEq(eq)), live = throttle(40, act(() => setEq(eq, false)))
  const on = flip(eq.on, v => { eq = { ...eq, on: v }; box.classList.toggle('idle', !v); save() })
  on.ariaLabel = 'Equalizer on'
  const curve = drawing('', ''), [fill, line] = curve.children
  const sign = g => (g > 0 ? '+' : '') + g
  const bands = HZ.map((hz, i) => {
    const out = h('output'), r = h('input', { type: 'range', min: -12, max: 12, step: 1, ariaLabel: `${hz} Hz`, onchange: save, oninput: () => set(i, +r.value) })
    return { r, el: h('label', null, out, r, hz), set: g => { r.value = g; out.textContent = sign(g) } }
  })
  const set = (i, g) => { eq = { on: true, gains: eq.gains.with(i, g) }; show(); live() }
  const bars = HZ.map(() => h('i')), box = h('div', { id: 'bands', title: 'Drag to draw. Double-click for 0' }, h('.live', null, bars), curve, h('.db', null, ['+12', '0', '−12'].map(t => h('span', null, t))), bands.map(b => b.el)), chips = h('.presets')
  // The whole graph can be drawn on. Bands a fast hand jumps over are filled in.
  let last
  const at = e => { const r = curve.getBoundingClientRect(), in_ = (v, max) => Math.max(0, Math.min(max, v)); return [in_(Math.floor((e.clientX - r.left) / r.width * 10), 9), Math.round(12 - in_((e.clientY - r.top) / r.height * 24, 24))] }
  box.onpointerdown = e => { if (e.button) return; box.setPointerCapture(e.pointerId); last = at(e); set(...last); bands[last[0]].r.focus({ preventScroll: true }) }
  box.onpointermove = e => {
    if (!last) return
    const [i, g] = at(e), [from, was] = last, n = Math.abs(i - from)
    for (let k = n ? 1 : 0; k <= n; k++) set(from + Math.sign(i - from) * k, n ? Math.round(was + (g - was) * k / n) : g)
    last = [i, g]
  }
  box.onpointerup = box.onpointercancel = () => { if (last) { last = null; save() } }
  box.ondblclick = e => { set(at(e)[0], 0); save() }
  const extra = h('.bar')
  const show = () => {
    const name = curveName()
    on.checked = eq.on; box.classList.toggle('idle', !eq.on)
    bands.forEach((b, i) => b.set(eq.gains[i]))
    line.setAttribute('d', wave(eq.gains)); fill.setAttribute('d', wave(eq.gains) + 'V12H0z')
    for (const c of chips.children) c.ariaPressed = c.textContent === name
    extra.replaceChildren(h('button.solid', { onclick: () => $('#dlg').close() }, 'Done'),
      ...name ? Object.hasOwn(ownCurves(), name) ? [h('button.quiet', { onclick: () => { const { [name]: _, ...rest } = ownCurves(); localStorage.curves = JSON.stringify(rest); list() } }, `Delete “${name}”`)] : []
        : [h('form.bar', { onsubmit: e => { e.preventDefault(); const n = field.value.trim(); if (Object.hasOwn(CURVES, n)) return toast('That name is taken.'); localStorage.curves = JSON.stringify({ ...ownCurves(), [n]: eq.gains }); list() } }, field, h('button.quiet', null, 'Save preset'))])
  }
  const field = h('input', { placeholder: 'Name your preset', ariaLabel: 'Preset name', required: true, maxLength: 24 })
  const list = () => { chips.replaceChildren(...Object.entries(curves()).map(([name, c]) => h('button.chip', { onclick: () => { eq = { on: true, gains: [...c] }; show(); save() } }, drawing(wave(c.map(g => g * 1.8))), name))); show() }
  list()
  // Settings shows the same switch and preset.
  $('#dlg').onclose = () => { $('#dlg').onclose = null; if (location.hash.startsWith('#/settings')) route() }
  dialog('Equalizer', h('label.check', null, on, 'On'), chips, box, h('.zones', null, ['Bass', 'Mids', 'Treble'].map(t => h('span', null, t))),
    s.exclusive ? h('.opt', null, h('span', null, 'Exclusive audio output is on, so the equalizer has no effect.'), h('button.quiet', { onclick: act(async () => { await invoke('player_options', { normalization: s.normalization, exclusive: false }); equalizer() }) }, 'Turn it off'))
      : h('p.dim', null, 'Drag across the graph to draw your sound. Works for music Kaiku plays on this computer.'), extra)
  if (prefs.lite || matchMedia('(prefers-reduced-motion:reduce)').matches) return
  // The music itself, measured by the equalizer. Heights are relative to the loudest band lately, so a low volume shows too.
  for (let top = -60; box.isConnected && $('#dlg').open; await new Promise(r => setTimeout(r, 60))) {
    if (document.hidden) continue
    const now = await invoke('eq_levels')
    top = Math.max(top - .15, -60, ...now)
    bars.forEach((b, i) => { b.style.transform = `scaleY(${Math.max(0, Math.min(1, (now[i] - top + 36) / 38))})` })
  }
}

// ---- library sidebar
const KINDS = { playlists: ['Playlists', '/me/playlists?limit=50'], albums: ['Albums', '/me/albums?limit=50', i => i.album], artists: ['Artists', '/me/following?type=artist&limit=50'], shows: ['Podcasts', '/me/shows?limit=50', i => i.show] }
let kind = 'playlists'
/** The cover plays, the rest of the row opens. Shrunk to icons, the cover opens too. */
function quick(el, name, fn) {
  const p = el.querySelector('.pic')
  p.append(icon('play', true)); p.lastChild.classList.add('quick'); p.title = `Play ${name}`
  plays(p, el.dataset.uri, fn)
  const go = p.onclick
  p.onclick = e => { if (!document.body.classList.contains('rail')) { e.preventDefault(); go() } }
  return el
}
// Pins are kept per account.
const pins = () => JSON.parse(localStorage['pins ' + me.id] ?? '[]')
function pinItem(x) {
  const old = pins(), on = old.some(p => p.uri === x.uri)
  return [on ? 'Unpin' : 'Pin to the top', () => { localStorage['pins ' + me.id] = JSON.stringify(on ? old.filter(p => p.uri !== x.uri) : [...old, slim(x)]); toast(on ? 'Unpinned' : 'Pinned to the top of your library'); shelf() }, 'pin']
}
const ORDERS = { '': 'Spotify’s order', recent: 'Recently played', az: 'A to Z' }
const sortShelf = e => menu(under(e.currentTarget), ['Sort your library', ...Object.entries(ORDERS).map(([k, t]) => [t, () => { localStorage.order = k; shelf() }, (localStorage.order ?? '') === k ? 'check' : 'none'])])
async function shelf() {
  const mine = kind, [, path, open = i => i] = KINDS[mine]
  $('#kinds').replaceChildren(...Object.entries(KINDS).map(([k, v]) => h('button.chip', { ariaPressed: k === mine, onclick: () => { kind = k; shelf() } }, v[0])))
  try {
    const order = localStorage.order, r = await get(path), list = r.artists ?? r, all = [...list.items]
    if (order) for (let next = list.next; next;) { const r = await get(next), l = r.artists ?? r; all.push(...l.items); next = l.next }
    const at = order === 'recent' && new Map(heard(await get('/me/player/recently-played?limit=50', 2).then(r => r.items, () => [])).reverse().map(x => [x.uri, x.at]))
    if (mine !== kind) return
    const items = all.filter(Boolean).map(open), top = pins().filter(p => p.type + 's' === mine).map(p => items.find(x => x.uri === p.uri) ?? p), pinned = new Set(top.map(x => x.uri))
    if (order === 'az') items.sort((a, b) => abc(a.name, b.name))
    if (at) items.sort((a, b) => (at.get(b.uri) ?? 0) - (at.get(a.uri) ?? 0))
    hint(items.slice(0, 50).map(x => x.name))
    $('#shelf').replaceChildren(
      ...mine === 'playlists' ? [quick(h('a.item.liked', { href: '#/library/tracks', 'data-uri': liked() }, pic(null, 44, 'heart'), h('div', null, h('b', null, 'Liked songs'), h('p', null, 'Your saved tracks'))), 'Liked songs, shuffled', shuffleLiked)] : [],
      ...[...top, ...items.filter(x => !pinned.has(x.uri))].map(x => {
        const el = h(x.type === 'artist' ? 'a.item.round' : 'a.item', { href: hrefOf(x.uri), title: x.name, ondblclick: act(() => play({ context: x.uri })) }, pic(x.images, 44), h('div', null, h('b', null, x.name), h('p', null, pinned.has(x.uri) && icon('pin'), subtitle(x))))
        el.dataset.uri = x.uri
        el.oncontextmenu = e => menu([e.clientX, e.clientY], [...playMenu(x), x.owner?.id !== me.id && ['Remove from library', async () => { await setSaved(x.uri, false); unsaved(x.uri) }, 'close'], '-', ...share(x.uri)])
        quick(el, x.name, () => play({ context: x.uri }))
        if (x.type === 'playlist' && canEdit(x)) {
          el.ondragover = e => { if (dragged.length && dragged.every(u => SONG.test(u))) { e.preventDefault(); el.classList.add('drop') } }
          el.ondragleave = () => el.classList.remove('drop')
          el.ondrop = act(async e => { e.preventDefault(); el.classList.remove('drop'); await addInto(x, dragged) })
        }
        return el
      }),
      list.next && !order ? h('a.item', { href: `#/library/${mine}` }, icon('more'), 'Show all') : '')
    mark()
  } catch (e) { $('#shelf').replaceChildren(empty(e.message ?? String(e), h('button.quiet', { onclick: shelf }, 'Try again'))) }
}
const mark = () => document.querySelectorAll('#shelf .item').forEach(a => { a.ariaCurrent = a.hash === location.hash ? 'page' : null; a.classList.toggle('playing', a.dataset.uri !== S.item?.uri && current(a.dataset.uri)) })
addEventListener('playing', mark)
addEventListener('library', shelf)

// ---- navigation
const win = window.__TAURI__.window.getCurrentWindow()
let visit = 0, here
const spots = new Map() // how far each visited page was scrolled, for Back and Forward
// Left running, a list's observer keeps the whole list in memory.
const swap = (...kids) => { anchor = null; picks.replaceChildren(); for (const e of page.children) e.stop?.(); page.replaceChildren(...kids); tintPage(); covered() }
const pageAt = hash => { const [name = 'home', ...args] = hash.slice(2).split('/').filter(Boolean).map(decodeURIComponent); return { name, args, load: () => (PAGES[name] ?? PAGES.home)(...args) } }
// A click takes about 100 ms from press to release. The page starts loading at the press.
let early
const tooEarly = () => { early?.kids.then(k => { for (const e of k.flat()) e?.stop?.() }, () => {}); early = null }
addEventListener('pointerdown', e => {
  const a = e.button === 0 && !e.ctrlKey && !e.shiftKey && e.target.closest?.('a[href^="#/"]')
  if (!a || a.hash === location.hash || !/^#\/(playlist|album|artist|discography|show|library|stats)\//.test(a.hash)) return
  tooEarly()
  early = { hash: a.hash, at: Date.now(), kids: pageAt(a.hash).load() }
  early.kids.catch(() => {})
})
const opened = () => document.documentElement.classList.remove('opening')
async function route() {
  const mine = ++visit, first = mine === 1
  if (!first) opened()
  if (here && page.ariaBusy !== 'true') spots.set(here, page.scrollTop)
  const { name, args, load } = pageAt(location.hash)
  document.querySelectorAll('nav a, #places a').forEach(a => { const [, to, sub] = a.hash.split('/'); a.ariaCurrent = to === name && (to !== 'library' || sub === args[0]) ? 'page' : null })
  if (document.activeElement !== $('#q')) $('#q').value = name === 'search' ? args[1] ?? '' : ''
  mark()
  document.body.classList.toggle('words', name === 'lyrics')
  $('#words').classList.toggle('on', name === 'lyrics')
  // Fast pages swap straight in. Slow ones show placeholders.
  page.ariaBusy = 'true'
  const slow = setTimeout(() => swap(wait()), prefs.turn === 'fly' ? 600 : 180) // a placeholder would take the flying cover away
  if (early?.hash !== location.hash || Date.now() - early.at > 1500) tooEarly()
  const started = early?.kids; early = null
  let kids
  try { kids = await (started ?? load()) } catch (e) { kids = [empty(reason(e), h('button.quiet', { onclick: route }, 'Try again'))] }
  clearTimeout(slow)
  if (mine !== visit) return
  page.ariaBusy = null
  const moving = fly(() => { if (mine === visit) swap(...kids.flat().filter(Boolean)) })
  if (moving) { await moving; if (mine !== visit) return }
  if (!history.state) history.replaceState(crypto.randomUUID(), '')
  here = history.state
  const spot = page.scrollTop = spots.get(here) ?? 0
  if (first) setTimeout(opened, 2200) // the blocks have landed
  else turnPage(page)
  // Lists fill in after the page is shown.
  for (let i = 0, at = page.scrollTop; i < 20 && at < spot - 2; i++) {
    await new Promise(r => setTimeout(r, 50))
    if (mine !== visit || page.scrollTop !== at) break // gone, or scrolling by hand
    page.scrollTop = spot; at = page.scrollTop
  }
}
addEventListener('hashchange', () => {
  // A search still waiting to start, or a focused search box, would pull the listener back to search.
  if (!location.hash.startsWith('#/search')) { clearTimeout(typing); $('#q').blur() }
  route()
})
// Links and pictures can be dragged by default, so a click with a moving hand did nothing. Only tracks are for dragging.
addEventListener('dragstart', e => { if (!e.target.closest?.('.track') || e.target.matches('a')) { e.preventDefault(); e.stopPropagation() } }, true)
let freshen, stale = false
/** Home changes only at its top, not under someone reading further down. It catches up when they come back. */
function freshHome() { stale = /^(#\/home)?$/.test(location.hash) && page.scrollTop >= 40; if (!stale && /^(#\/home)?$/.test(location.hash)) route() }
page.addEventListener('scroll', () => { if (stale) freshHome() }, { passive: true })
addEventListener('fresh', () => { clearTimeout(freshen); freshen = setTimeout(() => { freshHome(); if (localStorage.order === 'recent') shelf() }, 300) })

let typing
$('#q').onfocus = () => { if (!$('#q').value) location.hash = '#/search' }
$('#q').oninput = e => {
  clearTimeout(typing)
  typing = setTimeout(() => {
    const q = $('#q').value.trim()
    const m = q.match(/(?:open\.spotify\.com\/(?:intl-\w+\/)?|spotify:)(track|album|artist|playlist|show|episode|audiobook)[/:](\w+)/)
    if (m) { $('#q').value = ''; $('#q').blur(); location.hash = `#/${m[1]}/${m[2]}`; return }
    const now = location.hash.split('/')
    const to = q ? `#/search/${now[1] === 'search' && now[2] || 'all'}/${enc(q)}` : '#/search'
    now[1] === 'search' ? (history.replaceState(null, '', to), route()) : location.hash = to
  }, e ? 350 : 0)
}
$('#q').onkeydown = e => { if (e.key === 'Enter') { keepSearch($('#q').value.trim()); $('#q').oninput() } }
// Every icon button says what it does, and its key. The browser's own tips are slow, and the keyboard never gets them.
const KEYS = { play: 'Space', next: 'Ctrl + →', prev: 'Ctrl + ←', mute: 'M', like: 'L', keep: 'P', words: 'Y', zen: 'F', equalizer: 'E', fold: 'Ctrl + B' }, TIPPED = 'button[aria-label]:not(.go, .num), .rail #places a'
let tipTimer, tipped, warm = 0
function tipFor(b) {
  clearTimeout(tipTimer)
  const tip = $('#tip')
  if (tip.matches(':popover-open')) { tip.hidePopover(); warm = Date.now() + 300 } // the next one comes at once
  if (b) tipTimer = setTimeout(() => {
    if (!b.checkVisibility()) return
    tip.replaceChildren(b.ariaLabel, ...KEYS[b.id] ? [h('kbd', null, KEYS[b.id])] : [])
    tip.showPopover()
    const r = b.getBoundingClientRect(), y = r.bottom + 6
    tip.style.left = Math.max(8, Math.min(r.left + (r.width - tip.offsetWidth) / 2, innerWidth - tip.offsetWidth - 8)) + 'px'
    tip.style.top = (y + tip.offsetHeight + 8 < innerHeight ? y : r.top - tip.offsetHeight - 6) + 'px'
  }, Date.now() < warm ? 0 : 400)
}
addEventListener('pointerover', e => { const b = e.target.closest?.(TIPPED); if (b !== tipped) tipFor(tipped = b) })
addEventListener('focusin', e => { if (e.target.matches(':focus-visible')) tipFor(e.target.closest(TIPPED)) })
for (const type of ['pointerdown', 'keydown', 'wheel', 'blur']) addEventListener(type, () => tipFor(), { capture: true, passive: true })

addEventListener('offline', () => { $('#offline').hidden = false })
addEventListener('online', () => { $('#offline').hidden = true; if (page.querySelector('.empty button')) route() })
$('#offline').hidden = navigator.onLine
for (const [id, name, fn] of [['#back', 'back', () => history.back()], ['#fwd', 'fwd', () => history.forward()], ['#settings', 'gear', () => { location.hash = '#/settings' }], ['#equalizer', 'eq', act(equalizer)], ['#customize', 'brush', () => { location.hash = '#/theme' }], ['#fold', 'rail', () => fold(!document.body.classList.contains('rail'))], ['#hide', 'close', () => panel(true)], ['#zen', 'full', act(() => zen())], ['#add', 'add', () => editPlaylist()], ['#sort', 'sort', sortShelf], ['#keep', 'add', act(() => addTo([S.item.uri]))], ['#min', 'min', () => win.minimize()], ['#max', 'max', () => win.toggleMaximize()], ['#close', 'close', () => win.close()]]) { $(id).append(icon(name)); $(id).onclick = fn }

addEventListener('keydown', e => {
  const ctrl = e.ctrlKey || e.metaKey
  if (ctrl && /^[kf]$/i.test(e.key)) { e.preventDefault(); const box = e.key.toLowerCase() === 'f' && ($('#dlg').open ? $('#dlg') : page).querySelector('input[type=search]') || $('#q'); box.focus(); box.select(); return }
  if ($('#dlg').open || e.target.closest('input, textarea, select, [popover]')) return
  if (e.key === ' ' && e.target.closest('button, a, summary')) return
  const key = (ctrl ? 'C' : '') + (e.shiftKey ? 'S' : '') + (e.key.length === 1 ? e.key.toLowerCase() : e.key)
  const fn = { ' ': toggle, CArrowRight: () => skip('next'), CArrowLeft: () => skip('prev'), SArrowRight: () => seek(position() + 1e4), SArrowLeft: () => seek(position() - 1e4), CArrowUp: () => volume(S.volume + 5), CArrowDown: () => volume(S.volume - 5), f: () => zen(), y: () => $('#words').click(), Cb: () => fold(!document.body.classList.contains('rail')), Escape: () => picks.isConnected ? unpick() : zen(false), Ca: pickAll, m: mute, 'S?': () => { location.hash = '#/settings/keys' }, l: like, e: equalizer, p: () => S.item && addTo([S.item.uri]) }[key]
  if (fn) { e.preventDefault(); act(fn)() }
})

async function begin() {
  forget()
  me = await recall('/me', 1440)
  djName(me.display_name)
  setSignedIn(true)
  shelf()
  route()
}
$('#now').oncontextmenu = e => { if (S.item) menu([e.clientX, e.clientY], trackMenu(S.item)) }
// Behave like an app, not a web page: no browser menu, no reload keys.
addEventListener('contextmenu', e => { if (!e.target.closest('input, textarea')) e.preventDefault() })
addEventListener('keydown', e => { if (e.key === 'F5' || (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r') e.preventDefault() })
// ---- screensaver: after five quiet minutes only the cover, the time and the background stay
let quietSince = Date.now(), seenAt = '', rested = false
const clock = h('div', { id: 'clock', ariaHidden: 'true' })
const tick = () => { clock.textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) }
function rest(on) {
  if (on === document.body.classList.contains('rest')) return
  if (on) { rested = !document.body.classList.contains('zen'); tick(); $('#panel').append(clock) } else clock.remove()
  morph(() => { document.body.classList.toggle('rest', on); if (rested) document.body.classList.toggle('zen', on) }, $('#art'), () => $('#art'))
}
for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel']) addEventListener(type, e => {
  // The browser also reports a "move" when the page changes under a still mouse.
  if (type === 'pointermove' && seenAt === (seenAt = e.screenX + ' ' + e.screenY)) return
  quietSince = Date.now(); rest(false)
}, { capture: true, passive: true })
setInterval(() => {
  if (document.body.classList.contains('rest')) return tick()
  if (prefs.rest && Date.now() - quietSince > 3e5 && !document.hidden && document.hasFocus() && innerWidth > 760 && !$('#dlg').open && !location.hash.startsWith('#/lyrics')) rest(true)
}, 1e4)
async function zen(on = !document.body.classList.contains('zen')) {
  if (on === document.body.classList.contains('zen')) return
  const turn = () => document.body.classList.toggle('zen', on)
  if (!morphs()) { turn(); return win.setFullscreen(on) }
  // A window that changes size cuts the animation short, so the two take turns.
  if (on) { await win.setFullscreen(true); await new Promise(r => setTimeout(r, 80)) }
  await morph(turn, $('#art'), () => $('#art'))
  if (!on) setTimeout(() => win.setFullscreen(false), 600)
}
const fold = on => { document.body.classList.toggle('rail', on); $('#fold').ariaLabel = on ? 'Expand library' : 'Shrink library'; localStorage.rail = on ? 1 : '' }
fold(!!localStorage.rail)
const panel = off => { document.body.classList.toggle('solo', off); $('#view').classList.toggle('on', !off); localStorage.solo = off ? 1 : '' }
panel(!!localStorage.solo)
// Drag the inner edge of a side panel to size it. The library shrinks to icons when it gets too narrow.
for (const [el, key, way] of [['#side', 'sidewidth', 1], ['#panel', 'panelwidth', -1]]) {
  let from
  const size = e => from.w + (e.clientX - from.x) * way
  const grip = h('i.grip', { title: 'Drag to resize. Double-click for the standard size', ondblclick: () => { if (key === 'sidewidth') fold(false); look({ [key]: DEFAULTS[key] }) } })
  grip.onpointerdown = e => { from = { x: e.clientX, w: $(el).offsetWidth }; grip.setPointerCapture(e.pointerId) }
  grip.onpointermove = e => {
    if (!from) return
    if (key === 'sidewidth') fold(size(e) < 150)
    document.documentElement.style.setProperty(key === 'sidewidth' ? '--side' : '--right', clean({ [key]: size(e) })[key] + 'px')
  }
  grip.onpointerup = grip.onpointercancel = e => { if (from && e.clientX !== from.x) look({ [key]: size(e) < 150 ? prefs[key] : clean({ [key]: size(e) })[key] }); from = null }
  $(el).append(grip)
}
$('#view').onclick = () => panel(!document.body.classList.contains('solo'))

// ---- updates
async function lookForUpdate(loud) {
  const v = await invoke('update_check')
  if (v) { $('#update').replaceChildren('Update', h('span', null, ` to ${v}`)); $('#update').hidden = false }
  if (loud) toast(v ? `Version ${v} is ready` : 'You have the newest version')
}
$('#update').onclick = async () => {
  $('#update').disabled = true
  $('#update').textContent = 'Updating…'
  try { await invoke('update_install') } catch (e) { toast(`Update failed: ${e}`); $('#update').textContent = 'Try update again' }
  $('#update').disabled = false
}
const quietly = () => lookForUpdate().catch(() => {}) // offline or no release yet: try again later
quietly()
setInterval(quietly, 6 * 3600e3)

$('#places').append(...[['home', '#/home', 'Home'], ['search', '#/search', 'Search'], ['orb', '#/dj', 'DJ'], ['bell', '#/new', 'What’s new'], ['stats', '#/stats/short_term', 'Your stats']].map(([i, href, t]) => h('a.to-' + i, { href, ariaLabel: t }, icon(i), h('span', null, t))))
$('#places .to-search').onclick = e => { e.preventDefault(); $('#q').value = ''; $('#q').focus(); location.hash = '#/search' }
look({})
lyricsCard($('#verse'))
invoke('ready_to_show').finally(() => document.documentElement.classList.add('go')) // the opening waits until it can be seen
loadTheme().catch(() => {}) // a theme without its files still works
const st = await invoke('status')
rememberVolume(st.volume)
eq = st.eq; showEq()
// Presets were a third weaker up to 0.16. Whoever wears one gets the stronger one.
const stronger = !curveName() && Object.values(CURVES).find(c => c.join() === eq.gains.map(g => Math.round(g * 1.5)).join())
if (stronger) act(setEq)({ ...eq, gains: [...stronger] })
if (st.key) act(startEngine)()
if (st.logged_in) try { await begin() } catch (e) { if (e.status !== 401) page.replaceChildren(empty(e.message ?? String(e), h('button.quiet', { onclick: act(begin) }, 'Try again'))) }
if (!st.logged_in || localStorage.setup !== 'done') act(setup)()

import { $, h, icon, toast, act, api, get, recall, write, forget, invoke, throttle, norm, pic, time, idOf, hrefOf, plural, menu, under, dialog, BASE } from './core.js'
import './glass.js'
import { lyricsPage } from './lyrics.js'
import { prefs, look, loadTheme, themePage, turnPage, gallery, opt, group, flip, choose } from './theme.js'
import { djPage, djName } from './dj.js'
import { S, engine, play, queueAdd, toggle, skip, seek, volume, like, mute, position, startEngine, rememberVolume, expired, setSignedIn, loadQueue, devices, played } from './player.js'

let me = {}
const page = $('#page')
const enc = encodeURIComponent
const link = uri => `https://open.spotify.com/${uri.split(':').slice(1).join('/')}`
const canEdit = p => p.owner?.id === me.id || p.collaborative
const wait = () => h('.ghosts', { role: 'status', ariaLabel: 'Loading' }, Array.from({ length: 7 }, () => h('i')))

// ---- library state
async function saved(uris) {
  const out = []
  for (let i = 0; i < uris.length; i += 40) out.push(...await get(`/me/library/contains?uris=${enc(uris.slice(i, i + 40).join())}`))
  return out
}
const setSaved = (uri, on) => write(on ? 'PUT' : 'DELETE', `/me/library?uris=${enc(uri)}`)
/** Heart/follow button that shows and toggles saved state. `state` is a boolean or a promise of one. */
function saveButton(uri, state, words) {
  let on = false
  const b = h('button', { ariaLabel: words ? null : 'Save' })
  const draw = () => { b.replaceChildren(words ? words[+on] : icon('heart', on)); b.classList.toggle('on', on); b.ariaPressed = on }
  if (words) b.className = 'quiet'
  Promise.resolve(state).then(v => { on = !!v; draw() }, () => {})
  b.onclick = act(async () => { await setSaved(uri, !on); toast(on ? 'Saved to your library' : 'Removed from your library') })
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
async function addTo(uris) {
  const lists = (await myPlaylists()).filter(canEdit)
  const add = async id => { await write('POST', `/playlists/${id}/items`, { uris }); toast('Added to playlist'); $('#dlg').close() }
  dialog('Add to playlist', h('button.quiet', { onclick: act(() => editPlaylist(null, add)) }, 'New playlist…'), h('.bar', null, lists.map(p => h('button.quiet', { onclick: act(() => add(p.id)) }, p.name))))
}
const share = uri => [
  ['Copy link', async () => { await navigator.clipboard.writeText(link(uri)); toast('Link copied') }],
  ['Open in Spotify', () => invoke('open_spotify', { url: link(uri) })],
]
const trackMenu = (t, extra = []) => [
  ['Add to queue', () => queueAdd(t.uri)],
  /^spotify:(track|episode):/.test(t.uri) && ['Add to playlist…', () => addTo([t.uri])],
  ...extra, '-',
  ...t.artists.slice(0, 3).filter(a => a.uri).map(a => [`Go to ${a.name}`, () => { location.hash = hrefOf(a.uri) }]),
  t.album?.uri && [`Go to ${t.album.name}`, () => { location.hash = hrefOf(t.album.uri) }],
  ...share(t.uri),
]

// ---- pieces
let dragged
function row(t, n, { onplay, extra, heart, album = true }) {
  const by = t.artists.length ? t.artists : t.album ? [t.album] : []
  const more = (x, y) => menu(x, y, trackMenu(t, extra))
  const go = act(onplay)
  const done = t.resume?.fully_played ? 1 : (t.resume?.resume_position_ms ?? 0) / t.dur
  const progress = done > 0 && h('i')
  if (progress) progress.style.width = done * 100 + '%'
  const el = h('.track', { draggable: true, ondragstart: e => { dragged = t.uri; e.dataTransfer.setData('text/plain', link(t.uri)) }, ondragend: () => { dragged = null }, ondblclick: go, oncontextmenu: e => { e.preventDefault(); more(e.clientX, e.clientY) } },
    h('button.num', { ariaLabel: `Play ${t.name}`, onclick: go }, h('span', null, n), icon('play', true)),
    pic(t.images, 42),
    h('.cell', null, h('.name.cell', { title: t.name }, t.name), h('p', null, t.explicit && h('span.e', { title: 'Explicit' }, 'E'), by.flatMap((a, i) => [i ? ', ' : '', h('a', { href: hrefOf(a.uri) }, a.name)])), progress && h('.bar100', null, progress)),
    h('.cell.album', null, album && t.album ? h('a', { href: hrefOf(t.album.uri) }, t.album.name) : t.date ?? ''),
    heart ?? h('span'), h('span.len', null, time(t.dur)),
    h('button', { ariaLabel: `More for ${t.name}`, onclick: e => more(...under(e.currentTarget)) }, icon('more')))
  el.dataset.uri = t.uri
  el.classList.toggle('off', !!t.off)
  el.classList.toggle('playing', t.uri === S.item?.uri)
  return el
}
addEventListener('playing', () => page.querySelectorAll('.track[data-uri]').forEach(r => r.classList.toggle('playing', r.dataset.uri === S.item?.uri)))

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
function card(x) {
  const loose = x.type === 'track' || x.type === 'episode'
  const go = act(() => play(loose ? { uris: [x.uri] } : { context: x.uri }))
  const href = hrefOf(loose ? (x.album ?? x.show)?.uri : x.uri)
  return h(x.type === 'artist' ? '.card.round' : '.card', { oncontextmenu: e => { e.preventDefault(); menu(e.clientX, e.clientY, loose ? trackMenu(norm(x)) : [['Play', go], ['Save to library', async () => { await setSaved(x.uri, true); toast('Saved to your library') }], ...share(x.uri)]) } },
    h('a', { href }, pic(x.images ?? x.album?.images, 300), h('b', { title: x.name }, x.name), h('p', null, subtitle(x))),
    h('button.go', { ariaLabel: `Play ${x.name}`, onclick: go }, icon('play', true)))
}
const grid = (items, one) => h(one ? '.grid.row1' : '.grid', null, items.filter(Boolean).map(card))
/** 'Title.class', items, link to all of them */
const section = (title, items, href) => items.length > 0 && h('section' + (title.match(/\.\w+$/) ?? ''), null, h('h2', null, title.replace(/\.\w+$/, ''), href && h('a', { href }, 'See all')), grid(items, true))
const empty = (text, button) => h('.empty', null, h('p', null, text), button)

/** Endless list. `render(item, index)` may be async per page through `prepare(items)`. */
function pager(box, first, read, render) {
  let next = first, n = 0, busy
  const end = h('div', null, wait())
  const el = h('div', null, box, end)
  const more = () => busy ??= (async () => {
    try {
      if (!next) return
      const r = read(await get(next))
      next = r.next
      const nodes = await render(r.items.filter(Boolean), n)
      n += r.items.length
      // Off-screen groups of rows are skipped entirely. Tracking each row alone was slow in long lists.
      if (nodes[0]?.matches('.track')) {
        const group = h('.group', null, nodes)
        group.style.containIntrinsicHeight = `auto ${nodes.length * 46}px`
        box.append(group)
      } else box.append(...nodes)
      if (!n) box.replaceWith(empty('Nothing here yet.'))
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
  el.all = async () => { while (next) await more() }
  return el
}

/** Rows for a page of tracks, with saved state fetched together. */
async function rows(tracks, start, opts) {
  const likes = saved(tracks.map(t => t.uri))
  return tracks.map((t, i) => row(t, start + i + 1, { ...opts, ...opts.each?.(t, start + i), heart: saveButton(t.uri, likes.then(l => l[i])) }))
}
function filter(list) {
  return h('input', { type: 'search', placeholder: 'Filter', ariaLabel: 'Filter', oninput: act(async e => {
    const q = e.target.value.toLowerCase()
    if (q) await list.all()
    if (q !== e.target.value.toLowerCase()) return
    list.classList.toggle('filtering', !!q)
    list.querySelectorAll('.track, .card').forEach(r => { r.hidden = !r.textContent.toLowerCase().includes(q) })
  }) })
}
function hero(x, kind, facts, images = x.images) {
  const p = pic(images, 300)
  if (kind === 'Artist') p.classList.add('round')
  return h('.hero', null, p, h('div', null, h('.kind', null, kind), h('h1', null, x.name), h('p', null, facts)))
}
const playButtons = (context, extra) => h('.bar', null,
  h('button.solid', { onclick: act(() => play({ context, shuffle: false })) }, icon('play', true), 'Play'),
  h('button.quiet', { onclick: act(() => play({ context, shuffle: true })) }, icon('shuffle'), 'Shuffle'), extra)

// ---- pages
const PAGES = {
  async home() {
    const hour = new Date().getHours()
    const [recent, lists, artists, tracks, fresh] = await Promise.allSettled([
      recall('/me/player/recently-played?limit=50', 2), recall('/me/playlists?limit=50'), recall('/me/top/artists?limit=10&time_range=short_term', 60),
      recall('/me/top/tracks?limit=10&time_range=short_term', 60), recall('/search?q=tag:new&type=album&limit=10', 60)])
    const val = (r, f) => r.status === 'fulfilled' ? f(r.value) ?? [] : []
    // What was played from: the playlist, or else the song's album. Kaiku's own record comes on top of Spotify's, which is late.
    const mine = val(lists, r => r.items), from = new Map()
    for (const { uri, at, album, ...known } of [...played(), ...val(recent, r => r.items).map(({ track, context: c, played_at }) => ({ uri: c?.type === 'playlist' ? c.uri : track.album?.uri, album: track.album, at: Date.parse(played_at) }))].sort((a, b) => b.at - a.at)) {
      if (uri) from.set(uri, { album, ...known, ...from.get(uri) })
    }
    const jump = await Promise.all([...from].slice(0, 6).map(([uri, { album, name, images }]) => {
      if (album?.uri === uri) return album
      if (uri.startsWith('spotify:album:')) return recall(`/albums/${idOf(uri)}`, 1440).catch(() => null)
      return mine.find(p => p?.uri === uri) ?? recall(`/playlists/${idOf(uri)}?fields=id,uri,type,name,images,owner`, 1440).catch(() => name ? { type: 'playlist', uri, name, images } : album)
    }))
    const recents = new Map(jump.filter(Boolean).map(x => [x.uri, x]))
    // Only these six are kept for next time, or storage fills up.
    for (const k of Object.keys(localStorage)) if (/^page:\/(albums|playlists)\//.test(k) && ![...from.keys()].slice(0, 6).some(uri => k.includes(idOf(uri)))) localStorage.removeItem(k)
    if ([recent, lists, artists, tracks, fresh].every(r => r.status === 'rejected')) throw recent.reason
    return [h('h1.hello', null, `${hour < 5 ? 'Still up' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}${me.display_name ? `, ${me.display_name}` : ''}`),
      recents.size > 0 && h('section.recent', null, h('h2', null, 'Jump back in', h('a', { href: '#/stats/recent' }, 'See all')), h('.tiles', null, [...recents.values()].map(card))),
      section('Your playlists.lists', val(lists, r => r.items.slice(0, 20)), '#/library/playlists'),
      section('On repeat this month.repeat', val(tracks, r => r.items), '#/stats/short_term'),
      section('Your artists.artists', val(artists, r => r.items)),
      section('New albums.fresh', val(fresh, r => r.albums?.items))]
  },

  async search(type, q) {
    const TYPES = { track: 'Songs', artist: 'Artists', album: 'Albums', playlist: 'Playlists', show: 'Podcasts', episode: 'Episodes', audiobook: 'Audiobooks' }
    if (!q) return [h('h1', null, 'Find something'), h('h2', null, 'Browse by genre'), h('.bar', null, ['pop', 'rock', 'hip hop', 'electronic', 'metal', 'indie', 'r&b', 'jazz', 'classical', 'folk', 'punk', 'soul', 'house', 'techno', 'ambient', 'country', 'latin', 'k-pop', 'reggae', 'blues'].map(g => h('a.chip', { href: `#/search/all/${enc(`genre:"${g}"`)}` }, g)))]
    const chips = h('.bar', null, Object.entries({ all: 'All', ...TYPES }).map(([k, v]) => h('a.chip', { href: `#/search/${k}/${enc(q)}`, 'aria-current': k === type ? 'page' : null }, v)))
    const songs = (items, start = 0) => { const t = items.map(norm); return rows(t, start, { each: (_, i) => ({ onplay: () => play({ uris: t.slice(i - start).map(x => x.uri) }) }) }) }
    if (type !== 'all') {
      const list = type === 'track' || type === 'episode'
      return [chips, pager(list ? h('div') : h('.grid'), `/search?q=${enc(q)}&type=${type}&limit=10`, r => r[type + 's'], (items, n) => list ? songs(items, n) : items.map(card))]
    }
    const r = await get(`/search?q=${enc(q)}&type=${Object.keys(TYPES)}&limit=10&best_match=true`)
    const best = r.best_match?.items?.[0]
    const tracks = r.tracks?.items.filter(Boolean) ?? []
    if (!Object.keys(TYPES).some(k => r[k + 's']?.items.length)) return [chips, empty(`No results for “${q}”.`)]
    return [chips, best && best.type !== 'track' && h('section', null, h('h2', null, 'Best match'), grid([best])),
      tracks.length > 0 && h('section', null, h('h2', null, 'Songs', h('a', { href: `#/search/track/${enc(q)}` }, 'See all')), await songs(tracks.slice(0, 5))),
      ...Object.entries(TYPES).slice(1).map(([k, v]) => section(v, r[k + 's']?.items.filter(Boolean) ?? [], `#/search/${k}/${enc(q)}`))]
  },

  async library(tab = 'playlists') {
    const TABS = {
      playlists: ['Playlists', '/me/playlists?limit=50'], tracks: ['Liked songs'], albums: ['Albums', '/me/albums?limit=50', i => i.album], artists: ['Artists', '/me/following?type=artist&limit=50'],
      shows: ['Podcasts', '/me/shows?limit=50', i => i.show], episodes: ['Episodes'], audiobooks: ['Audiobooks', '/me/audiobooks?limit=50', i => i.audiobook ?? i],
    }
    const chips = Object.entries(TABS).map(([k, v]) => h('a.chip', { href: `#/library/${k}`, 'aria-current': k === tab ? 'page' : null }, v[0]))
    let list, extra
    if (tab === 'tracks' || tab === 'episodes') {
      const key = tab === 'tracks' ? 'track' : 'episode', all = []
      list = pager(h('div'), `/me/${tab}?limit=50`, r => r, (items, n) => {
        const t = items.map(i => norm(i[key]))
        all.push(...t)
        return t.map((x, i) => row(x, n + i + 1, { onplay: () => play({ uris: all.slice(n + i).map(y => y.uri), shuffle: false }), heart: saveButton(x.uri, true) }))
      })
      if (tab === 'tracks') extra = h('button.solid', { onclick: act(shuffleLiked) }, icon('shuffle'), 'Shuffle liked songs')
    } else {
      const [, path, open = i => i] = TABS[tab]
      list = pager(h('.grid'), path, r => r.artists ?? r, items => items.map(i => card(open(i))))
      if (tab === 'playlists') extra = h('button.solid', { onclick: () => editPlaylist() }, 'New playlist')
    }
    return [h('h1', null, 'Library'), h('.bar', null, chips, extra, filter(list)), list]
  },

  async album(id) {
    const songs = `/albums/${id}/tracks?limit=50`
    get(songs) // asked for early, so the list is there as soon as the page is
    const a = await get(`/albums/${id}`)
    const total = a.tracks.items.reduce((s, t) => s + t.duration_ms, 0)
    const list = pager(h('div'), songs, r => r, (items, n) => rows(items.map(t => ({ ...norm(t), images: a.images })), n, { album: false, each: (t, i) => ({ onplay: () => play({ context: a.uri, offset: { position: i } }) }) }))
    return [hero(a, { single: 'Single', compilation: 'Compilation' }[a.album_type] ?? 'Album', [a.artists.flatMap((x, i) => [i ? ', ' : '', h('a', { href: hrefOf(x.uri) }, x.name)]), ` · ${a.release_date} · ${plural(a.total_tracks, 'track')}${a.tracks.next ? '' : ` · ${time(total)}`}`].flat()),
      playButtons(a.uri, [saveButton(a.uri, saved([a.uri]).then(r => r[0]), ['Save', 'Saved']), moreButton(a.uri)]), list,
      h('p.dim', null, [a.label, ...(a.copyrights ?? []).map(c => c.text)].filter(Boolean).join(' · '))]
  },

  async artist(id) {
    const albums = kind => get(`/artists/${id}/albums?include_groups=${kind}&limit=10`).then(r => r.items, () => [])
    const records = ['album', 'single', 'appears_on'].map(albums)
    const a = await get(`/artists/${id}`)
    // The top-tracks endpoint is gone; search by artist is the closest thing left.
    const [found, full, singles, on] = await Promise.all([get(`/search?q=${enc(`artist:"${a.name}"`)}&type=track&limit=10`).then(r => r.tracks.items, () => []), ...records])
    const songs = found.filter(t => t?.artists.some(x => x.id === id)).map(norm)
    return [hero(a, 'Artist', a.genres?.join(', ')), playButtons(a.uri, [saveButton(a.uri, saved([a.uri]).then(r => r[0]), ['Follow', 'Following']), moreButton(a.uri)]),
      songs.length > 0 && h('section', null, h('h2', null, 'Songs'), await rows(songs, 0, { each: (_, i) => ({ onplay: () => play({ uris: songs.slice(i).map(t => t.uri) }) }) })),
      section('Albums', full, `#/discography/${id}/album`), section('Singles and EPs', singles, `#/discography/${id}/single`), section('Appears on', on, `#/discography/${id}/appears_on`)]
  },
  async discography(id, kind) {
    const a = await get(`/artists/${id}`)
    return [h('h1', null, h('a', { href: `#/artist/${id}` }, a.name)), h('h2', null, { album: 'Albums', single: 'Singles and EPs', appears_on: 'Appears on' }[kind]), pager(h('.grid'), `/artists/${id}/albums?include_groups=${kind}&limit=10`, r => r, i => i.map(card))]
  },

  async playlist(id) {
    const songs = `/playlists/${id}/items?limit=100&additional_types=track,episode`
    get(songs)
    const p = await get(`/playlists/${id}?fields=id,uri,name,description,images,owner,public,collaborative,snapshot_id,items.total`)
    const mine = canEdit(p)
    const count = p.items?.total ?? p.tracks?.total
    const about = h('span')
    about.textContent = new DOMParser().parseFromString(p.description ?? '', 'text/html').body.textContent // descriptions arrive HTML-escaped
    const buttons = [p.owner.id === me.id ? h('button.quiet', { onclick: () => editPlaylist(p) }, 'Edit') : saveButton(p.uri, saved([p.uri]).then(r => r[0]), ['Save', 'Saved']), moreButton(p.uri)]
    const box = h('div')
    let from
    const list = pager(box, songs, r => r, async (items, n) => {
      const all = items.map((i, k) => ({ t: i.item ?? i.track, at: n + k })).filter(x => x.t?.uri).map(x => ({ ...norm(x.t), at: x.at }))
      const nodes = await rows(all, n, { each: t => ({
        onplay: () => play({ context: p.uri, offset: { position: t.at } }),
        extra: mine ? [['Remove from this playlist', async () => { await write('DELETE', `/playlists/${id}/items`, { items: [{ uri: t.uri }] }); toast('Removed'); route() }]] : [],
      }) })
      if (mine) nodes.forEach((el, k) => {
        const at = all[k].at
        el.addEventListener('dragstart', () => { from = at })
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
    return [hero(p, p.collaborative ? 'Collaborative playlist' : p.public ? 'Playlist' : 'Private playlist', [`By ${p.owner.display_name ?? p.owner.id}${count == null ? '' : ` · ${plural(count, 'track')}`}`, p.description && h('br'), about]),
      playButtons(p.uri, [...buttons, filter(list)]), list]
  },

  async show(id) {
    const s = await get(`/shows/${id}`)
    return [hero(s, 'Podcast', [s.publisher, h('br'), s.description]), h('.bar', null, saveButton(s.uri, saved([s.uri]).then(r => r[0]), ['Follow', 'Following']), moreButton(s.uri)), episodes(`/shows/${id}/episodes?limit=50`, s)]
  },
  async episode(id) {
    const e = await get(`/episodes/${id}`)
    return [hero(e, 'Episode', [h('a', { href: hrefOf(e.show.uri) }, e.show.name), ` · ${e.release_date} · ${time(e.duration_ms)}`]),
      h('.bar', null, h('button.solid', { onclick: act(() => play({ uris: [e.uri] })) }, icon('play', true), 'Play'), saveButton(e.uri, saved([e.uri]).then(r => r[0]), ['Save', 'Saved']), moreButton(e.uri)), h('p', null, e.description)]
  },
  async track(id) {
    location.replace(hrefOf((await get(`/tracks/${id}`)).album.uri))
    return [wait()]
  },
  async audiobook(id) {
    const b = await get(`/audiobooks/${id}`)
    return [hero(b, 'Audiobook', [b.authors.map(a => a.name).join(', '), ` · Read by ${b.narrators.map(n => n.name).join(', ')}`]), h('.bar', null, saveButton(b.uri, saved([b.uri]).then(r => r[0]), ['Save', 'Saved']), moreButton(b.uri)), episodes(`/audiobooks/${id}/chapters?limit=50`, b)]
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
        ...S.queue.length ? S.queue.map((t, i) => row(t, i + 1, { onplay: () => play({ uris: S.queue.slice(i).map(x => x.uri) }) })) : [empty('The queue is empty. Right-click a track to add it.')])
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
      return [...head, ...r.items.map(i => { const t = norm(i.track); return row(t, '', { onplay: () => play({ uris: [t.uri] }), heart: h('span.dim', null, new Date(i.played_at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })) }) })]
    }
    const [artists, tracks] = await Promise.all(['artists?limit=20', 'tracks?limit=50'].map(k => get(`/me/top/${k}&time_range=${range}`, 60)))
    const t = tracks.items.map(norm), uris = t.map(x => x.uri)
    return [...head, section('Top artists', artists.items),
      h('h2', null, 'Top tracks'), h('.bar', null, h('button.solid', { disabled: !t.length, onclick: act(() => play({ uris })) }, icon('play', true), 'Play all'), h('button.quiet', { disabled: !t.length, onclick: act(() => editPlaylist({ name: `Top tracks, ${RANGES[range].toLowerCase()}`, public: false }, id => write('POST', `/playlists/${id}/items`, { uris }))) }, 'Save as playlist')),
      ...await rows(t, 0, { each: (_, i) => ({ onplay: () => play({ uris: uris.slice(i) }) }) })]
  },
}
function moreButton(uri) { return h('button.quiet', { ariaLabel: 'More', onclick: e => menu(...under(e.currentTarget), share(uri)) }, icon('more')) }
function episodes(path, parent) {
  const all = []
  return pager(h('div'), path, r => r, (items, n) => {
    const t = items.map(i => ({ ...norm(i), images: i.images?.length ? i.images : parent.images }))
    all.push(...t)
    return t.map((x, i) => row(x, n + i + 1, { onplay: () => play({ uris: all.slice(n + i).map(y => y.uri) }) }))
  })
}
/** Two random pages of the collection: a fair mix without downloading all of it. */
async function shuffleLiked() {
  const { total } = await get('/me/tracks?limit=50')
  if (!total) throw new Error('No liked songs yet.')
  const pages = Math.ceil(total / 50)
  const chosen = new Set([Math.floor(Math.random() * pages), Math.floor(Math.random() * pages)])
  const got = await Promise.all([...chosen].map(p => get(`/me/tracks?limit=50&offset=${p * 50}`)))
  const uris = got.flatMap(r => r.items.map(i => i.track.uri))
  for (let i = uris.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [uris[i], uris[j]] = [uris[j], uris[i]] }
  await play({ uris, shuffle: false })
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
    h('button.solid', { onclick: act(async () => { await setSaved(p.uri, false); $('#dlg').close(); location.hash = '#/library/playlists'; toast('Playlist deleted') }) }, 'Delete playlist'), h('button.quiet', { onclick: () => $('#dlg').close() }, 'Keep it'))) }, 'Delete…')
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
PAGES.settings = async () => {
  const s = await invoke('status')
  let { normalization, exclusive } = s
  const options = act(() => invoke('player_options', { normalization, exclusive }))
  const state = h('small'), fix = h('button.quiet', { onclick: act(setup) })
  const update = () => {
    if (state.dataset.shown && !state.isConnected) return removeEventListener('playing', update)
    const ready = engine.paired
    state.textContent = ready ? `Ready as “${engine.name}”` : engine.message || (s.key ? 'Setup isn’t finished' : 'Not set up. Music plays on your other devices.')
    fix.textContent = s.key ? 'Fix' : 'Set up'
    fix.hidden = ready
  }
  update()
  addEventListener('playing', update)
  queueMicrotask(() => { state.dataset.shown = 1 })
  const find = h('input', { type: 'search', placeholder: 'Search settings', ariaLabel: 'Search settings', oninput: () => {
    const q = find.value.toLowerCase()
    page.querySelectorAll('.opt').forEach(o => { o.hidden = !(o.textContent + o.closest('section').firstChild.textContent).toLowerCase().includes(q) })
  } })
  const button = (text, fn) => h('button.quiet', { onclick: act(fn) }, text)
  const keys = { 'Play or pause': 'Space', 'Next or previous': 'Ctrl + → ←', 'Skip 10 seconds': 'Shift + → ←', Volume: 'Ctrl + ↑ ↓', Mute: 'M', 'Save the song': 'L', 'Add the song to a playlist': 'P', Equalizer: 'E', 'Full-screen player': 'F', Lyrics: 'Y', 'Shrink the library': 'Ctrl + B', 'Standard look': 'Ctrl + Shift + R', Search: 'Ctrl + K' }
  eq = s.eq
  const names = Object.keys(curves()), nameNow = curveName()
  const preset = choose({ ...!nameNow && { '': 'My own mix' }, ...Object.fromEntries(names.map(n => [n, n])) }, nameNow ?? '', act(async n => { if (n) { await setEq({ on: true, gains: [...curves()[n]] }); power.checked = true } }), 'Preset')
  const power = flip(eq.on, act(on => setEq({ ...eq, on })))
  power.ariaLabel = 'Equalizer'
  const sections = [
    group('sound', 'Sound',
      h('.opt', null, h('span', null, 'Sound on this computer', state), h('span.bar', null, s.key && button('Restart player', async () => { await startEngine(); toast('Player restarted') }), fix)),
      s.eq_ready && opt('Equalizer', s.exclusive ? 'No effect while exclusive audio output is on' : 'Pick a preset, or make your own', h('span.bar', null, preset, button('Adjust', equalizer), power)),
      opt('Volume levelling', 'Plays every track at a similar loudness', choose({ auto: 'Keep current', off: 'Off', quiet: 'Quiet', normal: 'Normal', loud: 'Loud' }, normalization, v => { normalization = v; options() })),
      opt('Exclusive audio output', 'Other apps go silent while music plays. The equalizer has no effect', flip(exclusive, v => { exclusive = v; options() }))),
    group('look', 'Look', h('.opt.wide', null, h('span', null, 'Theme', h('small', null, 'Click one to use it')), gallery()),
      opt('Simple effects', 'No blur or animation. Uses the least power', flip(prefs.lite, on => look({ lite: on }))), opt('Compact lists', 'More songs on the screen', flip(prefs.compact, on => look({ compact: on }))),
      opt('Make your own theme', 'Colors, backgrounds, fonts, motion and sounds', button('Open', () => { location.hash = '#/theme/colors' })), opt('Background', 'Your own picture, GIF or video behind the app', button('Change', () => { location.hash = '#/theme/back' }))),
    group('layout', 'Layout', opt('Shrink the library to icons', null, flip(document.body.classList.contains('rail'), fold)), opt('Show the now playing panel', null, flip(!document.body.classList.contains('solo'), on => panel(!on))), opt('Hide parts', 'Choose what the sidebar, player and Home show', button('Choose', () => { location.hash = '#/theme/layout' }))),
    group('app', 'App',
      s.os !== 'linux' && opt('Keep playing when the window closes', 'Kaiku stays in the tray', flip(s.tray, act(on => invoke('set_tray', { on })))),
      opt('Updates', `You have version ${s.version}. Checked at start and every 6 hours`, button('Check now', () => lookForUpdate(true))),
      opt(me.display_name ?? 'Signed in', 'Your Spotify account', button('Sign out', async () => { await invoke('logout'); forget(true); setSignedIn(false); await setup() }))),
    group('keys', 'Keyboard shortcuts', h('.keys', null, Object.entries(keys).map(([what, key]) => opt(what, null, h('kbd', null, key)))))]
  return [h('.settings.cards', null, h('header', null, h('.bar', null, h('h1', null, 'Settings'), find),
    h('.bar', { role: 'group', ariaLabel: 'Go to' }, sections.map(x => h('button.chip', { onclick: () => { find.value = ''; find.oninput(); x.scrollIntoView({ behavior: prefs.lite || matchMedia('(prefers-reduced-motion:reduce)').matches ? 'instant' : 'smooth' }) } }, x.firstChild.textContent)))), sections,
    h('p.dim', null, 'Music, artwork and metadata provided by Spotify. Kaiku is not made or endorsed by Spotify.'))]
}

// ---- equalizer
const HZ = ['32', '64', '125', '250', '500', '1k', '2k', '4k', '8k', '16k']
const CURVES = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 'More bass': [6, 5, 4, 2, 0, 0, 0, 0, 0, 0], 'More treble': [0, 0, 0, 0, 0, 0, 2, 4, 5, 6], 'Clear voice': [-4, -3, -1, 1, 3, 4, 4, 2, 0, -1],
  Lively: [5, 4, 2, 0, -1, -1, 0, 2, 4, 5], Warm: [3, 3, 3, 2, 1, 0, -1, -2, -3, -3], Rock: [4, 3, 2, 0, -1, 0, 2, 3, 3, 3], Pop: [-1, 1, 2, 2, 0, 1, 2, 2, 2, 1], Electronic: [6, 5, 2, 0, -2, 0, 1, 2, 4, 5],
  'Hip hop': [6, 5, 3, 2, -1, -1, 1, 0, 2, 3], Acoustic: [2, 2, 2, 1, 1, 1, 2, 3, 2, 1], 'Small speakers': [-6, -2, 3, 4, 2, 0, 1, 2, 2, 1], 'Late night': [-5, -4, -2, 0, 1, 2, 1, 0, -2, -3],
}
let eq = { on: false, gains: CURVES.Flat }
const ownCurves = () => JSON.parse(localStorage.curves ?? '{}'), curves = () => ({ ...CURVES, ...ownCurves() })
const curveName = () => Object.entries(curves()).find(([, c]) => c.join() === eq.gains.join())?.[0]
const showEq = () => $('#equalizer').classList.toggle('on', eq.on)
/** `save` is off while a slider still moves. */
const setEq = (next, save = true) => { eq = next; showEq(); return invoke('set_eq', { eq, save }) }
async function equalizer() {
  const s = await invoke('status')
  if (!s.eq_ready) return dialog('Equalizer', h('p', null, 'The equalizer only works on Windows.'))
  eq = s.eq
  const save = act(() => setEq(eq)), live = throttle(40, act(() => setEq(eq, false)))
  const on = flip(eq.on, v => { eq = { ...eq, on: v }; box.classList.toggle('idle', !v); save() })
  on.ariaLabel = 'Equalizer on'
  // A line through the slider knobs. Each piece levels out at its band, so it never swings past one.
  const NS = 'http://www.w3.org/2000/svg', curve = document.createElementNS(NS, 'svg'), line = document.createElementNS(NS, 'path')
  curve.setAttribute('viewBox', '0 0 100 24'); curve.setAttribute('preserveAspectRatio', 'none'); curve.append(line)
  const sign = g => (g > 0 ? '+' : '') + g
  const bands = HZ.map((hz, i) => {
    const out = h('output'), r = h('input', { type: 'range', min: -12, max: 12, step: 1, ariaLabel: `${hz} Hz`, title: 'Double-click for 0', onchange: save, oninput: () => { eq = { on: true, gains: eq.gains.with(i, +r.value) }; show(); live() }, ondblclick: () => { r.value = 0; r.oninput(); save() } })
    return { el: h('label', null, out, r, hz), set: g => { r.value = g; out.textContent = sign(g) } }
  })
  const box = h('div', { id: 'bands' }, curve, bands.map(b => b.el)), chips = h('.bar'), extra = h('.bar')
  const show = () => {
    const name = curveName()
    on.checked = eq.on; box.classList.toggle('idle', !eq.on)
    bands.forEach((b, i) => b.set(eq.gains[i]))
    line.setAttribute('d', eq.gains.reduce((d, g, i, all) => d + (i ? `C${10 * i} ${12 - all[i - 1]} ${10 * i} ${12 - g} ${10 * i + 5} ${12 - g}` : `M5 ${12 - g}`), ''))
    for (const c of chips.children) c.ariaPressed = c.textContent === name
    extra.replaceChildren(h('button.solid', { onclick: () => $('#dlg').close() }, 'Done'),
      ...name ? Object.hasOwn(ownCurves(), name) ? [h('button.quiet', { onclick: () => { const { [name]: _, ...rest } = ownCurves(); localStorage.curves = JSON.stringify(rest); list() } }, `Delete “${name}”`)] : []
        : [h('form.bar', { onsubmit: e => { e.preventDefault(); const n = field.value.trim(); if (Object.hasOwn(CURVES, n)) return toast('That name is taken.'); localStorage.curves = JSON.stringify({ ...ownCurves(), [n]: eq.gains }); list() } }, field, h('button.quiet', null, 'Save preset'))])
  }
  const field = h('input', { placeholder: 'Name your preset', ariaLabel: 'Preset name', required: true, maxLength: 24 })
  const list = () => { chips.replaceChildren(...Object.entries(curves()).map(([name, c]) => h('button.chip', { onclick: () => { eq = { on: true, gains: [...c] }; show(); save() } }, name))); show() }
  list()
  // Settings shows the same switch and preset.
  $('#dlg').onclose = () => { $('#dlg').onclose = null; if (location.hash.startsWith('#/settings')) route() }
  dialog('Equalizer', h('label.check', null, on, 'On'), chips, box,
    s.exclusive ? h('.opt', null, h('span', null, 'Exclusive audio output is on, so the equalizer has no effect.'), h('button.quiet', { onclick: act(async () => { await invoke('player_options', { normalization: s.normalization, exclusive: false }); equalizer() }) }, 'Turn it off'))
      : h('p.dim', null, 'Only for music played by Kaiku on this computer. Boosting turns the other bands down a little, so nothing distorts.'), extra)
}

// ---- library sidebar
const KINDS = { playlists: ['Playlists', '/me/playlists?limit=50'], albums: ['Albums', '/me/albums?limit=50', i => i.album], artists: ['Artists', '/me/following?type=artist&limit=50'], shows: ['Podcasts', '/me/shows?limit=50', i => i.show] }
let kind = 'playlists'
/** The cover plays, the rest of the row opens. Shrunk to icons, the cover opens too. */
function quick(el, name, fn) {
  const p = el.querySelector('.pic')
  p.append(icon('play', true)); p.lastChild.classList.add('quick'); p.title = `Play ${name}`
  p.onclick = e => { if (!document.body.classList.contains('rail')) { e.preventDefault(); act(fn)() } }
  return el
}
async function shelf() {
  const mine = kind, [, path, open = i => i] = KINDS[mine]
  $('#kinds').replaceChildren(...Object.entries(KINDS).map(([k, v]) => h('button.chip', { ariaPressed: k === mine, onclick: () => { kind = k; shelf() } }, v[0])))
  try {
    const r = await get(path), list = r.artists ?? r
    if (mine !== kind) return
    $('#shelf').replaceChildren(
      ...mine === 'playlists' ? [quick(h('a.item.liked', { href: '#/library/tracks' }, pic(null, 44, 'heart'), h('div', null, h('b', null, 'Liked songs'), h('p', null, 'Your saved tracks'))), 'Liked songs, shuffled', shuffleLiked)] : [],
      ...list.items.filter(Boolean).map(open).map(x => {
        const el = h(x.type === 'artist' ? 'a.item.round' : 'a.item', { href: hrefOf(x.uri), title: x.name, ondblclick: act(() => play({ context: x.uri })) }, pic(x.images, 44), h('div', null, h('b', null, x.name), h('p', null, subtitle(x))))
        el.dataset.uri = x.uri
        quick(el, x.name, () => play({ context: x.uri }))
        if (x.type === 'playlist' && canEdit(x)) {
          el.ondragover = e => { if (/^spotify:(track|episode):/.test(dragged)) { e.preventDefault(); el.classList.add('drop') } }
          el.ondragleave = () => el.classList.remove('drop')
          el.ondrop = act(async e => { e.preventDefault(); el.classList.remove('drop'); await write('POST', `/playlists/${x.id}/items`, { uris: [dragged] }); toast(`Added to ${x.name}`) })
        }
        return el
      }),
      list.next ? h('a.item', { href: `#/library/${mine}` }, icon('more'), 'Show all') : '')
    mark()
  } catch (e) { $('#shelf').replaceChildren(empty(e.message ?? String(e), h('button.quiet', { onclick: shelf }, 'Try again'))) }
}
const mark = () => document.querySelectorAll('#shelf .item').forEach(a => { a.ariaCurrent = a.hash === location.hash ? 'page' : null; a.classList.toggle('playing', !!S.context && a.dataset.uri === S.context) })
addEventListener('playing', mark)
addEventListener('library', shelf)

// ---- navigation
const win = window.__TAURI__.window.getCurrentWindow()
let visit = 0, here
const spots = new Map() // how far each visited page was scrolled, for Back and Forward
// Left running, a list's observer keeps the whole list in memory.
const swap = (...kids) => { for (const e of page.children) e.stop?.(); page.replaceChildren(...kids) }
async function route() {
  const mine = ++visit
  if (here && page.ariaBusy !== 'true') spots.set(here, page.scrollTop)
  const [name = 'home', ...args] = location.hash.slice(2).split('/').filter(Boolean).map(decodeURIComponent)
  document.querySelectorAll('nav a, #places a').forEach(a => { const [, to, sub] = a.hash.split('/'); a.ariaCurrent = to === name && (to !== 'library' || sub === args[0]) ? 'page' : null })
  if (document.activeElement !== $('#q')) $('#q').value = name === 'search' ? args[1] ?? '' : ''
  mark()
  document.body.classList.toggle('words', name === 'lyrics')
  $('#words').classList.toggle('on', name === 'lyrics')
  // Fast pages swap straight in. Slow ones show placeholders.
  page.ariaBusy = 'true'
  const slow = setTimeout(() => swap(wait()), 180)
  let kids
  try { kids = await (PAGES[name] ?? PAGES.home)(...args) } catch (e) { kids = [empty(e?.message ?? String(e), h('button.quiet', { onclick: route }, 'Try again'))] }
  clearTimeout(slow)
  if (mine !== visit) return
  page.ariaBusy = null
  swap(...kids.flat().filter(Boolean))
  if (!history.state) history.replaceState(crypto.randomUUID(), '')
  here = history.state
  const spot = page.scrollTop = spots.get(here) ?? 0
  turnPage(page)
  if (name === 'settings' && args[0]) document.getElementById('set-' + args[0])?.scrollIntoView()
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
let freshen
addEventListener('fresh', () => { clearTimeout(freshen); freshen = setTimeout(() => { if (/^(#\/home)?$/.test(location.hash) && page.scrollTop < 40) route() }, 300) })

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
$('#q').onkeydown = e => { if (e.key === 'Enter') $('#q').oninput() }
// Every icon button says what it does.
addEventListener('pointerover', e => { const b = e.target.closest?.('button[aria-label]'); if (b) b.title = b.ariaLabel })
for (const [id, name, fn] of [['#back', 'back', () => history.back()], ['#fwd', 'fwd', () => history.forward()], ['#settings', 'gear', () => { location.hash = '#/settings' }], ['#equalizer', 'eq', act(equalizer)], ['#customize', 'brush', () => { location.hash = '#/theme' }], ['#fold', 'rail', () => fold(!document.body.classList.contains('rail'))], ['#hide', 'close', () => panel(true)], ['#zen', 'full', act(() => zen())], ['#add', 'add', () => editPlaylist()], ['#keep', 'add', act(() => addTo([S.item.uri]))], ['#min', 'min', () => win.minimize()], ['#max', 'max', () => win.toggleMaximize()], ['#close', 'close', () => win.close()]]) { $(id).append(icon(name)); $(id).onclick = fn }

addEventListener('keydown', e => {
  const ctrl = e.ctrlKey || e.metaKey
  if (ctrl && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#q').focus(); $('#q').select(); return }
  if ($('#dlg').open || e.target.closest('input, textarea, select, [popover]')) return
  if (e.key === ' ' && e.target.closest('button, a, summary')) return
  const key = (ctrl ? 'C' : '') + (e.shiftKey ? 'S' : '') + (e.key.length === 1 ? e.key.toLowerCase() : e.key)
  const fn = { ' ': toggle, CArrowRight: () => skip('next'), CArrowLeft: () => skip('prev'), SArrowRight: () => seek(position() + 1e4), SArrowLeft: () => seek(position() - 1e4), CArrowUp: () => volume(S.volume + 5), CArrowDown: () => volume(S.volume - 5), f: () => zen(), y: () => $('#words').click(), Cb: () => fold(!document.body.classList.contains('rail')), Escape: () => zen(false), m: mute, l: like, e: equalizer, p: () => S.item && addTo([S.item.uri]) }[key]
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
$('#now').oncontextmenu = e => { if (S.item) menu(e.clientX, e.clientY, trackMenu(S.item)) }
// Behave like an app, not a web page: no browser menu, no reload keys.
addEventListener('contextmenu', e => { if (!e.target.closest('input, textarea')) e.preventDefault() })
addEventListener('keydown', e => { if (e.key === 'F5' || (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r') e.preventDefault() })
async function zen(on = !document.body.classList.contains('zen')) {
  if (on === document.body.classList.contains('zen')) return
  document.body.classList.toggle('zen', on)
  await win.setFullscreen(on)
}
const fold = on => { document.body.classList.toggle('rail', on); $('#fold').ariaLabel = on ? 'Expand library' : 'Shrink library'; localStorage.rail = on ? 1 : '' }
fold(!!localStorage.rail)
const panel = off => { document.body.classList.toggle('solo', off); $('#view').classList.toggle('on', !off); localStorage.solo = off ? 1 : '' }
panel(!!localStorage.solo)
$('#view').onclick = () => panel(!document.body.classList.contains('solo'))

// ---- updates
async function lookForUpdate(loud) {
  const v = await invoke('update_check')
  if (v) { $('#update').textContent = `Update to ${v}`; $('#update').hidden = false }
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

$('#places').append(...[['home', '#/home', 'Home'], ['orb', '#/dj', 'DJ'], ['stats', '#/stats/short_term', 'Your stats'], ['heart', '#/library/tracks', 'Liked songs'], ['brush', '#/theme', 'Theme maker']].map(([i, href, t]) => h('a.to-' + i, { href, title: t }, icon(i), h('span', null, t))))
look({})
invoke('ready_to_show')
loadTheme().catch(() => {}) // a theme without its files still works
const st = await invoke('status')
rememberVolume(st.volume)
eq = st.eq; showEq()
if (st.key) act(startEngine)()
if (st.logged_in) try { await begin() } catch (e) { if (e.status !== 401) page.replaceChildren(empty(e.message ?? String(e), h('button.quiet', { onclick: act(begin) }, 'Try again'))) }
if (!st.logged_in || localStorage.setup !== 'done') act(setup)()

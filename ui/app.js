import { $, h, icon, toast, act, api, get, write, forget, invoke, norm, pic, time, idOf, hrefOf, plural, menu, under, dialog, BASE } from './core.js'
import './glass.js'
import { S, engine, play, queueAdd, toggle, skip, seek, volume, like, mute, position, startEngine, setSignedIn, loadQueue } from './player.js'

let me = {}
const page = $('#page')
const enc = encodeURIComponent
const link = uri => `https://open.spotify.com/${uri.split(':').slice(1).join('/')}`
const canEdit = p => p.owner?.id === me.id || p.collaborative
const wait = () => h('p.dim', null, 'Loading…')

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
  b.onclick = act(async () => { await setSaved(uri, !on); on = !on; draw(); toast(on ? 'Saved to your library' : 'Removed from your library') })
  draw()
  return b
}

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
    case 'playlist': return `By ${x.owner?.display_name ?? 'unknown'}`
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
const section = (title, items, href) => items.length > 0 && h('section', null, h('h2', null, title, href && h('a', { href }, 'See all')), grid(items, true))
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
        group.style.containIntrinsicHeight = `auto ${nodes.length * 54}px`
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
    watch.unobserve(end); watch.observe(end)
  })()
  const watch = new IntersectionObserver(e => { if (e.at(-1).isIntersecting) more().catch(() => {}) }, { root: page, rootMargin: '600px' })
  watch.observe(end)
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
      get('/me/player/recently-played?limit=50', 2), get('/me/playlists?limit=20'), get('/me/top/artists?limit=10&time_range=short_term', 60),
      get('/me/top/tracks?limit=10&time_range=short_term', 60), get('/search?q=tag:new&type=album&limit=10', 60)])
    const val = (r, f) => r.status === 'fulfilled' ? f(r.value) ?? [] : []
    const albums = new Map(val(recent, r => r.items).map(i => [i.track.album?.uri, i.track.album]))
    albums.delete(undefined)
    if ([recent, lists, artists, tracks, fresh].every(r => r.status === 'rejected')) throw recent.reason
    return [h('h1', null, `${hour < 5 ? 'Still up' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}${me.display_name ? `, ${me.display_name}` : ''}`),
      section('Jump back in', [...albums.values()].slice(0, 10), '#/stats/recent'),
      section('Your playlists', val(lists, r => r.items), '#/library/playlists'),
      section('On repeat this month', val(tracks, r => r.items), '#/stats/short_term'),
      section('Your artists', val(artists, r => r.items)),
      section('New albums', val(fresh, r => r.albums?.items))]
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
    return [h('h1', null, 'Library'), h('.bar', null, chips), h('.bar', null, extra, filter(list)), list]
  },

  async album(id) {
    const a = await get(`/albums/${id}`)
    const total = a.tracks.items.reduce((s, t) => s + t.duration_ms, 0)
    const list = pager(h('div'), `/albums/${id}/tracks?limit=50`, r => r, (items, n) => rows(items.map(t => ({ ...norm(t), images: a.images })), n, { album: false, each: (t, i) => ({ onplay: () => play({ context: a.uri, offset: { position: i } }) }) }))
    return [hero(a, { single: 'Single', compilation: 'Compilation' }[a.album_type] ?? 'Album', [a.artists.flatMap((x, i) => [i ? ', ' : '', h('a', { href: hrefOf(x.uri) }, x.name)]), ` · ${a.release_date} · ${plural(a.total_tracks, 'track')}${a.tracks.next ? '' : ` · ${time(total)}`}`].flat()),
      playButtons(a.uri, [saveButton(a.uri, saved([a.uri]).then(r => r[0]), ['Save', 'Saved']), moreButton(a.uri)]), list,
      h('p.dim', null, [a.label, ...(a.copyrights ?? []).map(c => c.text)].filter(Boolean).join(' · '))]
  },

  async artist(id) {
    const a = await get(`/artists/${id}`)
    const albums = kind => get(`/artists/${id}/albums?include_groups=${kind}&limit=10`).then(r => r.items, () => [])
    // The top-tracks endpoint is gone; search by artist is the closest thing left.
    const [found, full, singles, on] = await Promise.all([get(`/search?q=${enc(`artist:"${a.name}"`)}&type=track&limit=10`).then(r => r.tracks.items, () => []), albums('album'), albums('single'), albums('appears_on')])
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
    const p = await get(`/playlists/${id}?fields=id,uri,name,description,images,owner,public,collaborative,snapshot_id,items.total`)
    const mine = canEdit(p)
    const count = p.items?.total ?? p.tracks?.total
    const about = h('span')
    about.textContent = new DOMParser().parseFromString(p.description ?? '', 'text/html').body.textContent // descriptions arrive HTML-escaped
    const buttons = [p.owner.id === me.id ? h('button.quiet', { onclick: () => editPlaylist(p) }, 'Edit') : saveButton(p.uri, saved([p.uri]).then(r => r[0]), ['Save', 'Saved']), moreButton(p.uri)]
    const box = h('div')
    let from
    const list = pager(box, `/playlists/${id}/items?limit=100&additional_types=track,episode`, r => r, async (items, n) => {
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
    const draw = () => box.replaceChildren(...S.queue.length ? S.queue.map((t, i) => row(t, i + 1, { onplay: () => play({ uris: S.queue.slice(i).map(x => x.uri) }) })) : [empty('The queue is empty. Right-click a track to add it.')])
    draw()
    const on = () => box.isConnected || !box.dataset.shown ? draw() : removeEventListener('playing', on)
    addEventListener('playing', on)
    queueMicrotask(() => { box.dataset.shown = 1 })
    return [h('h1', null, 'Queue'), S.item && h('section', null, h('h2', null, 'Now playing'), row(S.item, '', { onplay: toggle })), h('h2', null, 'Up next'), box]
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

// ---- sign-in and settings
const ext = (url, text) => h('a', { onclick: act(() => invoke('open_spotify', { url })) }, text)
function signIn(clientId = '') {
  const id = h('input', { value: clientId, placeholder: 'Client ID', ariaLabel: 'Client ID', required: true, spellcheck: false }), say = h('p.say', { role: 'status' }), go = h('button.solid', null, 'Sign in with Spotify')
  const d = dialog('Connect Kaiku to Spotify', h('p.dim', null, 'Spotify requires each person to use their own free app ID. This takes about two minutes, once.'), h('ol', null,
    h('li', null, 'Open the ', ext('https://developer.spotify.com/dashboard', 'Spotify developer dashboard'), ' and choose Create app. Any name works.'),
    h('li', null, 'Set the redirect URI to ', h('code', null, 'http://127.0.0.1:8000/callback'), ' and tick Web API.'),
    h('li', null, 'Copy the Client ID here.')),
  h('form', { onsubmit: async e => {
    e.preventDefault(); go.disabled = true; say.textContent = 'Finish signing in in your browser…'
    try { await invoke('login', { clientId: id.value }); d.oncancel = null; d.close(); await begin() } catch (x) { say.textContent = x.message ?? String(x) }
    go.disabled = false
  } }, h('label', null, id), say, go))
  d.oncancel = e => e.preventDefault()
}
addEventListener('signedout', async () => { setSignedIn(false); if (!$('#dlg').open) signIn((await invoke('status')).client_id) })

async function settings() {
  const s = await invoke('status')
  const key = h('input', { type: 'password', placeholder: 'API key', ariaLabel: 'Soloist API key', autocomplete: 'off' })
  const level = h('select', null, Object.entries({ auto: 'Keep current', off: 'Off', quiet: 'Quiet', normal: 'Normal', loud: 'Loud' }).map(([value, t]) => h('option', { value, selected: value === s.normalization }, t)))
  const only = h('input', { type: 'checkbox', checked: s.exclusive })
  const options = act(async () => { await invoke('player_options', { normalization: level.value, exclusive: only.checked }) })
  level.onchange = only.onchange = options
  const state = () => !s.soloist ? 'Not set up' : engine.state !== 'running' ? engine.message || 'Stopped' : engine.paired ? 'Ready' : 'Waiting to be paired: do step 4'
  const say = h('p.say', { role: 'status' }, state())
  const update = () => say.isConnected ? say.textContent = state() : removeEventListener('playing', update)
  const keep = h('input', { type: 'checkbox', checked: s.tray, onchange: act(() => invoke('set_tray', { on: keep.checked })) })
  dialog('Settings', h('h3', null, 'Play on this computer'), say,
    h('details', { open: !engine.paired }, h('summary', null, 'Player setup'), h('p.dim', null, 'Sound comes from Soloist, Spotify’s own background player. Kaiku can’t include it, so you download it once. Each build works for 90 days.'), h('ol', null,
      h('li', null, 'Download ', ext('https://developer.spotify.com/personal/documentation/soloist/reference/downloads-and-updates', 'Soloist for your system'), ' and extract it.'),
      h('li', null, h('button.quiet', { onclick: act(async () => { if (await invoke('player_pick')) { await startEngine(); await settings() } }) }, 'Choose the soloist file'), s.soloist && h('p.dim', null, s.soloist)),
      h('li', null, 'Create a Soloist API key in the ', ext('https://developer.spotify.com/dashboard', 'dashboard'), ' and paste it.', h('form.bar', { onsubmit: act(async e => { e.preventDefault(); await invoke('player_key', { key: key.value }); key.value = ''; toast('Key saved') }) }, key, h('button.quiet', null, 'Save key'))),
      h('li', null, 'Open Spotify on your phone, on the same Wi-Fi, and pick “Kaiku” in its device list. After that, the phone isn’t needed.'))),
    s.soloist && h('.bar', null, h('button.quiet', { onclick: act(async () => { await startEngine(); toast('Player restarted') }) }, 'Restart player')),
    h('label', null, 'Volume levelling', level), h('label.check', null, only, 'Exclusive audio output (other apps go silent)'),
    s.os !== 'linux' && h('label.check', null, keep, 'Keep playing in the tray when the window closes'),
    h('h3', null, 'Keyboard'), h('p.dim', null, 'Space play/pause · Ctrl+←/→ skip · Shift+←/→ seek 10 s · Ctrl+↑/↓ volume · M mute · L save · F full screen · Ctrl+B shrink library · Ctrl+K search'),
    h('h3', null, 'Account'), h('p.dim', null, me.display_name ?? ''), h('p.dim', null, 'Music, artwork and metadata provided by Spotify. Kaiku is not made or endorsed by Spotify.'),
    h('.bar', null, h('button.solid', { onclick: () => $('#dlg').close() }, 'Done'), h('button.quiet', { onclick: act(() => lookForUpdate(true)) }, 'Check for updates'), h('button.quiet', { onclick: act(async () => { await invoke('logout'); forget(); setSignedIn(false); $('#dlg').close(); signIn(s.client_id) }) }, 'Sign out')))
  addEventListener('playing', update)
}
addEventListener('settings', act(settings))

// ---- customize
const DEFAULTS = { theme: 'dark', accent: '#ff7a59', dark: 65, glow: 35, blur: 18, size: 100, compact: false, lite: false }
const LOOKS = {
  Standard: {}, Black: { dark: 100, glow: 0 }, Midnight: { dark: 82, glow: 22, accent: '#8ea2ff' }, Ember: { dark: 78, glow: 45, accent: '#ff9d4d' },
  Lagoon: { dark: 72, glow: 45, accent: '#4fd6c8' }, Orchid: { dark: 75, glow: 50, accent: '#e58bff' }, Paper: { theme: 'light', accent: '#d9542f', glow: 25 },
}
const prefs = { ...DEFAULTS, ...JSON.parse(localStorage.prefs ?? '{}') }
function look(change) {
  Object.assign(prefs, change)
  localStorage.prefs = JSON.stringify(prefs)
  const root = document.documentElement
  root.dataset.theme = prefs.theme
  root.classList.toggle('compact', prefs.compact)
  root.classList.toggle('lite', prefs.lite)
  const [r, g, b] = [1, 3, 5].map(i => parseInt(prefs.accent.slice(i, i + 2), 16))
  for (const [k, v] of Object.entries({ accent: prefs.accent, dark: prefs.dark + '%', glowing: prefs.glow / 100, blur: prefs.blur + 'px', size: prefs.size / 100, on: r * .3 + g * .59 + b * .11 > 120 ? '#1a0f0b' : '#fff' })) root.style.setProperty('--' + k, v)
}
function slide(label, value, min, max, unit, set) {
  const out = h('output', null, value + unit)
  const r = h('input', { type: 'range', min, max, value, oninput: () => { out.textContent = r.value + unit; paint(); set(+r.value) } })
  const paint = () => r.style.setProperty('--fill', (r.value - min) / (max - min) * 100 + '%')
  paint()
  return h('label.slide', null, label, r, out)
}
function customize() {
  const theme = h('select', { onchange: () => look({ theme: theme.value }) }, Object.entries({ dark: 'Dark', light: 'Light', auto: 'Match system' }).map(([value, t]) => h('option', { value, selected: value === prefs.theme }, t)))
  const color = h('input', { type: 'color', value: prefs.accent, oninput: () => look({ accent: color.value }) })
  const check = (key, text) => { const c = h('input', { type: 'checkbox', checked: prefs[key], onchange: () => look({ [key]: c.checked }) }); return h('label.check', null, c, text) }
  dialog('Customize', h('.bar', null, Object.entries(LOOKS).map(([name, l]) => h('button.chip', { onclick: () => { const { size, compact, lite } = prefs; look({ ...DEFAULTS, size, compact, lite, ...l }); customize() } }, name))),
    h('label', null, 'Theme', theme), h('label.check', null, color, 'Accent color'),
    slide('Darkness', prefs.dark, 0, 100, '%', dark => look({ dark })), slide('Cover glow', prefs.glow, 0, 80, '%', glow => look({ glow })),
    slide('Glass blur', prefs.blur, 0, 40, ' px', blur => look({ blur })), slide('Text size', prefs.size, 85, 130, '%', size => look({ size })),
    check('compact', 'Compact lists'), check('lite', 'Simple effects: no blur or animation, for slow computers'),
    h('.bar', null, h('button.solid', { onclick: () => $('#dlg').close() }, 'Done')))
}

// ---- equalizer
const HZ = ['32', '64', '125', '250', '500', '1k', '2k', '4k', '8k', '16k']
const CURVES = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 'More bass': [6, 5, 4, 2, 0, 0, 0, 0, 0, 0], 'More treble': [0, 0, 0, 0, 0, 0, 2, 4, 5, 6], 'Clear voice': [-4, -3, -1, 1, 3, 4, 4, 2, 0, -1],
  Lively: [5, 4, 2, 0, -1, -1, 0, 2, 4, 5], Warm: [3, 3, 3, 2, 1, 0, -1, -2, -3, -3], 'Small speakers': [-6, -2, 3, 4, 2, 0, 1, 2, 2, 1], 'Late night': [-5, -4, -2, 0, 1, 2, 1, 0, -2, -3],
}
async function equalizer() {
  const s = await invoke('status')
  if (!s.eq_ready) {
    return dialog('Equalizer', s.os === 'windows'
      ? [h('p', null, 'Kaiku’s equalizer works through Equalizer APO, a free program. Install it once, tick your speakers or headphones when it asks, and restart the computer.'),
        h('.bar', null, h('button.solid', { onclick: act(() => invoke('open_spotify', { url: 'https://sourceforge.net/projects/equalizerapo/' })) }, 'Get Equalizer APO'), h('button.quiet', { onclick: act(equalizer) }, 'Check again'))]
      : [h('p', null, 'The equalizer only works on Windows. Spotify’s player sends sound straight to the system, and there’s no equalizer Kaiku can control here.'), h('.bar', null, h('button.solid', { onclick: () => $('#dlg').close() }, 'OK'))])
  }
  let eq = s.eq, timer
  const save = () => { clearTimeout(timer); timer = setTimeout(act(() => invoke('set_eq', { eq })), 150) }
  const on = h('input', { type: 'checkbox', checked: eq.on, onchange: () => { eq = { ...eq, on: on.checked }; save() } })
  const sign = g => (g > 0 ? '+' : '') + g
  const bands = HZ.map((hz, i) => {
    const out = h('output', null, sign(eq.gains[i]))
    const r = h('input', { type: 'range', min: -12, max: 12, step: 1, value: eq.gains[i], ariaLabel: `${hz} Hz`, oninput: () => { eq.gains[i] = +r.value; out.textContent = sign(+r.value); on.checked = eq.on = true; save() } })
    return { el: h('label', null, out, r, hz), set: g => { r.value = g; out.textContent = sign(g) } }
  })
  dialog('Equalizer', h('label.check', null, on, 'On'), h('.bar', null, Object.entries(CURVES).map(([name, c]) => h('button.chip', { onclick: () => { eq = { on: true, gains: [...c] }; on.checked = true; bands.forEach((b, i) => b.set(c[i])); save() } }, name))),
    h('div', { id: 'bands' }, bands.map(b => b.el)), h('p.dim', null, 'Changes all sound on this computer while Kaiku is open, not only music. It has no effect with exclusive audio output, or when another device is playing.'),
    h('.bar', null, h('button.solid', { onclick: () => $('#dlg').close() }, 'Done')))
}

// ---- library sidebar
const KINDS = { playlists: ['Playlists', '/me/playlists?limit=50'], albums: ['Albums', '/me/albums?limit=50', i => i.album], artists: ['Artists', '/me/following?type=artist&limit=50'], shows: ['Podcasts', '/me/shows?limit=50', i => i.show] }
let kind = 'playlists'
async function shelf() {
  const mine = kind, [, path, open = i => i] = KINDS[mine]
  $('#kinds').replaceChildren(...Object.entries(KINDS).map(([k, v]) => h('button.chip', { ariaPressed: k === mine, onclick: () => { kind = k; shelf() } }, v[0])))
  try {
    const r = await get(path), list = r.artists ?? r
    if (mine !== kind) return
    $('#shelf').replaceChildren(
      ...mine === 'playlists' ? [h('a.item.liked', { href: '#/library/tracks' }, pic(null, 44, 'heart'), h('div', null, h('b', null, 'Liked songs'), h('p', null, 'Your saved tracks')))] : [],
      ...list.items.filter(Boolean).map(open).map(x => {
        const el = h(x.type === 'artist' ? 'a.item.round' : 'a.item', { href: hrefOf(x.uri), title: x.name, ondblclick: act(() => play({ context: x.uri })) }, pic(x.images, 44), h('div', null, h('b', null, x.name), h('p', null, subtitle(x))))
        el.dataset.uri = x.uri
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
let visit = 0
async function route() {
  const mine = ++visit
  const [name = 'home', ...args] = location.hash.slice(2).split('/').filter(Boolean).map(decodeURIComponent)
  document.querySelectorAll('nav a').forEach(a => { a.ariaCurrent = a.hash.split('/')[1] === name ? 'page' : null })
  if (name === 'search' && document.activeElement !== $('#q')) $('#q').value = args[1] ?? ''
  mark()
  page.replaceChildren(wait())
  let kids
  try { kids = await (PAGES[name] ?? PAGES.home)(...args) } catch (e) { kids = [empty(e?.message ?? String(e), h('button.quiet', { onclick: route }, 'Try again'))] }
  if (mine !== visit) return
  page.replaceChildren(...kids.flat().filter(Boolean))
  page.scrollTop = 0
}
addEventListener('hashchange', route)

let typing
$('#q').onfocus = () => { if (!$('#q').value) location.hash = '#/search' }
$('#q').oninput = () => {
  clearTimeout(typing)
  typing = setTimeout(() => {
    const q = $('#q').value.trim()
    const m = q.match(/(?:open\.spotify\.com\/(?:intl-\w+\/)?|spotify:)(track|album|artist|playlist|show|episode|audiobook)[/:](\w+)/)
    if (m) { $('#q').value = ''; $('#q').blur(); location.hash = `#/${m[1]}/${m[2]}`; return }
    const now = location.hash.split('/')
    const to = q ? `#/search/${now[1] === 'search' && now[2] || 'all'}/${enc(q)}` : '#/search'
    now[1] === 'search' ? (history.replaceState(null, '', to), route()) : location.hash = to
  }, 450)
}
for (const [id, name, fn] of [['#back', 'back', () => history.back()], ['#fwd', 'fwd', () => history.forward()], ['#settings', 'gear', act(settings)], ['#equalizer', 'eq', act(equalizer)], ['#customize', 'brush', customize], ['#fold', 'rail', () => fold(!document.body.classList.contains('rail'))], ['#hide', 'close', () => panel(true)], ['#zen', 'full', act(() => zen())], ['#add', 'add', () => editPlaylist()], ['#min', 'min', () => win.minimize()], ['#max', 'max', () => win.toggleMaximize()], ['#close', 'close', () => win.close()]]) { $(id).append(icon(name)); $(id).onclick = fn }

addEventListener('keydown', e => {
  const ctrl = e.ctrlKey || e.metaKey
  if (ctrl && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#q').focus(); $('#q').select(); return }
  if ($('#dlg').open || e.target.closest('input, textarea, select, [popover]')) return
  if (e.key === ' ' && e.target.closest('button, a, summary')) return
  const key = (ctrl ? 'C' : '') + (e.shiftKey ? 'S' : '') + (e.key.length === 1 ? e.key.toLowerCase() : e.key)
  const fn = { ' ': toggle, CArrowRight: () => skip('next'), CArrowLeft: () => skip('prev'), SArrowRight: () => seek(position() + 1e4), SArrowLeft: () => seek(position() - 1e4), CArrowUp: () => volume(S.volume + 5), CArrowDown: () => volume(S.volume - 5), f: () => zen(), Cb: () => fold(!document.body.classList.contains('rail')), Escape: () => zen(false), m: mute, l: like }[key]
  if (fn) { e.preventDefault(); act(fn)() }
})

async function begin() {
  forget()
  me = await get('/me', 1440)
  setSignedIn(true)
  shelf()
  route()
}
// Behave like an app, not a web page: no browser menu, no reload keys.
addEventListener('contextmenu', e => { if (!e.target.closest('input, textarea')) e.preventDefault() })
addEventListener('keydown', e => { if (e.key === 'F5' || (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r') e.preventDefault() })
document.documentElement.classList.toggle('mac', navigator.platform.startsWith('Mac'))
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

look({})
const st = await invoke('status')
if (st.soloist) act(startEngine)()
if (st.logged_in) try { await begin() } catch (e) { if (e.status !== 401) page.replaceChildren(empty(e.message ?? String(e), h('button.quiet', { onclick: act(begin) }, 'Try again'))) }
else signIn(st.client_id)

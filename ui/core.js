// skipped: framework and bundler. DOM helper + native dialog, popover, hash routing.
const { invoke } = window.__TAURI__.core
export const listen = window.__TAURI__.event.listen
export { invoke }
export const $ = s => document.querySelector(s)

/** h('a.big', {onclick}, ...children). Text children are never parsed as HTML. */
export function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.')
  const el = document.createElement(name || 'div')
  if (cls.length) el.className = cls.join(' ')
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null) continue
    if (k in el) el[k] = v
    else el.setAttribute(k, v)
  }
  el.append(...kids.flat().filter(k => k != null && k !== false))
  return el
}

const PATHS = {
  none: '',
  keys: 'M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M18 10h.01M8 14h8',
  smart: 'M10 5l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM18 3l.9 2.600 2.600.9-2.600.9L18 10l-.9-2.600-2.600-.9 2.600-.9z', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l4.500 4.500', person: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 20c.500-4 4-5.500 8-5.500s7.500 1.500 8 5.500',
  link: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1', open: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6', check: 'M5 12.500l5 5L19.500 7', bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4', sort: 'M4 7h16M4 12h10M4 17h5', pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7',
  play: 'M8 5v14l11-7z', pause: 'M7 5h3v14H7zM14 5h3v14h-3z', next: 'M5 5l10 7-10 7zM19 5v14', prev: 'M19 5L9 12l10 7zM5 5v14',
  shuffle: 'M3 7h3c5 0 7 10 12 10h3M3 17h3c2 0 3.500-2 5-4.500M14 9c1-1.300 2.300-2 4-2h3M18 4l3 3-3 3M18 14l3 3-3 3',
  repeat: 'M4 11V9a3 3 0 0 1 3-3h13M17 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H4M7 21l-3-3 3-3', one: 'M4 11V9a3 3 0 0 1 3-3h13M17 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H4M7 21l-3-3 3-3M11 10.500l1.500-1v5',
  heart: 'M12 20C5 15 3 12 3 8.500A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 9 1.500C21 12 19 15 12 20z', vol: 'M4 9v6h4l5 4V5L8 9zM17 9a4 4 0 0 1 0 6M19.500 6.500a8 8 0 0 1 0 11', mute: 'M4 9v6h4l5 4V5L8 9zM17 10l4 4M21 10l-4 4',
  more: 'M5 12h.01M12 12h.01M19 12h.01', back: 'M15 5l-7 7 7 7', fwd: 'M9 5l7 7-7 7', gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.500v5M9 14.500v5',
  device: 'M4 5h16v11H4zM9 20h6M12 16v4', moon: 'M20 14A8.500 8.500 0 1 1 10 4a7 7 0 0 0 10 10z', eq: 'M6 4v5M6 13v7M12 4v9M12 17v3M18 4v2M18 10v10M4 11h4M10 15h4M16 8h4', brush: 'M20 4L9.500 14.500M8 13c-3 0-3.500 2-3.500 4 0 1-1 2-2 2 4 2 8.500.500 8.500-3a3 3 0 0 0-3-3z', mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v4M9 21h6', home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', orb: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', stats: 'M5 20v-7M12 20V5M19 20v-11', rail: 'M4 5h16v14H4zM9 5v14', full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5', add: 'M12 5v14M5 12h14', min: 'M6 12h12', max: 'M7 7h10v10H7z', close: 'M7 7l10 10M17 7L7 17', panel: 'M4 5h16v14H4zM14 5v14', mini: 'M3 5h18v14H3zM12 12h6v4h-6z', note: 'M9 18V6l10-2v12M9 18a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0zM19 16a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0z',
}
export function icon(name, fill) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  s.setAttribute('viewBox', '0 0 24 24')
  s.setAttribute('aria-hidden', 'true')
  if (fill) s.classList.add('fill')
  const p = document.createElementNS(s.namespaceURI, 'path')
  p.setAttribute('d', PATHS[name])
  if (name === 'more') p.setAttribute('stroke-width', 3)
  s.append(p)
  return s
}

/** What to tell the person. A TypeError is a mistake in Kaiku and would mean nothing to them. */
export const reason = e => e instanceof TypeError ? (console.error(e), 'Something went wrong. Try again.') : e?.message ?? String(e)
let hide
/** `undo`: takes back what the message is about, while it shows. */
export function toast(text, undo) {
  // Popovers opened last are on top, so messages show above an open dialog too.
  if ($('#toast').matches(':popover-open')) $('#toast').hidePopover()
  $('#toast').replaceChildren(text, ...undo ? [h('button', { onclick: () => { $('#toast').classList.remove('show'); act(undo)() } }, 'Undo')] : [])
  $('#toast').showPopover()
  dispatchEvent(new Event('toast'))
  $('#toast').classList.add('show')
  clearTimeout(hide)
  hide = setTimeout(() => $('#toast').classList.remove('show'), undo ? 9000 : 4000)
}
/** Run a user action; failures become a toast. */
export const act = fn => async (...a) => {
  try { return await fn(...a) } catch (e) { toast(reason(e)) }
}

/** Calls fn at most every `ms`, always ending with the newest arguments. */
export function throttle(ms, fn) {
  let args, timer = 0
  const run = () => { if (args) { fn(...args); args = null; timer = setTimeout(run, ms) } else timer = 0 }
  return (...a) => { args = a; if (!timer) run() }
}

export const BASE = 'https://api.spotify.com/v1'
export async function api(method, path, body, jpeg) {
  try {
    return await invoke('api', { method, path, body: body ?? null, jpeg: jpeg ?? null })
  } catch (e) {
    if (e?.status === 401) dispatchEvent(new Event('signedout'))
    if (/^Can't reach/.test(e?.message)) throw { ...e, message: navigator.onLine ? 'Can’t reach Spotify right now. Try again in a moment.' : 'No internet connection.' }
    throw e
  }
}

// Quota is limited and unpublished, so reads are cached. Any library write clears the cache.
const cache = new Map()
export function get(path, minutes = 10) {
  path = path.replace(BASE, '')
  const hit = cache.get(path)
  if (hit && hit.until > Date.now()) return hit.value
  const value = api('GET', path)
  if (cache.size > 100) cache.delete(cache.keys().next().value)
  cache.set(path, { value, until: Date.now() + minutes * 60e3 })
  value.catch(e => e?.status === 404 || cache.delete(path)) // what isn't there now won't be there in a minute
  return value
}
/** Like get, but answers at once with what it said last time, also when that was "not found" (null). A changed answer arrives as a 'fresh' event. */
export function recall(path, minutes) {
  const key = 'page:' + path, old = localStorage[key]
  const now = get(path, minutes).then(v => {
    const s = JSON.stringify(v)
    if (s !== old) { try { localStorage[key] = s } catch {} if (old) dispatchEvent(new Event('fresh')) }
    return v
  })
  now.catch(e => { if (e?.status === 404) localStorage[key] = 'null' })
  if (!old) return now
  return Promise.resolve(JSON.parse(old))
}
export const forget = account => { cache.clear(); if (account) Object.keys(localStorage).filter(k => k.startsWith('page:')).forEach(k => localStorage.removeItem(k)) }
export async function write(method, path, body, jpeg) {
  const r = await api(method, path, body, jpeg), song = /uris=spotify%3A(track|episode)/.test(path)
  // Saving a song changes nothing on other pages, so they stay cached and the sidebar isn't reloaded.
  if (song) for (const k of cache.keys()) { if (/^\/me\/(library|tracks|episodes)/.test(k)) cache.delete(k) } else forget()
  if (path.startsWith('/me/library?uris=')) for (const uri of decodeURIComponent(path.slice(17)).split(',')) dispatchEvent(new CustomEvent('saved', { detail: { uri, on: method === 'PUT' } }))
  if (!path.includes('/items') && !song) dispatchEvent(new Event('library'))
  return r
}

export const time = ms => {
  const s = Math.floor((ms || 0) / 1000), m = Math.floor(s / 60)
  return (m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, 0)}` : m) + ':' + String(s % 60).padStart(2, 0)
}
export const idOf = uri => uri.split(':').pop()
export const hrefOf = uri => uri ? `#/${uri.split(':')[1]}/${idOf(uri)}` : null
export const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`

/** Smallest image that still fills `px`. Spotify lists them largest first. */
export const pick = (images, px) => images?.findLast(i => (i.width ?? 640) >= px)?.url ?? images?.[0]?.url
export function pic(images, px, name = 'note') {
  const src = typeof images === 'string' ? images : pick(images, px)
  return h('.pic', null, src ? h('img', { src, alt: '', loading: 'lazy' }) : icon(name))
}

/** One shape for playable items, from the Web API or from Soloist. */
export function norm(t) {
  if (t.decorations) {
    const d = t.decorations, p = d.parent?.entity
    return {
      uri: t.uri, type: t.entity_type, name: d.identity?.name ?? 'Unknown', dur: d.playback?.duration_ms ?? 0,
      explicit: d.playback?.content_ratings?.includes('explicit'),
      artists: (d.creators ?? []).map(c => ({ uri: c.entity.uri, name: c.entity.decorations?.identity?.name ?? '' })),
      album: p && { uri: p.uri, name: p.decorations?.identity?.name ?? '' },
      images: (d.visual_identity?.cover ?? []).map(c => ({ url: c.url, width: { small: 64, default: 300, large: 640, xlarge: 1000 }[c.size] })).sort((a, b) => b.width - a.width),
    }
  }
  const parent = t.album ?? t.show ?? t.audiobook
  return {
    uri: t.uri, type: t.type, name: t.name, dur: t.duration_ms, explicit: t.explicit, off: t.is_playable === false, resume: t.resume_point,
    artists: t.artists ?? [], album: parent, images: t.images?.length ? t.images : parent?.images, date: t.release_date,
  }
}

/** Each item: [label, action, icon], '-' for a line, or any other text for a heading. */
export function menu([x, y, above], items) {
  const m = $('#menu')
  m.replaceChildren(...items.filter(Boolean).map(i => i === '-' ? h('hr') : typeof i === 'string' ? h('.head', { role: 'presentation' }, i) : h('button', { role: 'menuitem', onclick: () => { m.hidePopover(); act(i[1])() } }, i[2] && icon(i[2], i[2] === 'play'), i[0])))
  if (m.matches(':popover-open')) m.hidePopover()
  m.showPopover()
  m.style.left = Math.max(8, Math.min(x, innerWidth - m.offsetWidth - 8)) + 'px'
  // Without room under a button it opens above it, so the button stays in sight.
  if (above && y + m.offsetHeight + 8 > innerHeight) y = above - m.offsetHeight
  m.style.top = Math.max(8, Math.min(y, innerHeight - m.offsetHeight - 8)) + 'px'
  m.querySelector('button')?.focus()
}
$('#menu').onkeydown = e => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
  if (!step) return
  e.preventDefault()
  e.stopPropagation()
  const b = [...$('#menu').querySelectorAll('button')]
  b.at((b.indexOf(document.activeElement) + step) % b.length).focus()
}
export const under = el => { const r = el.getBoundingClientRect(); return [r.left, r.bottom + 4, r.top - 4] }

export function dialog(title, ...kids) {
  const d = $('#dlg')
  d.replaceChildren(h('h2', null, title), ...kids.flat().filter(Boolean))
  if (!d.open) d.showModal()
  return d
}

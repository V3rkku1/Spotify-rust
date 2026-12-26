// Themes: one flat list of values plus the theme's own files. Everything shows at once while you change it.
import { $, h, act, toast, dialog, invoke, icon, listen } from './core.js'
import { backdrop } from './glass.js'
import { setFx, burst } from './fx.js'
import { setSky } from './sky.js'
import { EVENTS, setSounds, ownSounds, sound } from './sound.js'

/** What can be hidden: [name, what CSS to hide]. Settings always stays reachable. */
const PARTS = {
  Sidebar: { find: ['Search', '#places .to-search'], dj: ['DJ', '#places .to-orb,nav>a[href="#/dj"]'], news: ['What’s new', '#places .to-bell,nav>a[href="#/new"]'], stats: ['Your stats', '#places .to-stats,nav>a[href^="#/stats"]'], liked: ['Liked songs', '#places .to-heart,#shelf .liked'], kinds: ['Library filters', '#kinds'], side: ['Whole sidebar', '#side'] },
  'Top bar': { logo: ['Name and logo', '#brand'], arrows: ['Back and forward', '#back,#fwd'], eq: ['Equalizer', '#equalizer'], brush: ['Theme maker', '#customize'] },
  Player: { heart: ['Save', '#like'], order: ['Shuffle and repeat', '#shuffle,#repeat'], times: ['Song times', '#pos,#dur'], device: ['Devices', '#device'], lyrics: ['Lyrics', '#words'], sleep: ['Sleep timer', '#sleep'], vol: ['Volume', '#mute,#vol'], view: ['Now playing button', '#view'], mini: ['Mini player', '#mini'] },
  'Now playing panel': { quality: ['Sound quality', '#quality'], names: ['Title under the cover', '#panel:not(.zen *) #big'], verse: ['Lyrics', '#verse'], next: ['Up next', '#upnext'] },
  Home: { hello: ['Greeting', '#page h1.hello'], recent: ['Jump back in', '#page .recent'], lists: ['Your playlists', '#page .lists'], repeat: ['On repeat this month', '#page .repeat'], artists: ['Your artists', '#page .artists'], fresh: ['New albums', '#page .fresh'] },
}
const PART = Object.assign({}, ...Object.values(PARTS))

// ---- what a theme can hold. Imported themes are checked against this.
const FONTS = { system: ['Standard', 'system-ui,sans-serif'], round: ['Rounded', '"Arial Rounded MT Bold","Segoe UI Variable Display",system-ui,sans-serif'], tech: ['Technical', 'Bahnschrift,"DIN Alternate",system-ui,sans-serif'], mono: ['Typewriter', '"Cascadia Mono",Consolas,monospace'], serif: ['Book', 'Georgia,"Times New Roman",serif'], comic: ['Comic', '"Comic Sans MS","Comic Neue",cursive'], old: ['Old computer', '"MS Sans Serif",Tahoma,Verdana,sans-serif'], own: ['My font file', 'KaikuOwn,system-ui,sans-serif'] }
const names = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v[0]]))
const SHAPE = {
  theme: { dark: 'Dark', light: 'Light', auto: 'Match system' }, accent: '#ff7a59', accent2: '#5ac8ff', match: false, base: '', panel: '', ink: '', dark: [65, 0, 100],
  back: { cover: 'Song cover', glow: 'Glow from the cover', aurora: 'Aurora', image: 'My picture or video', plain: 'Plain color' }, backblur: [45, 0, 100], shade: [64, 0, 95], glow: [35, 0, 80],
  // `hide` belongs to the theme; `away` is what the person hid, and stays when the theme changes.
  hide: new Set(Object.keys(PART)), away: new Set(Object.keys(PART)),
  dock: { card: 'Floating', bar: 'Full width' }, sidewidth: [276, 200, 380], panelwidth: [300, 240, 460], cards: [150, 110, 240],
  layout: { side: 'In the sidebar', top: 'At the top' }, frame: { glass: 'Glass', liquid: 'Liquid glass', aurora: 'Aurora', flat: 'Flat', neon: 'Neon lines', soft: 'Soft', bevel: 'Old windows', paper: 'Paper', bare: 'None' }, round: [100, 0, 150], blur: [18, 0, 40], solid: [0, 0, 100],
  font: names(FONTS), caps: false, size: [100, 85, 130], compact: false,
  fx: { none: 'None', petals: 'Petals', hearts: 'Hearts', notes: 'Notes', stars: 'Stars', snow: 'Snow', bubbles: 'Bubbles', rain: 'Rain', code: 'Falling code', grid: 'Neon grid' }, fxcount: [40, 5, 120], fxspeed: [50, 10, 150], scan: false,
  hover: { none: 'None', lift: 'Lift', bounce: 'Bounce', glitch: 'Glitch', shine: 'Glow', tilt: '3D' }, turn: { fade: 'Fade', slide: 'Slide', zoom: 'Zoom', glitch: 'Glitch', fly: 'Flying covers', none: 'None' }, spark: { none: 'None', stars: 'Stars', hearts: 'Hearts', notes: 'Notes', petals: 'Petals', bubbles: 'Bubbles' },
  sticker: { none: 'Still', bob: 'Float', sway: 'Sway', hop: 'Hop' }, stickersize: [180, 60, 400],
  sounds: { off: 'Off', soft: 'Soft', neon: 'Neon', idol: 'Idol', retro: 'Retro' }, soundvol: [50, 0, 100],
  rest: false, lite: false, css: '',
}
const first = v => v instanceof Set ? [] : Array.isArray(v) ? v[0] : typeof v === 'object' ? Object.keys(v)[0] : v
export const DEFAULTS = Object.fromEntries(Object.entries(SHAPE).map(([k, v]) => [k, first(v)]))
/** Only known keys with allowed values get through. */
export function clean(p) {
  const out = { ...DEFAULTS }
  for (const [k, rule] of Object.entries(SHAPE)) {
    const v = p?.[k]
    if (rule instanceof Set) { if (Array.isArray(v)) out[k] = [...rule].filter(x => v.includes(x)) }
    else if (Array.isArray(rule)) { if (Number.isFinite(v)) out[k] = Math.max(rule[1], Math.min(rule[2], Math.round(v))) }
    else if (typeof rule === 'object') { if (Object.hasOwn(rule, v)) out[k] = v }
    else if (typeof rule === 'boolean') { if (typeof v === 'boolean') out[k] = v }
    else if (k === 'css') { if (typeof v === 'string') out[k] = v.slice(0, 1e5) }
    else if (/^#[0-9a-f]{6}$/i.test(v) || v === '' && rule === '') out[k] = v
  }
  return out
}

const READY = {
  Kaiku: {},
  'Liquid glass': { match: true, back: 'cover', backblur: 38, shade: 56, glow: 60, frame: 'liquid', turn: 'fly', round: 115, cards: 165 },
  Aurora: { back: 'aurora', match: true, accent: '#b78bff', accent2: '#ff7ad9', base: '#08070f', ink: '#ffffff', dark: 0, glow: 60, frame: 'aurora', hover: 'tilt', turn: 'fly', rest: true, round: 110, cards: 175 },
  Graphite: { back: 'plain', base: '#1c1c1e', panel: '#2c2c2e', ink: '#f5f5f7', accent: '#ff375f', accent2: '#64d2ff', dark: 0, solid: 100, blur: 30, frame: 'soft', cards: 170 },
  Silver: { theme: 'light', back: 'plain', base: '#ffffff', panel: '#f2f2f7', ink: '#1d1d1f', accent: '#d70015', accent2: '#0071e3', dark: 0, solid: 100, blur: 30, frame: 'soft', cards: 170 },
  Minimal: { back: 'plain', base: '#0c0c0e', panel: '#0c0c0e', ink: '#ededf0', accent: '#f4f4f5', accent2: '#8b8b93', dark: 0, solid: 100, blur: 0, frame: 'bare', round: 70, dock: 'bar', sidewidth: 220, cards: 170, hide: ['dj', 'news', 'verse', 'stats', 'kinds', 'logo', 'eq', 'sleep', 'mini', 'quality', 'artists', 'fresh'] },
  'Minimal light': { theme: 'light', back: 'plain', base: '#fbfbfa', panel: '#fbfbfa', ink: '#18181b', accent: '#18181b', accent2: '#8b8b93', dark: 0, solid: 100, blur: 0, frame: 'bare', round: 70, dock: 'bar', sidewidth: 220, cards: 170, hide: ['dj', 'news', 'verse', 'stats', 'kinds', 'logo', 'eq', 'sleep', 'mini', 'quality', 'artists', 'fresh'] },
  Glow: { back: 'glow', layout: 'top' }, Black: { back: 'plain', dark: 100, glow: 0 }, Midnight: { back: 'glow', dark: 82, glow: 22, accent: '#8ea2ff' }, Paper: { theme: 'light', back: 'plain', base: '#f6f0e4', panel: '#f6f0e4', ink: '#2b241c', accent: '#a33b20', accent2: '#3f5f56', dark: 0, solid: 100, blur: 0, frame: 'paper', round: 25, dock: 'bar', cards: 180 },
  Cyberpunk: { accent: '#fcee0a', accent2: '#00f0ff', base: '#12061f', panel: '#0b0614', ink: '#eafcff', dark: 45, back: 'cover', backblur: 25, shade: 78, frame: 'neon', round: 0, solid: 82, font: 'tech', caps: true, fx: 'grid', scan: true, hover: 'glitch', turn: 'glitch', spark: 'stars', sounds: 'neon' },
  'Idol stage': { accent: '#39c5bb', accent2: '#ff5fa8', base: '#0f2f38', ink: '#f2fffd', dark: 25, back: 'cover', backblur: 70, shade: 50, frame: 'glass', round: 140, font: 'round', fx: 'notes', fxcount: 26, hover: 'bounce', turn: 'zoom', spark: 'hearts', sticker: 'hop', sounds: 'idol' },
  'Old school': { theme: 'light', accent: '#000080', accent2: '#1084d0', base: '#008080', panel: '#c0c0c0', ink: '#000000', back: 'plain', dark: 0, frame: 'bevel', round: 0, blur: 0, solid: 100, font: 'old', turn: 'none', sounds: 'retro', layout: 'top' },
  Terminal: { accent: '#35ff7a', accent2: '#0fae4c', base: '#020a04', panel: '#020a04', ink: '#b6ffcb', dark: 30, back: 'plain', frame: 'neon', round: 0, solid: 80, font: 'mono', fx: 'code', scan: true, turn: 'none', sounds: 'retro' },
}

// ---- files: pictures, a font, sounds. Kept in the browser's database; they're too big for localStorage.
const PICTURES = { image: ['Background picture or video', 'image/*,video/mp4,video/webm'], sticker: ['Sticker', 'image/*'], cursor: ['Mouse pointer', 'image/*'], font: ['Font', '.ttf,.otf,.woff,.woff2'] }
const LIMIT = 15e6, VIDEO = 60e6
const isVideo = f => /^video\/(mp4|webm)$/.test(f?.type)
const db = new Promise((ok, no) => { const r = indexedDB.open('kaiku', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
const kv = async (mode, fn) => { const t = (await db).transaction('kv', mode), r = fn(t.objectStore('kv')); return new Promise((ok, no) => { t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(new Error('There’s no room to save this theme.')) }) }
const read = async (k, or) => await kv('readonly', s => s.get(k)) ?? or
const store = (k, v) => kv('readwrite', s => s.put(v, k))

export const prefs = clean({ ...JSON.parse(localStorage.prefs ?? '{}') })
let files = {}, links = {}, past = [], step = {}, wearing = ''
const sheet = new CSSStyleSheet(), hider = new CSSStyleSheet()
document.adoptedStyleSheets = [hider, sheet]
const hidden = () => new Set([...prefs.hide, ...prefs.away])
const bright = c => { const [r, g, b] = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)); return r * .3 + g * .59 + b * .11 > 120 }

/** Call before a change, so it can be undone. Moving one slider is one step. */
function remember(what) {
  if (what !== step.what || Date.now() - step.at > 900) past = [...past.slice(-29), { p: { ...prefs }, f: files, wearing }]
  step = { what, at: Date.now() }
  if ($('#undo')) $('#undo').disabled = false
}
const change = c => { remember(Object.keys(c).join()); look(c) }
async function undo() {
  const last = past.pop()
  if (!last) return
  step = {}; wearing = last.wearing
  look(last.p)
  if (last.f !== files) { await setFiles(last.f); await store('files', last.f) }
  redraw()
}

let game = false // in gaming mode every theme goes without its effects
listen('game', e => { game = e.payload; look({}) })
matchMedia('(prefers-color-scheme:light)').onchange = () => look({})
export function look(change) {
  Object.assign(prefs, change)
  localStorage.prefs = JSON.stringify(prefs)
  const p = game ? { ...prefs, lite: true } : prefs, root = document.documentElement
  const off = hidden()
  // The mini window has its own small layout.
  hider.replaceSync(`@media(min-width:761px){${[...off].map(k => PART[k][1] + '{display:none!important}').join('')}}`)
  root.classList.toggle('noside', off.has('side'))
  for (const k of ['theme', 'back', 'dock', 'frame', 'hover', 'sticker']) root.dataset[k] = p[k]
  // Without a sidebar the links have to be somewhere.
  root.dataset.layout = off.has('side') ? 'top' : p.layout
  for (const k of ['compact', 'lite', 'scan', 'caps']) root.classList.toggle(k, p[k])
  root.classList.toggle('pointer', !!links.cursor)
  const vars = {
    // The same lightness for every hue, so text on it stays readable.
    accent: p.match ? `light-dark(oklch(from var(--glow) .52 min(c,.15) h),oklch(from var(--glow) .76 min(c,.15) h))` : p.accent, accent2: p.match ? `oklch(from var(--glow2) .72 min(c,.15) h)` : p.accent2, dark: p.dark + '%', glowing: p.glow / 100, blur: p.blur + 'px', size: p.size / 100, on: p.match ? 'light-dark(#fff,#1a0f0b)' : bright(p.accent) ? '#1a0f0b' : '#fff', round: p.round / 100, shaded: p.shade / 100, font: FONTS[p.font][1], stickersize: p.stickersize + 'px', side: p.sidewidth + 'px', right: p.panelwidth + 'px', cards: p.cards + 'px',
    base: p.base, lift: p.base && `color-mix(in srgb,${p.base},#fff 7%)`, bg: p.base && `color-mix(in srgb,${p.base},#000 ${p.dark}%)`,
    glass: p.panel && `color-mix(in srgb,${p.panel} ${p.solid}%,#ffffff0d)`, deep: p.panel,
    text: p.ink, dim: p.ink && `color-mix(in srgb,${p.ink},transparent 24%)`, raise: p.ink && `color-mix(in srgb,${p.ink},transparent 90%)`, line: p.ink && `color-mix(in srgb,${p.ink},transparent 86%)`,
    cursor: links.cursor && `url(${links.cursor}) 2 2,default`,
  }
  for (const [k, v] of Object.entries(vars)) v === '' || v == null ? root.style.removeProperty('--' + k) : root.style.setProperty('--' + k, v)
  // Constructed sheets ignore @import, and the page's rules block pictures from other sites.
  if (sheet.text !== p.css) { sheet.text = p.css; sheet.replaceSync(p.css) }
  backdrop({ kind: p.lite && p.back === 'cover' ? 'glow' : p.back, blur: p.backblur, picture: links.image, video: isVideo(files.image), light: getComputedStyle(root).colorScheme === 'light', still: p.lite || matchMedia('(prefers-reduced-motion:reduce)').matches })
  setFx(p)
  const calm = p.lite || matchMedia('(prefers-reduced-motion:reduce)').matches
  if (setSky(p.back === 'aurora' && !calm) || p.back === 'image' && isVideo(files.image) && !p.lite) root.classList.add('moving')
  setSounds(p.sounds, p.soundvol)
}
async function setFiles(next) {
  files = next
  Object.values(links).forEach(URL.revokeObjectURL)
  links = Object.fromEntries(['image', 'sticker', 'cursor'].filter(k => files[k]).map(k => [k, URL.createObjectURL(files[k])]))
  $('#sticker').replaceChildren(...links.sticker ? [h('img', { src: links.sticker, alt: '' })] : [])
  document.fonts.forEach(f => f.family === 'KaikuOwn' && document.fonts.delete(f))
  if (files.font) await files.font.arrayBuffer().then(b => new FontFace('KaikuOwn', b).load()).then(f => document.fonts.add(f)).catch(() => toast('That font file can’t be used.'))
  await ownSounds(files)
  look({})
}
async function wear(p, f = {}) {
  // Comfort settings are the person's, not the theme's.
  const { size, compact, lite, away, panelwidth } = prefs
  look({ ...clean(p), size, compact, lite, away, panelwidth })
  await setFiles(f); await store('files', f)
}
export const loadTheme = async () => { await setFiles(await read('files', {})); sound('start') }

addEventListener('click', e => { if (prefs.spark !== 'none' && !prefs.lite && e.clientX) burst(e.clientX, e.clientY, e.target.closest?.('#like') ? 'hearts' : prefs.spark, [prefs.accent, prefs.accent2]) }, true)
export function turnPage(page) {
  if (prefs.lite || ['none', 'fly'].includes(prefs.turn) || matchMedia('(prefers-reduced-motion:reduce)').matches) return
  const [frames, duration] = {
    fade: [[{ opacity: .3 }, { opacity: 1 }], 140], slide: [[{ opacity: 0, transform: 'translateX(40px)' }, { opacity: 1, transform: 'none' }], 240], zoom: [[{ opacity: 0, transform: 'scale(.94)' }, { opacity: 1, transform: 'none' }], 260],
    glitch: [[{ transform: 'translateX(-14px) skewX(9deg)', clipPath: 'inset(0 0 62% 0)' }, { transform: 'translateX(11px) skewX(-6deg)', clipPath: 'inset(38% 0 20% 0)' }, { transform: 'translateX(-5px)', clipPath: 'inset(10% 0 0 0)' }, { transform: 'none', clipPath: 'inset(0)' }], 230],
  }[prefs.turn]
  page.animate(frames, { duration, easing: prefs.turn === 'glitch' ? 'steps(4)' : 'cubic-bezier(.2,.8,.3,1)' })
}

// ---- 3D: the cover under the mouse leans towards it, and the clicked one flies to its place on the next page
let leaning, flying
const calm = () => game || prefs.lite || matchMedia('(prefers-reduced-motion:reduce)').matches
addEventListener('pointermove', e => {
  if (prefs.hover !== 'tilt') return
  const pic = calm() ? null : e.target.closest?.('.card:not(.tiles *)')?.querySelector('.pic')
  if (pic !== leaning) { leaning?.style.removeProperty('transform'); leaning = pic }
  if (!pic) return
  const r = pic.parentNode.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = Math.min(1, (e.clientY - r.top) / r.width)
  pic.style.transform = `perspective(600px) rotateX(${(.5 - y) * 10}deg) rotateY(${(x - .5) * 10}deg) translateZ(18px)`
  pic.style.setProperty('--x', x * 100 + '%'); pic.style.setProperty('--y', y * 100 + '%')
})
addEventListener('click', e => { flying = e.target.closest?.('.card a, #shelf .item')?.querySelector('.pic') }, true)
export const morphs = () => prefs.turn === 'fly' && !calm() && !document.hidden && !!document.startViewTransition
/** Changes the page while the cover `from` travels to where `find` says it is then. Returns something to wait for if that's animated. */
export function morph(change, from, find) {
  if (!morphs()) return void change()
  const name = (el, v) => { if (el) el.style.viewTransitionName = v }
  let to
  if (from?.isConnected) name(from, 'cover')
  const t = document.startViewTransition(() => { name(from, ''); change(); to = from && find(); name(to, 'cover') })
  t.ready.catch(() => {}) // skipped, because the next page is already on its way
  t.finished.finally(() => name(to, ''))
  return t.updateCallbackDone
}
export function fly(swap) { const from = flying; flying = null; return morph(swap, from, () => $('#page .hero:not(.wide) .pic')) }

// ---- sharing: a theme file is JSON with its files inside
const asText = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsDataURL(blob) })
const KINDS = { image: /^(image\/(png|jpeg|gif|webp|avif)|video\/(mp4|webm))$/, sticker: /^image\/(png|jpeg|gif|webp|avif)$/, cursor: /^image\/png$/, font: /./ }
async function pack(name, p, f) {
  const out = {}
  for (const k in f) out[k] = await asText(f[k])
  return JSON.stringify({ kaiku: 1, name, look: p, files: out })
}
export function unpack(text) {
  let t
  try { t = JSON.parse(text) } catch {}
  if (t?.kaiku !== 1) throw new Error('That isn’t a Kaiku theme.')
  const out = {}
  for (const [k, v] of Object.entries(t.files ?? {})) {
    const m = typeof v === 'string' && v.length < (k === 'image' ? VIDEO : LIMIT) * 1.4 && v.match(/^data:([\w.+\/-]*);base64,([\w+\/=]+)$/)
    if (!m || !(KINDS[k]?.test(m[1]) || Object.hasOwn(EVENTS, k))) continue
    out[k] = new Blob([Uint8Array.from(atob(m[2]), c => c.charCodeAt(0))], { type: m[1] })
  }
  return { name: String(t.name || 'Shared theme').slice(0, 40), p: clean(t.look), f: out }
}
async function bring(file) {
  if (file.size > VIDEO * 2) throw new Error('That theme is too big.')
  const { name, p, f } = unpack(await file.text())
  const use = async css => { $('#dlg').close(); remember('theme'); await wear({ ...p, css }, f); await keep(name) }
  if (!p.css) return use('')
  dialog(`Add “${name}”?`, h('p', null, 'This theme includes its own style code. Code can move or hide parts of Kaiku, but it can’t read your music or account. If anything looks wrong, press Ctrl + Shift + R to go back to the standard look.'),
    h('.bar', null, h('button.solid', { onclick: act(() => use('')) }, 'Add without code'), h('button.quiet', { onclick: act(() => use(p.css)) }, 'Add with code')))
}
const mine = () => read('mine', {})
async function keep(name) {
  wearing = name
  await store('mine', { ...await mine(), [name]: { p: { ...prefs, hide: [...hidden()], away: [] }, f: files } })
  toast(`Saved “${name}”`); redraw()
}
export async function plainLook() { remember('plain'); wearing = ''; prefs.away = []; await wear({}); toast('Back to the standard look'); redraw() }
addEventListener('keydown', e => { if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'r') { e.preventDefault(); act(plainLook)() } }, true)
addEventListener('keydown', e => { if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'z' && $('#maker') && !$('#dlg').open && !e.target.matches('textarea')) { e.preventDefault(); act(undo)() } })

/** Smaller pictures load faster. Moving ones (GIF) are kept as they are. */
async function shrink(file, px, type = 'image/webp') {
  if (file.type === 'image/gif' && px > 64) return file
  const b = await createImageBitmap(file).catch(() => { throw new Error('That picture can’t be opened.') })
  const k = Math.min(1, px / Math.max(b.width, b.height)), c = document.createElement('canvas')
  c.width = Math.max(1, b.width * k); c.height = Math.max(1, b.height * k)
  c.getContext('2d').drawImage(b, 0, 0, c.width, c.height)
  return new Promise(ok => c.toBlob(ok, type, .86))
}

// ---- controls, shared with the settings page
export const choose = (options, value, set, label) => { const s = h('select', { ariaLabel: label, onchange: () => set(s.value) }, Object.entries(options).map(([value_, t]) => h('option', { value: value_, selected: value_ === value }, t))); return s }
export const flip = (on, set) => { const c = h('input.switch', { type: 'checkbox', role: 'switch', checked: on, onchange: () => set(c.checked) }); return c }
/** One settings row: words on the left, control on the right. */
export const opt = (title, note, control) => h(control.matches('input, select') ? 'label.opt' : '.opt', null, h('span', null, title, note && h('small', null, note)), control)
export const group = (id, title, ...rows) => h('section', { id: 'set-' + id }, h('h2', null, title), ...rows)
export function slide(label, key, unit = '%') {
  const [, min, max] = SHAPE[key], out = h('output', null, prefs[key] + unit)
  const r = h('input', { type: 'range', min, max, value: prefs[key], ariaLabel: label, oninput: () => { out.textContent = r.value + unit; paint(); change({ [key]: +r.value }) } })
  const reset = h('button', { ariaLabel: `Reset ${label.toLowerCase()}`, onclick: () => { r.value = DEFAULTS[key]; r.oninput(); r.focus() } }, 'Reset')
  const paint = () => { r.style.setProperty('--fill', (r.value - min) / (max - min) * 100 + '%'); reset.hidden = +r.value === DEFAULTS[key] }
  paint()
  return h('label.opt.slide', null, h('span', null, label, h('small', null, `Default: ${DEFAULTS[key]}${unit} `, reset)), r, out)
}
export const list = (title, key, note) => opt(title, note, choose(SHAPE[key], prefs[key], v => { change({ [key]: v }); redraw() }))
const check = (title, key, note) => opt(title, note, flip(prefs[key], v => { change({ [key]: v }); redraw() }))
function color(title, key, note, or) {
  const c = h('input', { type: 'color', value: prefs[key] || or, ariaLabel: title, oninput: () => { change({ [key]: c.value }); clear.hidden = !or } })
  const clear = h('button.quiet', { ariaLabel: `Standard ${title.toLowerCase()}`, hidden: !or || !prefs[key], onclick: () => { change({ [key]: '' }); c.value = or; clear.hidden = true } }, 'Standard')
  return opt(title, note, h('span.bar', null, clear, c))
}
function file(key, title, accept, note) {
  const input = h('input', { type: 'file', accept, hidden: true, onchange: act(async () => {
    const f = input.files[0]
    if (!f) return
    const max = key === 'image' && isVideo(f) ? VIDEO : LIMIT
    if (f.size > max) throw new Error(`That file is too big. The limit is ${max / 1e6} MB.`)
    const ready = isVideo(f) && key === 'image' ? f : key === 'image' ? await shrink(f, 1920) : key === 'sticker' ? await shrink(f, 800) : key === 'cursor' ? await shrink(f, 32, 'image/png') : f
    remember('file ' + key); await setFiles({ ...files, [key]: ready }); await store('files', files)
    if (key === 'image') look({ back: 'image' })
    if (key === 'font') look({ font: 'own' })
    if (key in EVENTS) { if (prefs.sounds === 'off') look({ sounds: 'soft' }); sound(key) }
    redraw()
  }) })
  const drop = act(async () => { remember('no ' + key); const { [key]: _, ...rest } = files; await setFiles(rest); await store('files', rest); if (key === 'image' && prefs.back === 'image') look({ back: 'cover' }); if (key === 'font') look({ font: 'system' }); redraw() })
  return opt(title, note, h('span.bar', null, key in EVENTS && h('button.quiet', { ariaLabel: `Hear ${title}`, onclick: e => { e.stopPropagation(); sound(key) } }, icon('play', true)), files[key] && h('button.quiet', { onclick: drop }, 'Remove'), h('button.quiet', { ariaLabel: `Choose ${title.toLowerCase()}`, onclick: () => input.click() }, files[key] ? 'Change' : 'Choose…'), input))
}
function tile(name, p, f, active, extra) {
  p = clean(p)
  const b = h('button', { ariaPressed: active, onclick: act(async () => { remember('theme'); wearing = extra ? name : ''; await wear(p, f); redraw(); [...document.querySelectorAll('.looks button')].find(x => x.dataset.look === name)?.focus() }) }, h('i', null, h('u'), h('u'), h('u')), name)
  b.dataset.look = name
  const i = b.firstChild, light = p.theme === 'light'
  Object.assign(i.style, { background: p.back === 'aurora' ? 'linear-gradient(130deg,#2a1463,#a2338f 45%,#145a78 80%,#08070f)' : p.base ? `color-mix(in srgb,${p.base},#000 ${p.dark}%)` : light ? '#ece8e4' : p.back === 'cover' ? `linear-gradient(135deg,#7a4a52,#1d2a44)` : `color-mix(in srgb,#2b3047,#000 ${p.dark}%)`, borderRadius: 12 * p.round / 100 + 'px', color: p.accent })
  i.children[0].style.background = p.panel || (light ? '#fff' : '#ffffff24'); i.children[1].style.background = p.accent; i.children[2].style.background = p.accent2
  return extra ? h('.own', null, b, extra) : b
}
const same = p => { const c = clean(p); return Object.keys(DEFAULTS).every(k => ['size', 'compact', 'lite', 'away', 'panelwidth'].includes(k) || String(c[k]) === String(prefs[k])) }
export const gallery = () => h('.looks', null, Object.entries(READY).map(([n, p]) => tile(n, p, {}, same(p) && !Object.keys(files).length)))

const TABS = { themes: 'Themes', colors: 'Colors', back: 'Background', layout: 'Layout', shape: 'Shape and text', motion: 'Motion', sound: 'Sounds', code: 'Code' }
let tab = 'themes'
/** What each tab changes, for its Reset button. */
const KEYS = {
  colors: ['theme', 'accent', 'accent2', 'match', 'base', 'panel', 'ink', 'dark'], back: ['back', 'backblur', 'shade', 'glow', 'sticker', 'stickersize'], layout: ['hide', 'away', 'dock', 'sidewidth', 'panelwidth', 'cards', 'layout'],
  shape: ['frame', 'round', 'blur', 'solid', 'font', 'caps', 'size', 'compact'], motion: ['fx', 'fxcount', 'fxspeed', 'scan', 'hover', 'turn', 'spark', 'rest', 'lite'], sound: ['sounds', 'soundvol'], code: ['css'],
}
const PAIRS = [['Coral', '#ff7a59', '#5ac8ff'], ['Rose', '#ff6b9d', '#ffc371'], ['Violet', '#a78bfa', '#f472b6'], ['Blue', '#6ea8ff', '#7ef0d4'], ['Teal', '#2dd4bf', '#a3e635'], ['Green', '#5ddb7f', '#ffe066'], ['Gold', '#f7c948', '#ff7a59'], ['White', '#f4f4f5', '#8b8b93']]
const pairs = () => h('.pairs', { role: 'group', ariaLabel: 'Color pairs' }, PAIRS.map(([n, accent, accent2]) => { const b = h('button', { ariaLabel: n, title: n, ariaPressed: prefs.accent === accent && prefs.accent2 === accent2, onclick: () => { change({ accent, accent2 }); redraw() } }); b.style.background = `linear-gradient(135deg,${accent} 50%,${accent2} 50%)`; return b }))
/** The part of all this that most people want, for the settings page. */
export const everyday = () => h('div', { id: 'everyday' }, h('.opt.wide', null, h('span', null, 'Theme', h('small', null, 'Click one to use it')), gallery()),
  check('Match the song', 'match', 'Buttons and highlights take their color from the playing cover'), !prefs.match && opt('Main color', null, pairs()),
  opt('Background', 'Pick one, or use your own picture, GIF or video', h('span.bar', null, choose(Object.fromEntries(Object.entries(SHAPE.back).filter(([k]) => k !== 'image' || files.image)), prefs.back, back => { change({ back }); redraw() }, 'Background'), h('button.quiet', { onclick: () => { location.hash = '#/theme/back' } }, 'Change'))),
  slide('Text size', 'size'), check('Compact lists', 'compact', 'More songs on the screen'), check('Simple effects', 'lite', 'No blur or animation. Uses the least power'),
  opt('Make your own theme', 'Every color, font, shape, effect and sound', h('button.quiet', { onclick: () => { location.hash = '#/theme/colors' } }, 'Open')))
const BODY = {
  async themes() {
    const own = Object.entries(await mine())
    const open = h('input', { type: 'file', accept: '.kaikutheme,.json', hidden: true, ariaLabel: 'Theme file', onchange: act(() => open.files[0] && bring(open.files[0])) })
    return [group('ready', 'Ready-made', gallery()),
      own.length > 0 && group('mine', 'My themes', h('.looks', null, own.map(([n, t]) => tile(n, t.p, t.f, n === wearing && same(t.p), h('span.bar', null,
        h('button.quiet', { ariaLabel: `Share ${n}`, onclick: act(async () => toast(`Saved to ${await invoke('save_theme', { name: n, data: await pack(n, t.p, t.f) })}`)) }, 'Share'),
        h('button.quiet', { ariaLabel: `Delete ${n}`, onclick: () => dialog(`Delete “${n}”?`, h('.bar', null, h('button.solid', { onclick: act(async () => { const { [n]: _, ...rest } = await mine(); await store('mine', rest); $('#dlg').close(); redraw() }) }, 'Delete'), h('button.quiet', { onclick: () => $('#dlg').close() }, 'Keep'))) }, 'Delete')))))),
      h('p.dim', null, 'Pick a theme to start from, change anything in the other tabs, then save it. Share makes one file in your Downloads folder that friends can add.'),
      h('.bar', null, h('button.quiet', { onclick: () => open.click() }, 'Add a theme file…'), open)]
  },
  colors: () => [group('colors', 'Colors', check('Match the song', 'match', 'Buttons and highlights take their color from the playing cover'),
    !prefs.match && pairs(),
    !prefs.match && color('Main color', 'accent', 'Buttons, sliders and the playing track'), !prefs.match && color('Second color', 'accent2', 'Effects and neon lines'), color('Background color', 'base', null, '#161926'), color('Panel color', 'panel', null, '#232739'), color('Text color', 'ink', null, '#f5f3f8'),
    list('Theme', 'theme', 'Light or dark menus and lists'), slide('Darkness', 'dark'))],
  back: () => [group('back', 'Background', list('Behind everything', 'back'), file('image', ...PICTURES.image, 'Pictures, GIFs, and MP4 or WebM videos up to 60 MB. Videos play without sound'), ['cover', 'image'].includes(prefs.back) && !(prefs.back === 'image' && isVideo(files.image)) && slide('Blur', 'backblur'), ['cover', 'image'].includes(prefs.back) && slide('Dim', 'shade'), prefs.back === 'glow' && slide('Glow', 'glow')),
    group('sticker', 'Sticker', file('sticker', 'Sticker picture', PICTURES.sticker[1], 'A character or logo that stands above the player. A PNG or GIF without background looks best'), files.sticker && list('Movement', 'sticker'), files.sticker && slide('Height', 'stickersize', ' px'))],
  layout: () => [group('layout', 'Layout', list('Home, DJ and stats', 'layout'), list('Player', 'dock'), slide('Sidebar width', 'sidewidth', ' px'), slide('Now playing width', 'panelwidth', ' px'), slide('Cover size', 'cards', ' px')),
    h('p.dim', null, 'Turn off what you don’t use. It stays off when you change themes.'),
    ...Object.entries(PARTS).map(([title, parts]) => group('hide', title, h('.parts', null, Object.entries(parts).map(([k, [name]]) => opt(name, null, flip(!hidden().has(k), on => change(on ? { hide: prefs.hide.filter(x => x !== k), away: prefs.away.filter(x => x !== k) } : { away: [...prefs.away, k] })))))))],
  shape: () => [group('shape', 'Shape', list('Panels', 'frame'), slide('Round corners', 'round'), slide('Solid panels', 'solid'), slide('Glass blur', 'blur', ' px')),
    group('text', 'Text', list('Font', 'font'), file('font', 'Font file', PICTURES.font[1]), check('Capital letters in titles', 'caps'), slide('Text size', 'size'), check('Compact lists', 'compact', 'Fits more tracks on screen')), group('pointer', 'Mouse', file('cursor', 'Mouse pointer', PICTURES.cursor[1]))],
  motion: () => [group('motion', 'Motion', list('Moving background', 'fx'), prefs.fx !== 'none' && prefs.fx !== 'grid' && slide('How many', 'fxcount', ''), prefs.fx !== 'none' && slide('Speed', 'fxspeed', ''), check('Old screen lines', 'scan'), list('Pointing at covers', 'hover'), list('Changing page', 'turn'), list('Clicking', 'spark'), check('Screensaver', 'rest', 'After 5 quiet minutes, only the cover and the time stay'),
    check('Simple effects', 'lite', 'No blur or animation, for slow computers'))],
  sound: () => [group('sounds', 'Sounds', list('Sound set', 'sounds', 'Played by buttons and messages, over your music'), slide('Loudness', 'soundvol')), prefs.sounds !== 'off' && group('ownsounds', 'Your own sounds', ...Object.entries(EVENTS).map(([k, t]) => file(k, t, 'audio/*', files[k] && 'Your file')))],
  code() {
    const t = h('textarea', { value: prefs.css, spellcheck: false, rows: 16, ariaLabel: 'Style code', placeholder: '.card { rotate: -1deg }\n#dock { border: 2px dashed var(--accent2) }', oninput: () => change({ css: t.value }) })
    return [group('code', 'Style code', h('p.dim', null, 'For anything the other tabs can’t do: write CSS and it applies as you type. If you lock yourself out, press Ctrl + Shift + R.'), t,
      h('p.dim', null, 'Parts: #side, #page, #panel, #dock, #cover, #fx, #sticker, .card, .track, .glass. Colors: --accent, --accent2, --bg, --text, --glass.'))]
  },
}
async function redraw() {
  const at = $('#maker') ?? $('#everyday')
  // Setup shows the themes too.
  if (!at) return document.querySelectorAll('.looks').forEach(old => { const top = old.scrollTop, now = gallery(); old.replaceWith(now); now.scrollTop = top })
  // Everything is built anew: put the keyboard back where it was.
  const all = el => [...el.querySelectorAll('button, input, select, textarea')], i = all(at).indexOf(document.activeElement), next = at.id === 'maker' ? await maker() : everyday()
  at.replaceWith(next)
  all(next)[i]?.focus({ preventScroll: true })
  $('.settings.cards [type=search]')?.oninput()
}
function saveAs() {
  const name = h('input', { value: wearing, placeholder: 'Name your theme', ariaLabel: 'Theme name', maxLength: 40 })
  dialog('Save theme', h('p.dim', null, 'Saving under a name you’ve used replaces that theme.'), h('form', { onsubmit: act(async e => { e.preventDefault(); await keep(name.value.trim() || 'My theme'); $('#dlg').close() }) }, name, h('.bar', null, h('button.solid', null, 'Save'))))
}
async function maker() {
  const kids = await BODY[tab]()
  return h('.settings', { id: 'maker' }, h('header', null, h('.bar', null, h('h1', null, 'Theme maker'),
    KEYS[tab] && h('button.quiet', { onclick: () => { change(Object.fromEntries(KEYS[tab].map(k => [k, DEFAULTS[k]]))); redraw() } }, 'Reset this tab'),
    h('button.quiet', { id: 'undo', title: 'Ctrl + Z', disabled: !past.length, onclick: act(undo) }, 'Undo'), h('button.solid', { onclick: saveAs }, 'Save theme')),
    h('.bar', { role: 'tablist' }, Object.entries(TABS).map(([k, t]) => h('button.chip', { role: 'tab', ariaSelected: k === tab, ariaPressed: k === tab, onclick: async () => { tab = k; await redraw(); $('#page').scrollTop = 0 } }, t)))), ...kids.filter(Boolean))
}
export const themePage = async t => { if (Object.hasOwn(TABS, t ?? '')) tab = t; return [await maker()] }

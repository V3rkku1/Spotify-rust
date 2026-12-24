// The "liquid" parts: colour glow from the cover, and edge refraction under the player dock.
import { $ } from './core.js'

/** The picture's strongest colour, as a function of (turn, lightness). */
export const tint = src => new Promise((done, fail) => {
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.onerror = fail
  img.onload = () => {
    const c = document.createElement('canvas'), n = c.width = c.height = 16, g = c.getContext('2d', { willReadFrequently: true })
    g.drawImage(img, 0, 0, n, n)
    let d
    try { d = g.getImageData(0, 0, n, n).data } catch (e) { return fail(e) }
    // Average hue as a vector, weighted by how colourful each pixel is.
    let x = 0, y = 0
    for (let i = 0; i < d.length; i += 4) { x += d[i] - (d[i + 1] + d[i + 2]) / 2; y += (d[i + 1] - d[i + 2]) * Math.sqrt(3) / 2 }
    const hue = Math.atan2(y, x) * 180 / Math.PI, strength = Math.min(1, Math.hypot(x, y) / (n * n * 40))
    done((turn, l) => `hsl(${hue + turn} ${Math.round(15 + strength * 50)}% ${l}%)`)
  }
  img.src = src
})

let glowing
/** Tints the background with the cover's colour. Falls back to the accent. */
export async function ambient(src, big = src) {
  cover = big; backdrop({})
  glowing = src
  const color = src && await tint(src).catch(() => null), root = document.documentElement.style
  if (glowing !== src) return
  ;[['--glow', 0, 46], ['--glow2', 48, 40], ['--glow3', -55, 38]].forEach(([v, turn, l]) => color ? root.setProperty(v, color(turn, l)) : root.removeProperty(v))
}

let cover, wanted = {}, drawn
/** What's behind the app: the playing cover, the listener's own picture, or nothing. */
export function backdrop(next) {
  Object.assign(wanted, next)
  const { kind, blur, picture, video, still } = wanted, src = kind === 'cover' ? cover : kind === 'image' ? picture : null
  const key = `${src} ${blur} ${still}`
  if (drawn === key) return
  drawn = key
  const mine = drawn, box = $('#cover')
  if (!src) return box.replaceChildren()
  const show = el => {
    const old = [...box.children]
    box.append(el)
    el.animate([{ opacity: 0 }, {}], old.length ? 700 : 0).onfinish = () => old.forEach(o => o.remove())
  }
  if (kind === 'image' && video) {
    const v = document.createElement('video')
    Object.assign(v, { muted: true, loop: true, autoplay: !still, src })
    v.onloadeddata = () => { if (drawn === mine) show(v) }
    v.onerror = () => { if (drawn === mine) box.replaceChildren() }
    return
  }
  const img = new Image()
  img.src = src
  img.decode().then(() => {
    if (drawn !== mine) return
    let el = img
    if (blur) {
      // Blurred once into a small canvas. A CSS blur this big would be redone while things move over it.
      el = document.createElement('canvas'); el.width = 320; el.height = 200
      const g = el.getContext('2d'), k = Math.max(320 / img.naturalWidth || 1, 200 / img.naturalHeight || 1) * 1.15, w = (img.naturalWidth || 320) * k, h = (img.naturalHeight || 320) * k
      g.filter = `blur(${blur * .28}px) saturate(1.25)`
      g.drawImage(img, (320 - w) / 2, (200 - h) / 2, w, h)
    }
    show(el)
  }, () => drawn === mine && box.replaceChildren())
}

document.addEventListener('visibilitychange', () => { const v = $('#cover video'); if (v && !wanted.still) document.hidden ? v.pause() : v.play().catch(() => {}) })

// Only Chromium (Windows) accepts an SVG filter as a backdrop. Elsewhere the CSS blur stays.
if (window.chrome || navigator.userAgent.includes('Chrome')) {
  const NS = 'http://www.w3.org/2000/svg', dock = $('#dock')
  const make = (tag, attrs, ...kids) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); e.append(...kids); return e }
  const image = make('feImage', { result: 'map', x: 0, y: 0, preserveAspectRatio: 'none' })
  document.body.append(make('svg', { width: 0, height: 0, 'aria-hidden': 'true', class: 'defs' }, make('filter', { id: 'lens', x: 0, y: 0, width: '100%', height: '100%', filterUnits: 'objectBoundingBox', 'color-interpolation-filters': 'sRGB' }, image, make('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: 56, xChannelSelector: 'R', yChannelSelector: 'G' }))))
  const bend = async () => {
    const w = dock.offsetWidth, h = dock.offsetHeight, r = 32, bezel = 26
    const c = document.createElement('canvas'); c.width = w / 2; c.height = h / 2
    const g = c.getContext('2d'), px = g.createImageData(c.width, c.height)
    for (let j = 0; j < c.height; j++) for (let i = 0; i < c.width; i++) {
      // Distance to the rounded edge, and the direction pointing at it.
      const x = i * 2 - w / 2, y = j * 2 - h / 2, qx = Math.abs(x) - w / 2 + r, qy = Math.abs(y) - h / 2 + r
      const corner = qx > 0 && qy > 0, len = Math.hypot(qx, qy) || 1
      const depth = r - (corner ? len : Math.max(qx, qy))
      const pull = depth < bezel ? (1 - Math.max(0, depth) / bezel) ** 2 : 0
      const nx = corner ? qx / len : +(qx > qy), ny = corner ? qy / len : +(qx <= qy), k = (j * c.width + i) * 4
      px.data[k] = 128 - Math.sign(x) * nx * pull * 127
      px.data[k + 1] = 128 - Math.sign(y) * ny * pull * 127
      px.data[k + 2] = 128
      px.data[k + 3] = 255
    }
    g.putImageData(px, 0, 0)
    const map = new Image()
    map.src = c.toDataURL()
    await map.decode()
    image.setAttribute('href', map.src)
    image.setAttribute('width', w); image.setAttribute('height', h)
    document.documentElement.classList.add('lens')
  }
  // Plain blur while resizing: a lens of the wrong size flashes.
  let timer
  new ResizeObserver(() => { document.documentElement.classList.remove('lens'); clearTimeout(timer); timer = setTimeout(bend, 150) }).observe(dock)
}

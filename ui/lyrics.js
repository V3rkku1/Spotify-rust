// Lyrics that follow the music. Lines are timed by LRCLIB; the words inside a line are spread by length.
import { h, invoke, act } from './core.js'
import { S, position, seek } from './player.js'

export function parse(lrc) {
  const lines = lrc.split('\n').flatMap(l => {
    const text = l.replace(/\[[^\]]*\]/g, '').replace(/<[^>]*>/g, '').trim()
    return [...l.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)].map(m => ({ at: (m[1] * 60 + +m[2]) * 1000, text }))
  }).sort((a, b) => a.at - b.at)
  if (lines[0]?.at > 4000) lines.unshift({ at: 0, text: '' })
  return lines.map((l, i) => ({ ...l, end: lines[i + 1]?.at ?? l.at + 5000 }))
}

const known = new Map()
function load(t) {
  if (!known.has(t.uri)) {
    if (known.size > 50) known.delete(known.keys().next().value)
    const p = invoke('lyrics', { title: t.name, artist: t.artists[0]?.name ?? '', album: t.album?.name ?? '', secs: t.dur / 1000 })
    known.set(t.uri, p)
    p.catch(() => known.delete(t.uri))
  }
  return known.get(t.uri)
}

function line(l) {
  // Sung lines rarely fill a long gap, so words never take longer than this.
  const total = Math.min(l.end - l.at, 600 + l.text.length * 130) * .9
  let n = 0
  const words = l.text.split(/\s+/).filter(Boolean).map(w => {
    const s = h('span', null, w)
    s.style.animationDelay = `${Math.round(n / l.text.length * total)}ms`
    s.style.animationDuration = `${Math.round(200 + w.length / l.text.length * total)}ms`
    n += w.length + 1
    return s
  })
  return h(words.length ? 'button.line' : 'button.line.gap', { ariaLabel: l.text || 'Instrumental', onclick: act(() => seek(l.at)) }, words.length ? words.flatMap(w => [w, ' ']) : [h('i'), h('i'), h('i')])
}

export function lyricsPage() {
  const box = h('.lyrics')
  const note = text => box.replaceChildren(h('p.empty', null, text))
  let track, lines = [], active = -1, touched = 0, shown = false
  box.onwheel = () => { touched = Date.now() }
  const show = async () => {
    const t = track = S.item
    lines = []; active = -1
    if (!t) return note('Play something to see its lyrics.')
    if (!t.uri.startsWith('spotify:track:')) return note('No lyrics for this one.')
    note('Looking for lyrics…')
    let r
    try { r = await load(t) } catch (e) { r = { error: e?.message ?? String(e) } }
    if (track !== t) return
    if (r.error) return note(r.error)
    if (r.instrumental) return note('This one’s instrumental. Enjoy.')
    if (!r.synced) return r.plain ? box.replaceChildren(h('p.dim', null, 'These lyrics aren’t timed, so they don’t follow the music.'), h('p.still', null, r.plain)) : note('No lyrics found for this song.')
    lines = parse(r.synced)
    box.replaceChildren(...lines.map(line), h('p.dim', null, 'Lyrics from LRCLIB'))
    follow()
  }
  const follow = () => {
    box.classList.toggle('paused', !S.playing)
    const now = position() + 150 // eyes need a head start
    const at = lines.findLastIndex(l => l.at <= now)
    if (at === active) return
    const jump = Math.abs(at - active) > 1
    active = at
    lines.forEach((_, i) => { const e = box.children[i]; e.classList.toggle('now', i === at); e.classList.toggle('sung', i < at) })
    if (at >= 0 && Date.now() - touched > 4000) box.children[at].scrollIntoView({ block: 'center', behavior: jump || matchMedia('(prefers-reduced-motion:reduce)').matches ? 'instant' : 'smooth' })
  }
  const timer = setInterval(() => {
    if (box.isConnected) shown = true
    else if (shown) return clearInterval(timer)
    if (S.item?.uri !== track?.uri) show()
    else if (lines.length && !document.hidden) follow()
  }, 100)
  show()
  return [box]
}

// Interface sounds, made on the spot. No recordings: each pack is a few notes [wave, from Hz, to Hz, start s, length s, loudness].
const PACKS = {
  soft: { click: [['sine', 520, 430, 0, .05, .5]], page: [['sine', 330, 440, 0, .12, .4]], play: [['sine', 440, 440, 0, .1, .5], ['sine', 660, 660, .07, .16, .5]], like: [['sine', 660, 880, 0, .18, .5]], toggle: [['sine', 400, 560, 0, .07, .5]], message: [['sine', 590, 590, 0, .16, .4]], start: [['sine', 330, 330, 0, .3, .4], ['sine', 495, 495, .12, .5, .4]] },
  neon: { click: [['sawtooth', 1400, 180, 0, .06, .3]], page: [['sawtooth', 120, 900, 0, .16, .25], ['square', 60, 60, 0, .1, .2]], play: [['sawtooth', 90, 360, 0, .25, .4], ['square', 720, 720, .16, .1, .15]], like: [['square', 880, 1760, 0, .12, .2], ['sawtooth', 440, 880, .06, .16, .2]], toggle: [['square', 300, 900, 0, .05, .25]], message: [['square', 1200, 1200, 0, .04, .2], ['square', 1200, 1200, .08, .04, .2]], start: [['sawtooth', 55, 220, 0, .8, .4], ['sawtooth', 82, 330, .1, .8, .3], ['square', 880, 1760, .7, .12, .12]] },
  idol: { click: [['triangle', 1047, 1319, 0, .06, .5]], page: [['triangle', 784, 784, 0, .07, .4], ['triangle', 1175, 1175, .06, .1, .4]], play: [['triangle', 1047, 1047, 0, .08, .5], ['triangle', 1319, 1319, .07, .08, .5], ['triangle', 1568, 1568, .14, .2, .5]], like: [['triangle', 1319, 1319, 0, .07, .5], ['triangle', 2093, 2093, .07, .25, .5], ['sine', 4186, 4186, .1, .25, .15]], toggle: [['triangle', 880, 1760, 0, .08, .4]], message: [['sine', 1568, 1568, 0, .12, .4], ['sine', 2093, 2093, .1, .2, .4]], start: [['triangle', 784, 784, 0, .12, .4], ['triangle', 988, 988, .11, .12, .4], ['triangle', 1175, 1175, .22, .12, .4], ['triangle', 1568, 1568, .33, .5, .5], ['sine', 3136, 3136, .4, .5, .12]] },
  retro: { click: [['square', 1000, 1000, 0, .015, .3]], page: [['square', 660, 660, 0, .03, .25]], play: [['square', 523, 523, 0, .07, .25], ['square', 784, 784, .08, .1, .25]], like: [['square', 988, 988, 0, .07, .25], ['square', 1319, 1319, .07, .22, .25]], toggle: [['square', 440, 440, 0, .04, .25]], message: [['triangle', 700, 700, 0, .3, .6], ['triangle', 933, 933, 0, .3, .3]], start: [['triangle', 262, 262, 0, 1.2, .3], ['triangle', 392, 392, .15, 1.1, .3], ['triangle', 523, 523, .3, 1, .3], ['triangle', 659, 659, .5, 1.1, .35]] },
}
export const EVENTS = { click: 'Click', toggle: 'Switch', page: 'Change page', play: 'Play', like: 'Save a song', message: 'Message', start: 'Kaiku starts' }

let ctx, rest, pack = 'off', loud = .5, own = {}
export function setSounds(name, volume) { pack = name; loud = volume / 100 }
/** `files` holds the theme's own sounds by event. */
export async function ownSounds(files) {
  own = {}
  for (const k in EVENTS) if (files[k]) own[k] = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await files[k].arrayBuffer()).catch(() => null)
}
export function sound(event) {
  if (pack === 'off' || !loud || !(own[event] || PACKS[pack]?.[event])) return
  ctx ??= new AudioContext()
  // An idle audio thread still costs power.
  clearTimeout(rest); rest = setTimeout(() => ctx.suspend(), 6000)
  if (ctx.state !== 'running') ctx.resume()
  const at = ctx.currentTime + .005, out = ctx.createGain()
  out.gain.value = loud * loud; out.connect(ctx.destination)
  if (own[event]) { const s = ctx.createBufferSource(); s.buffer = own[event]; s.connect(out); s.start(at, 0, 5); return }
  for (const [type, from, to, start, length, level] of PACKS[pack][event]) {
    const o = ctx.createOscillator(), g = ctx.createGain(), t = at + start
    o.type = type
    o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + length)
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(level * .5, t + .004); g.gain.exponentialRampToValueAtTime(.0005, t + length)
    o.connect(g).connect(out); o.start(t); o.stop(t + length)
  }
}
document.addEventListener('click', e => {
  const b = e.target.closest?.('button, a[href], .item, input[type=checkbox]')
  if (!b) return
  sound(b.matches('input') ? 'toggle' : b.matches('#play, .go, .num') ? 'play' : b.matches('#like, [aria-label=Save]') ? 'like' : b.matches('a') ? 'page' : 'click')
}, true)
addEventListener('toast', () => sound('message'))

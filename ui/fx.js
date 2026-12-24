// Moving backgrounds and click bursts. Drawn behind the app, 20 times a second, or 5 while you use another app.
import { $ } from './core.js'

const rnd = (a, b) => a + Math.random() * (b - a)
const SHAPES = { petals: '❀✿', hearts: '♥♡', notes: '♪♫♩♬', stars: '✦✧⋆', snow: '•', bubbles: '○', code: 'アイウエオカキクケコサシスセソタチツテト0123456789' }
const DOWN = { petals: 1, snow: 1, hearts: -1, notes: -1, bubbles: -1, stars: 0 }
const canvas = $('#fx'), g = canvas.getContext('2d')
let kind = 'none', amount = 40, speed = 1, colors = ['#fff', '#fff'], bits = [], timer, turn = 0, skipped = 0
const still = matchMedia('(prefers-reduced-motion:reduce)')

const make = y => ({ x: rnd(0, canvas.width), y: y ?? rnd(0, canvas.height), s: rnd(10, 30), v: rnd(.4, 1.3), w: rnd(0, 6.3), c: Math.random() < .5 ? 0 : 1, t: [...SHAPES[kind] ?? ' '][Math.floor(Math.random() * [...SHAPES[kind] ?? ' '].length)] })
function frame() {
  if (document.hidden || !document.hasFocus() && ++skipped % 4) return
  const { width: W, height: H } = canvas
  turn += speed
  if (kind === 'code') { g.fillStyle = '#0002'; g.globalCompositeOperation = 'destination-out'; g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'source-over' } else g.clearRect(0, 0, W, H)
  if (kind === 'grid') {
    // A floor running towards you.
    const top = H * .55
    g.strokeStyle = colors[0]; g.lineWidth = 1.5
    for (let i = 0; i < 16; i++) { const z = ((i + turn * .02) % 16) / 16; g.globalAlpha = z; g.beginPath(); g.moveTo(0, top + (H - top) * z ** 2.4); g.lineTo(W, top + (H - top) * z ** 2.4); g.stroke() }
    g.strokeStyle = colors[1]; g.globalAlpha = .35
    g.beginPath(); for (let i = -20; i <= 20; i++) { g.moveTo(W / 2 + i * 26, top); g.lineTo(W / 2 + i * W * .11, H) } g.stroke()
    return
  }
  if (kind === 'rain') {
    g.lineWidth = 1.3; g.globalAlpha = .5
    for (const b of bits) { g.strokeStyle = colors[b.c]; g.beginPath(); g.moveTo(b.x, b.y); g.lineTo(b.x - 3, b.y + b.s * 1.4); g.stroke(); b.y += 16 * b.v * speed; b.x -= 2 * speed; if (b.y > H) Object.assign(b, make(-40)) }
    return
  }
  g.textAlign = 'center'
  for (const b of bits) {
    g.fillStyle = colors[b.c]
    if (kind === 'code') { g.font = '16px monospace'; g.globalAlpha = .8; g.fillText([...SHAPES.code][Math.floor(Math.random() * 30)], Math.round(b.x / 18) * 18, b.y); b.y += 18 * Math.min(1, b.v * speed); if (b.y > H) Object.assign(b, make(rnd(-200, 0))); continue }
    b.w += .03 * speed
    g.globalAlpha = kind === 'stars' ? .25 + .55 * Math.abs(Math.sin(b.w)) : .55
    g.save(); g.translate(b.x + Math.sin(b.w) * 14, b.y)
    if (kind === 'petals') g.rotate(Math.sin(b.w) * .9)
    g.font = `${b.s}px "Segoe UI Symbol",sans-serif`; g.fillText(b.t, 0, 0); g.restore()
    const d = DOWN[kind] ?? 0
    b.y += d * b.v * 1.6 * speed
    if (d > 0 && b.y > H + 30) Object.assign(b, make(-30)); else if (d < 0 && b.y < -30) Object.assign(b, make(H + 30))
  }
}
function fit() { canvas.width = innerWidth; canvas.height = innerHeight; bits = kind === 'none' || kind === 'grid' ? [] : Array.from({ length: kind === 'code' ? Math.ceil(innerWidth / 18 * amount / 60) : amount }, () => make()) }
export function setFx(p) {
  const on = p.fx !== 'none' && !p.lite && !still.matches
  speed = p.fxspeed / 33; colors = [p.accent, p.accent2]
  if (kind !== p.fx || amount !== p.fxcount) { kind = p.fx; amount = p.fxcount; fit() }
  canvas.hidden = !on
  document.documentElement.classList.toggle('moving', on)
  clearInterval(timer); timer = on ? setInterval(() => requestAnimationFrame(frame), 50) : 0
}
addEventListener('resize', () => timer && fit())

export function burst(x, y, shape, tint) {
  if (still.matches) return
  const signs = [...SHAPES[shape] ?? '✦']
  for (let i = 0; i < 9; i++) {
    const e = document.createElement('i'), a = i / 9 * 6.3 + rnd(-.3, .3), d = rnd(30, 75)
    e.className = 'spark'; e.textContent = signs[i % signs.length]
    Object.assign(e.style, { left: x + 'px', top: y + 'px', color: tint[i % 2] })
    // An open dialog covers everything outside it.
    ;($('#dlg').open ? $('#dlg') : document.body).append(e)
    e.animate([{ transform: 'translate(-50%,-50%) scale(.3)', opacity: 1 }, { transform: `translate(calc(-50% + ${Math.cos(a) * d}px),calc(-50% + ${Math.sin(a) * d + 18}px)) scale(1) rotate(${rnd(-160, 160)}deg)`, opacity: 0 }], { duration: rnd(450, 800), easing: 'cubic-bezier(.1,.7,.4,1)' }).onfinish = () => e.remove()
  }
}

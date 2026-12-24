// Aurora: slow light in the playing cover's colours, swelling with the bass. Drawn small and stretched, so it's soft without a blur.
import { $, invoke } from './core.js'

const SHADER = `precision highp float;
uniform vec2 size; uniform float t, bass, high; uniform vec3 a, b, c, wave; uniform vec2 mouse; uniform vec4 sun;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y); }
float cloud(vec2 p) { float v = 0., k = .5; for (int i = 0; i < 4; i++) { v += k * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; k *= .5; } return v; }
void main() {
  vec2 p = gl_FragCoord.xy / size.y * 1.25;
  vec2 q = vec2(cloud(p + t * .05), cloud(p + vec2(5.2, 1.3) - t * .04));
  vec2 r = vec2(cloud(p + 2.6 * q + vec2(1.7, 9.2) + t * .06), cloud(p + 2.6 * q + vec2(8.3, 2.8) - t * .05));
  float f = cloud(p + 2.4 * r);
  vec3 col = mix(mix(a, b, smoothstep(.3, .65, q.x)), c, smoothstep(.4, .7, r.y));
  float fold = smoothstep(.3, .75, f);
  col *= .1 + fold * (.85 + bass * .7);
  col += mix(b, vec3(1), .35) * exp(-abs(f - .52) * 26.) * (.16 + high * .3) * smoothstep(.35, .6, r.x);
  // The time of day: how bright the light is, and what glows at the horizon.
  col = col * sun.a + sun.rgb * smoothstep(1.05, 0., p.y + (q.x - .5) * .6) * (.3 + fold * .55);
  // Light under the mouse, and a ring that runs out from a click or a new song.
  float near = length(p - mouse);
  col += mix(a, b, q.y) * exp(-near * near * 9.) * (.25 + fold * .5);
  float ring = (length(p - wave.xy) - wave.z * 2.6) * 7.;
  col += mix(c, vec3(1), .45) * exp(-ring * ring) * max(0., 1. - wave.z) * (.3 + fold);
  gl_FragColor = vec4(col + (hash(gl_FragCoord.xy + t) - .5) / 90., 1);
}`
let gl, put, timer, n = 0, clock = 0, top = -60, music = [0, 0], now = [0, 0], colors = [], wanted = [], last = 0, song
const spot = [-9, -9], aim = [-9, -9], wave = [0, 0, 1]
const canvas = document.createElement('canvas')
canvas.id = 'sky'; canvas.ariaHidden = 'true'; canvas.hidden = true
$('#glow').after(canvas)

function start() {
  gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' })
  if (!gl) return false
  const prog = gl.createProgram()
  for (const [type, text] of [[gl.VERTEX_SHADER, 'attribute vec2 p; void main() { gl_Position = vec4(p, 0, 1); }'], [gl.FRAGMENT_SHADER, SHADER]]) { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(prog, s) }
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return gl = false
  gl.useProgram(prog)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  // Looked up once: asking makes the page wait for the graphics card.
  const spots = Object.fromEntries(['size', 't', 'bass', 'high', 'a', 'b', 'c', 'wave', 'mouse', 'sun'].map(k => [k, gl.getUniformLocation(prog, k)]))
  put = (name, ...v) => gl[`uniform${v.length}f`](spots[name], ...v)
  return true
}
// Hour, then the horizon's color and the brightness: night, sunrise, midday, sunset, night.
const DAY = [[0, .02, .03, .12, .8], [5, .05, .04, .14, .82], [7, .6, .3, .12, 1.05], [10, .3, .24, .14, 1.15], [16, .3, .2, .12, 1.12], [19, .62, .2, .16, 1.02], [21.5, .1, .05, .2, .86], [24, .02, .03, .12, .8]]
function sun() {
  const d = new Date(), h = d.getHours() + d.getMinutes() / 60, i = DAY.findIndex(x => x[0] > h), from = DAY[i - 1], to = DAY[i], k = (h - from[0]) / (to[0] - from[0])
  return from.slice(1).map((v, j) => v + (to[j + 1] - v) * k)
}
/** Real levels, only there while the equalizer is on. Without them the light just drifts. */
async function hear() {
  const l = await invoke('eq_levels').catch(() => null)
  if (!l) return
  top = Math.max(top - .15, -60, ...l)
  const part = (from, to) => Math.max(0, Math.min(1, (Math.max(...l.slice(from, to)) - top + 24) / 24))
  music = [part(0, 3) ** 2, part(6, 10) ** 2]
}
function frame() {
  // 30 times a second, or 5 while another app is in front.
  if (document.hidden || n++ % (document.hasFocus() ? 1 : 6)) return
  const going = document.body.classList.contains('going'), time = performance.now(), step = Math.min(time - last, 200) / 33 // a late frame moves further, so nothing stutters
  last = time
  if (going && $('#equalizer').classList.contains('on')) { if (n % 2) hear() } else music = [0, 0]
  now = now.map((v, i) => v + (music[i] - v) * (music[i] > v ? .5 : .12))
  clock += ((going ? .05 : .015) + now[0] * .06) * step
  wave[2] = Math.min(1, wave[2] + .024 * step)
  spot.forEach((v, i) => { spot[i] = v + (aim[i] - v) * Math.min(1, .14 * step) })
  if (now[0] > .02 || $('#art').style.scale) $('#art').style.scale = now[0] > .02 ? 1 + now[0] * .035 : ''
  if (n % 15 === 1 || !colors.length) {
    const s = getComputedStyle($(document.body.classList.contains('zen') ? '#glow' : '#page')) // a page with a cover has its own colors
    put('sun', ...sun())
    wanted = ['--glow', '--glow2', '--glow3'].map(k => s.getPropertyValue(k).match(/[\d.]+/g).slice(0, 3).map(v => v / 255))
    if (!colors.length) colors = wanted
  }
  colors = colors.map((c, i) => c.map((v, j) => v + (wanted[i][j] - v) * .06))
  put('t', clock); put('bass', now[0]); put('high', now[1]); put('wave', ...wave); put('mouse', ...spot); ['a', 'b', 'c'].forEach((k, i) => put(k, ...colors[i]))
  gl.drawArrays(gl.TRIANGLES, 0, 3)
}
function fit() {
  canvas.width = innerWidth / 6; canvas.height = innerHeight / 6
  gl.viewport(0, 0, canvas.width, canvas.height); put('size', canvas.width, canvas.height); n = 0; frame()
}
addEventListener('resize', () => timer && fit())
const at = (x, y) => [x / innerHeight * 1.25, (1 - y / innerHeight) * 1.25]
const ripple = (x, y) => { if (wave[2] > .25) [wave[0], wave[1], wave[2]] = [...at(x, y), 0] }
addEventListener('pointermove', e => { [aim[0], aim[1]] = at(e.clientX, e.clientY); if (spot[0] < -8) [spot[0], spot[1]] = aim })
addEventListener('pointerdown', e => ripple(e.clientX, e.clientY))
// Every new song sends a ring out of its cover. The title is drawn by the time the microtask runs.
addEventListener('playing', () => queueMicrotask(() => {
  const t = $('#title').textContent
  if (t === song) return
  song = t
  const r = $('#thumb').getBoundingClientRect(); ripple(r.x + r.width / 2, r.y + r.height / 2)
}))
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); setSky(false); gl = null })
canvas.addEventListener('webglcontextrestored', () => { if (document.documentElement.dataset.back === 'aurora') setSky(true) })
/** True while it draws. The still glow behind it shows when it can't. */
export function setSky(on) {
  on = !!on && (gl ? true : gl !== false && start())
  if (on !== !!timer) { clearInterval(timer); timer = on ? setInterval(() => requestAnimationFrame(frame), 33) : 0; canvas.hidden = !on; on ? fit() : $('#art').style.scale = '' }
  return on
}

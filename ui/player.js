// Playback state and controls. Soloist pushes events when this computer plays; other devices are polled.
import { ambient } from './glass.js'
import { $, h, icon, toast, act, api, invoke, listen, norm, pic, pick, time, menu, under, hrefOf, write } from './core.js'

export const S = { item: null, context: null, playing: false, pos: 0, at: 0, speed: 0, volume: 50, shuffle: false, repeat: 'off', device: null, local: false, queue: [], quality: null, liked: false }
export const engine = { state: 'stopped', message: '', paired: false, name: 'Kaiku' }
const changed = () => dispatchEvent(new Event('playing'))
export const position = () => Math.min(S.item?.dur || 0, S.pos + (Date.now() - S.at) * S.speed)
const send = cmd => invoke('player_send', { cmd })

let dragging = false, sleepTimer, sleepAtEnd = false

function setItem(item) {
  const same = item?.uri === S.item?.uri
  S.item = item
  if (same) return
  if (sleepAtEnd && item) { sleepAtEnd = false; act(pause)(); toast('Sleep timer: paused') }
  S.liked = false
  if (item?.uri) api('GET', `/me/library/contains?uris=${encodeURIComponent(item.uri)}`).then(r => { if (S.item?.uri === item.uri) { S.liked = r[0]; draw() } }, () => {})
}
function setPos(p) { S.pos = p.position_ms; S.at = p.timestamp_ms; S.speed = p.speed }

export async function startEngine(fresh = false) { await invoke('player_start', { fresh }) }
export const expired = () => /expired/.test(engine.message)
let tries = 0, again, calm, renewed
/** The player quit by itself: renew an expired one, restart a crashed one. True when there's something left to try. */
function recover(ran) {
  const start = (ms, fresh) => { again = setTimeout(() => startEngine(fresh).catch(e => { engine.message = String(e?.message ?? e); toast(engine.message); changed() }), ms) }
  if (expired()) return !renewed && (renewed = true, start(0, true), true)
  return (ran || tries > 0) && tries < 3 && (start([2, 10, 30][tries++] * 1000), true)
}

listen('player', ({ payload: e }) => {
  switch (e.type) {
    case 'engine':
      const ran = engine.state === 'running'
      engine.state = e.state
      engine.message = e.message ?? ''
      clearTimeout(again); clearTimeout(calm)
      if (e.state === 'running') calm = setTimeout(() => { tries = 0 }, 60e3)
      if (e.state !== 'running') { engine.paired = false; if (S.local) { S.local = false; S.playing = false; S.speed = 0 } }
      if (e.message) { const more = recover(ran); if (!$('#dlg').open) toast(!more ? e.message : expired() ? 'Renewing the player…' : 'The player stopped. Restarting it…') }
      break
    case 'download': engine.message = `Downloading the player, ${Math.round(e.received / e.total * 100) || 0}%`; break
    case 'auth_state':
      engine.paired = e.logged_in
      engine.name = e.device_name
      S.local = e.logged_in && e.is_active
      if (S.local) { send({ command: 'get_state' }); send({ command: 'get_queue' }) }
      break
    case 'device_changed':
      S.local = e.is_active
      if (!e.is_active) poll()
      break
    case 'playback_state':
      S.local = e.is_active
      if (!e.is_active) break
      setItem(e.item?.uri ? norm(e.item) : null)
      setPos(e.position)
      Object.assign(S, { playing: e.status === 'playing' || e.status === 'buffering', context: e.context?.uri, volume: e.volume, shuffle: e.options.shuffle, repeat: e.options.repeat, quality: e.audio_quality, device: engine.name })
      break
    case 'track_changed': if (S.local) setItem(norm(e.item)); break
    case 'playback_changed': if (S.local) S.playing = e.status === 'playing' || e.status === 'buffering'; break
    case 'position_sync': if (S.local) setPos(e.position); break
    case 'volume_changed': if (S.local) S.volume = e.volume; break
    case 'context_changed': if (S.local) S.context = e.context?.uri; break
    case 'options_changed': if (S.local) { S.shuffle = e.options.shuffle; S.repeat = e.options.repeat } break
    case 'queue_changed': if (S.local) S.queue = e.upcoming.map(q => ({ ...norm(q.item), source: q.source })); break
    case 'error': toast(e.message); break
    default: return
  }
  changed()
})

// ---- other devices
let polling
export async function poll() {
  clearTimeout(polling)
  if (!S.local && !document.hidden && signedIn) {
    try {
      const p = await api('GET', '/me/player?additional_types=track,episode')
      if (!S.local) {
        const before = S.item?.uri
        if (p?.device) {
          setItem(p.item ? norm(p.item) : null)
          Object.assign(S, { playing: p.is_playing, context: p.context?.uri, volume: p.device.volume_percent ?? S.volume, shuffle: p.shuffle_state, repeat: p.repeat_state, device: p.device.name, quality: null, pos: p.progress_ms ?? 0, at: Date.now(), speed: p.is_playing ? 1 : 0 })
        } else Object.assign(S, { playing: false, speed: 0, device: null })
        changed()
        if (S.item && S.item.uri !== before) loadQueue().then(changed, () => {})
      }
    } catch { /* the next poll retries; user actions report their own errors */ }
  }
  // Slow on purpose: request quota is limited. The position is estimated between polls.
  polling = setTimeout(poll, S.playing ? 10e3 : 30e3)
}
let signedIn = false
export function setSignedIn(v) { signedIn = v; if (v) poll() }
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll() })

export async function loadQueue() {
  if (S.local) return send({ command: 'get_queue' })
  const q = await api('GET', '/me/player/queue')
  S.queue = q.queue.map(norm)
}

export const devices = async () => (await api('GET', '/me/player/devices')).devices

/** '' when a device is already active, else a query naming the best one. */
async function target(sep = '?') {
  if (S.local || S.device) return ''
  const all = await devices()
  const d = all.find(d => d.is_active) ?? all.find(d => d.name === engine.name) ?? (engine.paired ? null : all.find(d => !d.is_restricted))
  // Soloist can drop off the Web API's list while idle; activating brings it back.
  if (!d && engine.paired) { await send({ command: 'activate' }); return '' }
  if (!d) throw new Error(engine.state === 'running' && !engine.paired ? 'Finish setup first: Settings, Sound on this computer.' : 'No playback device. Set one up in Settings, or open Spotify on another device.')
  return `${sep}device_id=${d.id}`
}
const soon = () => { if (!S.local) setTimeout(poll, 600) }

/** play({context, offset}) for albums and playlists; play({uris}) for loose tracks. */
export async function play({ context, offset, uris, shuffle }) {
  const to = await target()
  if (shuffle != null) await api('PUT', `/me/player/shuffle?state=${shuffle}${to.replace('?', '&')}`).catch(() => {})
  await api('PUT', `/me/player/play${to}`, context ? { context_uri: context, ...offset && { offset } } : { uris: uris.slice(0, 100) })
  soon()
}
export async function queueAdd(uri) {
  await api('POST', `/me/player/queue?uri=${encodeURIComponent(uri)}${await target('&')}`)
  toast('Added to queue')
  setTimeout(() => loadQueue().then(changed, () => {}), 600)
}
export async function pause() { S.local ? await send({ command: 'pause' }) : await api('PUT', '/me/player/pause'); soon() }
export async function toggle() {
  if (S.playing) await pause()
  else { S.local ? await send({ command: 'play' }) : await api('PUT', `/me/player/play${await target()}`); soon() }
}
export async function skip(dir) { S.local ? await send({ command: `skip_${dir}` }) : await api('POST', `/me/player/${dir === 'next' ? 'next' : 'previous'}`); soon() }
export async function seek(ms) {
  ms = Math.max(0, Math.round(ms))
  S.pos = ms; S.at = Date.now()
  S.local ? await send({ command: 'seek', position_ms: ms }) : await api('PUT', `/me/player/seek?position_ms=${ms}`)
  soon()
}
export async function volume(v) {
  S.volume = v = Math.max(0, Math.min(100, Math.round(v)))
  draw()
  S.local ? await send({ command: 'set_volume', volume: v }) : await api('PUT', `/me/player/volume?volume_percent=${v}`)
}
async function shuffle() {
  const on = !S.shuffle
  S.local ? await send({ command: 'set_shuffle', enabled: on }) : await api('PUT', `/me/player/shuffle?state=${on}`)
  soon()
}
async function repeat() {
  const mode = { off: 'context', context: 'track', track: 'off' }[S.repeat]
  if (S.local) {
    const ctx = { command: 'set_repeat_context', enabled: mode === 'context' }, one = { command: 'set_repeat_track', enabled: mode === 'track' }
    for (const c of mode === 'track' ? [ctx, one] : [one, ctx]) await send(c)
  } else await api('PUT', `/me/player/repeat?state=${mode}`)
  soon()
}
export async function like() {
  if (!S.item) return
  const { uri } = S.item
  await write(S.liked ? 'DELETE' : 'PUT', `/me/library?uris=${encodeURIComponent(uri)}`)
  S.liked = !S.liked
  toast(S.liked ? 'Saved to your library' : 'Removed from your library')
  draw()
}
let loud = 50
export const mute = () => { if (S.volume) { loud = S.volume; return volume(0) } return volume(loud) }

async function pickDevice(e) {
  const at = under(e.currentTarget)
  const all = await devices()
  menu(at[0], at[1], [
    ...all.map(d => [`${d.is_active ? '● ' : ''}${d.name}`, async () => {
      await api('PUT', '/me/player', { device_ids: [d.id], play: S.playing })
      S.device = d.name
      changed(); soon()
    }]),
    all.length && '-',
    ['Set up this computer…', () => dispatchEvent(new Event('setup'))],
  ])
}
function sleep(e) {
  const set = (label, ms) => [label, () => { clearTimeout(sleepTimer); sleepAtEnd = !ms; if (ms) sleepTimer = setTimeout(() => { $('#sleep').classList.remove('on'); act(pause)() }, ms); $('#sleep').classList.add('on'); toast(`Pausing: ${label.toLowerCase()}`) }]
  menu(...under(e.currentTarget), [...[15, 30, 45, 60].map(m => set(`In ${m} minutes`, m * 60e3)), set('After this track'), '-', ['Turn off', () => { clearTimeout(sleepTimer); sleepAtEnd = false; $('#sleep').classList.remove('on') }]])
}

// ---- deck
const put = (id, name, fill, on) => { const b = $(id); b.replaceChildren(icon(name, fill)); b.classList.toggle('on', !!on) }
let art
export function draw() {
  const t = S.item
  $('#title').textContent = t?.name ?? 'Nothing playing'
  t?.album?.uri ? $('#title').href = hrefOf(t.album.uri) : $('#title').removeAttribute('href')
  $('#by').replaceChildren(...t ? (t.artists.length ? t.artists : t.album ? [t.album] : []).flatMap((a, i) => [i ? ', ' : '', h('a', { href: hrefOf(a.uri) }, a.name)]) : ['Pick something to start'])
  const src = pick(t?.images, 600)
  if (src !== art || !$('#art').firstChild) { art = src; $('#art').replaceChildren(src ? h('img', { src, alt: '' }) : icon('note')); $('#thumb').replaceChildren(pic(t?.images, 60)); ambient(pick(t?.images, 60)) }
  $('#big').replaceChildren(h('b', null, t?.name ?? 'Nothing playing'), h('p', null, t?.artists.map(a => a.name).join(', ') || t?.album?.name || ''))
  document.title = t && S.playing ? `${t.name} · Kaiku` : 'Kaiku'
  const q = S.quality
  $('#quality').textContent = S.local && q && q.tier !== 'unknown' ? { low: 'Low', normal: 'Normal', high: 'High', very_high: 'Very high', lossless: `Lossless${q.source_bit_depth ? ` ${q.source_bit_depth}-bit` : ''}` }[q.tier] ?? '' : ''
  put('#play', S.playing ? 'pause' : 'play', true); $('#play').ariaLabel = S.playing ? 'Pause' : 'Play'
  put('#shuffle', 'shuffle', false, S.shuffle); $('#shuffle').ariaPressed = S.shuffle
  put('#repeat', S.repeat === 'track' ? 'one' : 'repeat', false, S.repeat !== 'off'); $('#repeat').ariaLabel = `Repeat: ${S.repeat}`
  put('#like', 'heart', S.liked, S.liked); $('#like').hidden = !t; $('#like').ariaPressed = S.liked
  put('#mute', S.volume ? 'vol' : 'mute')
  if (document.activeElement !== $('#vol') || !$('#vol').matches(':active')) $('#vol').value = S.volume
  $('#seek').max = t?.dur || 1
  $('#seek').disabled = !t
  $('#dur').textContent = time(t?.dur)
  $('#device').replaceChildren(icon('device'), h('span', null, S.local ? 'This computer' : S.device ?? 'Choose a device'))
  $('#upnext div').replaceChildren(...S.queue.slice(0, 8).map(q => h('.small.track', { onclick: act(() => play({ uris: [q.uri] })) }, pic(q.images, 40), h('.cell', null, h('.name', null, q.name), h('p', null, q.artists.map(a => a.name).join(', '))))))
  tick()
}
const fill = r => r.style.setProperty('--fill', r.value / r.max * 100 + '%')
function tick() {
  if (dragging) return
  $('#seek').value = position()
  fill($('#seek')); fill($('#vol'))
  $('#pos').textContent = time(position())
}
setInterval(() => { if (!document.hidden && S.playing) tick() }, 500)
addEventListener('playing', draw)

put('#prev', 'prev', true); put('#next', 'next', true); put('#sleep', 'moon'); put('#mini', 'mini'); put('#view', 'panel')
$('#play').onclick = act(toggle)
$('#next').onclick = act(() => skip('next'))
$('#prev').onclick = act(() => skip('prev'))
$('#shuffle').onclick = act(shuffle)
$('#repeat').onclick = act(repeat)
$('#like').onclick = act(like)
$('#mute').onclick = act(mute)
$('#device').onclick = act(pickDevice)
$('#sleep').onclick = sleep
$('#mini').onclick = act(() => invoke('mini', { on: innerWidth > 760 }))
$('#vol').oninput = () => fill($('#vol'))
$('#seek').oninput = () => { dragging = true; fill($('#seek')); $('#pos').textContent = time(+$('#seek').value) }
$('#seek').onchange = act(async () => { dragging = false; await seek(+$('#seek').value) })
$('#vol').onwheel = act(e => { e.preventDefault(); return volume(S.volume - Math.sign(e.deltaY) * 4) })
$('#vol').onchange = act(() => volume(+$('#vol').value))
listen('media', ({ payload: k }) => act(() => k === 'MediaPlayPause' ? toggle() : skip(k === 'MediaTrackNext' ? 'next' : 'prev'))())
draw()

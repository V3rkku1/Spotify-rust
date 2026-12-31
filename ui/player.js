// Playback state and controls. Soloist pushes events when this computer plays; other devices are polled.
import { ambient } from './glass.js'
import { $, h, icon, toast, act, api, invoke, listen, norm, pic, pick, time, menu, under, hrefOf, write, throttle } from './core.js'

export const S = { item: null, context: null, playing: false, pos: 0, at: 0, speed: 0, volume: 50, shuffle: false, repeat: 'off', device: null, local: false, queue: [], quality: null, liked: false, awake: false }
export const engine = { state: 'stopped', message: '', paired: false, name: 'Kaiku' }
const changed = () => dispatchEvent(new Event('playing'))
export const position = () => Math.min(S.item?.dur || 0, S.pos + (Date.now() - S.at) * S.speed)
const send = cmd => invoke('player_send', { cmd })

let dragging = false, sleepTimer, sleepAtEnd = false

function setItem(item) {
  const same = item?.uri === S.item?.uri
  S.item = item
  if (same) return
  if (sleepAtEnd && item) { sleepAtEnd = false; $('#sleep').classList.remove('on'); act(pause)(); toast('Sleep timer: paused') }
  S.liked = false
  if (item?.uri) api('GET', `/me/library/contains?uris=${encodeURIComponent(item.uri)}`).then(r => { if (S.item?.uri === item.uri) { S.liked = r[0]; draw() } }, () => {})
}
function setPos(p) { S.pos = p.position_ms; S.at = p.timestamp_ms; S.speed = p.speed }

let launching = false
export async function startEngine(fresh = false) {
  clearTimeout(again); launching = true; engine.message = ''; changed()
  try {
    await heard // at launch the answer is what the player already said
    await invoke('player_start', { fresh })
    // The old player's goodbye may arrive before the new one's first event.
    if (engine.state === 'stopped' && !engine.message) engine.state = 'starting'
  } finally { launching = false; changed() }
}
/** The player needs a few seconds after Kaiku opens. True while it's worth waiting for. */
const coming = () => !engine.paired && (launching || engine.state === 'starting' || engine.state === 'running' && !!(localStorage.paired ?? localStorage.setup))
export const until = (ok, ms) => new Promise(done => {
  const end = v => { removeEventListener('playing', check); clearTimeout(timer); done(v) }, check = () => { if (ok()) end(true) }
  const timer = setTimeout(() => end(false), ms)
  addEventListener('playing', check); check()
})
export const expired = () => /expired/.test(engine.message)
let tries = 0, again, calm, renewed
let cut // the player went away in the middle of a song
/** The player quit by itself: renew an expired one, restart a crashed one. True when there's something left to try. */
function recover(ran) {
  const start = (ms, fresh) => { again = setTimeout(() => startEngine(fresh).catch(e => { engine.message = String(e?.message ?? e); toast(engine.message); changed() }), ms) }
  if (expired()) return !renewed && (renewed = true, start(0, true), true)
  return (ran || tries > 0) && tries < 3 && (start([2, 10, 30][tries++] * 1000), true)
}

const heard = listen('player', ({ payload: e }) => {
  switch (e.type) {
    case 'engine':
      const ran = engine.state === 'running'
      engine.state = e.state
      engine.message = e.message ?? ''
      clearTimeout(again); clearTimeout(calm)
      if (e.state === 'running') { restore = true; calm = setTimeout(() => { tries = 0 }, 60e3) }
      if (e.state !== 'running') { engine.paired = false; if (S.local) { cut = S.playing && { at: Date.now(), asked }; Object.assign(S, { pos: position(), at: Date.now(), local: false, playing: false, speed: 0, device: null }) } }
      if (e.message) { const more = recover(ran); if (!$('#dlg').open) toast(!more ? e.message : expired() ? 'Renewing the player…' : 'The player stopped. Restarting it…') }
      break
    case 'download': engine.message = `Downloading the player, ${Math.round(e.received / e.total * 100) || 0}%`; break
    case 'auth_state':
      engine.paired = e.logged_in
      if (e.logged_in) localStorage.paired = 1
      engine.name = e.device_name
      S.local = e.logged_in && e.is_active
      if (S.local) { send({ command: 'get_state' }); send({ command: 'get_queue' }) }
      // Go on after a restart, unless something else was started or it took too long to still be expected.
      if (e.logged_in && cut) { const { at, asked: then } = cut; cut = null; if (idle() && !S.playing && asked === then && Date.now() - at < 60e3) act(toggle)() }
      break
    case 'device_changed':
      S.local = e.is_active
      if (!e.is_active) poll()
      break
    case 'playback_state':
      S.local = e.is_active
      if (!e.is_active) break
      if (restore && mine != null && e.volume !== mine) volume(mine)
      restore = false
      setItem(e.item?.uri ? norm(e.item) : null)
      setPos(e.position)
      source = e.context
      Object.assign(S, { playing: e.status === 'playing' || e.status === 'buffering', context: e.context?.uri, volume: settled() ? e.volume : S.volume, shuffle: e.options.shuffle, repeat: e.options.repeat, quality: e.audio_quality, device: engine.name })
      break
    case 'track_changed': if (S.local) setItem(norm(e.item)); break
    case 'playback_changed': if (S.local) S.playing = e.status === 'playing' || e.status === 'buffering'; break
    case 'position_sync': if (S.local) setPos(e.position); break
    case 'volume_changed': if (S.local && settled()) S.volume = e.volume; break
    case 'context_changed': if (S.local) { source = e.context; S.context = e.context?.uri } break
    case 'options_changed': if (S.local) { S.shuffle = e.options.shuffle; S.repeat = e.options.repeat } break
    case 'queue_changed': if (S.local) takeQueue(e.upcoming.map(q => ({ ...norm(q.item), source: q.source }))); break
    case 'error': toast(e.message); break
    default: return
  }
  changed()
})

/** Soloist announces only the next ten songs. The rest of what was known stays until the whole queue, asked for here, arrives. */
let whole
function takeQueue(q) {
  if (goesOn(q)) after = []
  if (!S.local || q.length !== 10) return void (S.queue = [...q, ...after])
  const last = S.queue.findIndex(t => t.uri === q[9].uri), ten = q.map(t => t.uri).join()
  S.queue = [...q, ...last < 0 ? [] : S.queue.slice(last + 1)]
  if (whole !== ten) { whole = ten; send({ command: 'get_queue' }).catch(() => {}) }
}

/** Similar songs for when Spotify adds none. Each joins its queue only near the end of the song before: a new list would start that song over, and a long queue would outlive a change of mind. */
let after = [], fed
/** Whether Spotify has something of its own to play next, not only what was added here. */
export const goesOn = (q = S.queue) => q.some(t => t.source !== 'queue' && t.uri !== S.item?.uri && t.uri !== fed && !after.includes(t))
export function goOn(songs) {
  if (goesOn()) return
  after = songs; S.queue = [...S.queue, ...after]; changed()
}
/** Nothing but these songs is left to play. */
const onlyAfter = () => after.length > 0 && S.queue.every(t => after.includes(t) || t.uri === S.item?.uri)
function feed() {
  // A hidden window looks only once a minute.
  if (S.repeat !== 'off' || S.item.dur - position() > (document.hidden ? 75e3 : 20e3) || !onlyAfter()) return
  const songs = after, rest = after = songs.slice(1)
  fed = songs[0].uri
  api('POST', `/me/player/queue?uri=${encodeURIComponent(fed)}`).catch(() => { if (after === rest) after = songs })
}

// ---- other devices
let polling
export async function poll() {
  clearTimeout(polling)
  // Hidden, only the DJ and "After this track" need to know when a song ends.
  if (!S.local && (!document.hidden || S.awake || sleepAtEnd) && signedIn) {
    try {
      const p = await api('GET', '/me/player?additional_types=track,episode')
      if (!S.local) {
        const before = S.item?.uri
        if (p?.device) {
          setItem(p.item ? norm(p.item) : null)
          Object.assign(S, { playing: p.is_playing, context: p.context?.uri, volume: settled() ? p.device.volume_percent ?? S.volume : S.volume, shuffle: p.shuffle_state, repeat: p.repeat_state, device: p.device.name, quality: null, pos: p.progress_ms ?? 0, at: Date.now(), speed: p.is_playing ? 1 : 0 })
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
export function setSignedIn(v) {
  signedIn = v
  if (!v) return ['last', 'played'].forEach(k => localStorage.removeItem(k))
  if (!S.item && localStorage.last) {
    const { item, context, pos, shuffle = false, repeat = 'off' } = JSON.parse(localStorage.last)
    wished = { shuffle, repeat }
    setItem(item); Object.assign(S, { context, pos, speed: 0, shuffle, repeat }); changed()
  }
  poll()
}
/** Playlists and albums played lately, newest first. Spotify reports them late, and hides its own playlists. */
export const played = () => JSON.parse(localStorage.played ?? '[]')
let source // what Soloist says about the playlist or album: the only place that names Spotify's own
function keepPlayed() {
  const uri = S.context
  if (!signedIn || !S.playing || !PLACES.test(uri)) return
  const old = played(), { name, images } = source?.uri === uri && source.decorations?.identity ? norm(source) : old.find(p => p.uri === uri) ?? {}
  try { localStorage.played = JSON.stringify([{ uri, name, images, at: Date.now() }, ...old.filter(p => p.uri !== uri)].slice(0, 30)) } catch {}
  if (old[0]?.uri !== uri) dispatchEvent(new Event('fresh'))
}
/** Remembers the song and place, so Play goes on from there after a restart. */
const keepPlace = () => { keepPlayed(); if (S.item && signedIn) try { localStorage.last = JSON.stringify({ item: S.item, context: S.context, pos: position(), shuffle: S.shuffle, repeat: S.repeat }) } catch {} }
addEventListener('playing', keepPlace)
setInterval(() => { if (S.playing && S.item) { keepPlace(); feed() } }, 5000)
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll() })

export async function loadQueue() {
  if (S.local) return send({ command: 'get_queue' })
  const q = await api('GET', '/me/player/queue')
  takeQueue((q?.queue ?? []).map(norm)) // no answer when nothing plays anywhere
}

export const devices = async () => (await api('GET', '/me/player/devices')).devices

const best = async () => {
  const all = (await devices()).filter(d => d.id)
  return all.find(d => d.is_active && !d.is_restricted) ?? all.find(d => d.name === engine.name) ?? (engine.paired ? null : all.find(d => !d.is_restricted))
}
/** '' when a device is already active, else a query naming the best one. */
async function target(sep = '?') {
  if (S.local || S.device) return ''
  // It quit, and may be waiting to restart. Its own error shows as a message; other devices can still play.
  if (engine.state === 'stopped' && !launching && localStorage.paired) await startEngine().catch(() => {})
  if (coming()) {
    toast('Starting the player…')
    await until(() => !coming() || S.device, 30e3)
    if (S.local || S.device) return ''
    if (engine.state === 'running' && !engine.paired) localStorage.paired = '' // never paired after all: don't wait again
    else if (coming()) throw new Error('The player is taking longer than usual. Try again in a moment.')
  }
  const d = await best()
  // Soloist can drop off the Web API's list while idle; activating brings it back.
  if (!d && engine.paired) { await wake(); return '' }
  if (!d) throw new Error(engine.state === 'running' && !engine.paired ? 'Finish setup first: Settings, Sound on this computer.' : 'No playback device. Set one up in Settings, or open Spotify on another device.')
  return `${sep}device_id=${d.id}`
}
/** Makes this computer the active device, and waits until it is. */
const wake = async () => { await send({ command: 'activate' }); await until(() => S.local, 8e3) }
const gone = e => e?.status === 404 && /device/i.test(e.message)
/** Sends a play command. If the device is gone, wakes this computer or finds another, and tries again: Spotify learns of a device a few seconds late. */
async function start(body) {
  const mine = asked, put = to => api('PUT', `/me/player/play${to}`, body)
  try { return await put(await target()) } catch (e) { if (e?.status !== 404) throw e }
  S.device = null
  body ??= here() // another device doesn't know the song
  if (engine.paired) await wake()
  else await target()
  for (const wait of [1000, 2000, 4000, 0]) {
    if (mine !== asked) return // something else was picked meanwhile
    const d = await best()
    try { return await put(d ? `?device_id=${d.id}` : '') } catch (e) { if (!wait || !gone(e)) throw e }
    await new Promise(done => setTimeout(done, wait))
  }
}
const idle = () => !S.local && !S.device && S.item
const soon = () => { if (!S.local) setTimeout(poll, 600) }

const DIRECT = /^spotify:(track|episode|album|playlist):/
/** Starts on this computer without the detour through Spotify's servers. False if the player didn't react. */
async function direct(uri) {
  const { at, item } = S
  try { await send({ command: 'play', uri }) } catch { return false }
  return until(() => S.at !== at || S.item !== item, 4e3)
}

/** play({context, offset}) for albums and playlists; play({uris}) for loose tracks. With both, the songs play if Spotify refuses the context. */
let asked = 0
let wished = {} // shuffle and repeat chosen while nothing plays anywhere: used at the next start
export const latest = () => asked
export async function play({ context, offset, uris, shuffle, from }) {
  const mine = ++asked, { repeat, ...wish } = S.local || S.device ? {} : wished, to = await target()
  if (mine !== asked) return // something else was picked while the player started
  wished = {}; after = []
  shuffle ??= wish.shuffle
  if (S.local) { if (shuffle != null && shuffle !== S.shuffle) await send({ command: 'set_shuffle', enabled: shuffle }) }
  else if (shuffle != null) await api('PUT', `/me/player/shuffle?state=${shuffle}${to.replace('?', '&')}`).catch(() => {})
  const at = from && { position_ms: Math.round(from) }, songs = () => start({ uris: uris.slice(0, 100), ...at })
  const one = context ? !offset && context : uris.length === 1 && uris[0]
  if (S.local && !from && DIRECT.test(one) && await direct(one) || mine !== asked) return
  if (!context) await songs()
  else try { await start({ context_uri: context, ...offset && { offset }, ...at }) } catch (e) { if (!uris || gone(e) || ![400, 404].includes(e?.status)) throw e; await songs() }
  if (repeat) await api('PUT', `/me/player/repeat?state=${repeat}`).catch(() => {})
  soon()
}
export async function queueAdd(...uris) {
  if (uris.length > 50) throw new Error('Pick 50 songs or fewer. Spotify takes them one at a time.')
  for (const uri of uris) await api('POST', `/me/player/queue?uri=${encodeURIComponent(uri)}${await target('&')}`)
  toast(uris.length > 1 ? `Added ${uris.length} songs to queue` : 'Added to queue')
  setTimeout(() => loadQueue().then(changed, () => {}), 600)
}
/** Show a change at once; take it back if Spotify refuses. */
async function assume(change, fn) {
  const old = Object.fromEntries(Object.keys(change).map(k => [k, S[k]]))
  Object.assign(S, change); draw()
  try { await fn() } catch (e) { Object.assign(S, old); draw(); throw e }
}
export async function pause() {
  await assume({ playing: false, pos: position(), at: Date.now(), speed: 0 }, () => S.local ? send({ command: 'pause' }) : api('PUT', '/me/player/pause'))
  soon()
}
const PLACES = /^spotify:(album|playlist):/ // only these can start at a given song
const LIKED = /:collection$/
/** Is this playlist, album, artist or song what plays now, or is paused? */
export const current = uri => !!uri && !!S.item && (uri === S.item.uri || uri === S.context || LIKED.test(uri) && LIKED.test(S.context))
/** The song that's shown, where it is now, as a play command. */
const here = () => S.item ? { ...PLACES.test(S.context) ? { context_uri: S.context, offset: { uri: S.item.uri } } : { uris: [S.item.uri] }, position_ms: Math.round(position()) } : undefined
export async function toggle() {
  if (S.playing) return pause()
  // Nothing is active, as after a restart: go on with the song that's shown.
  if (idle()) return play({ ...PLACES.test(S.context) || LIKED.test(S.context) ? { context: S.context, offset: { uri: S.item.uri } } : {}, uris: [S.item.uri], from: position() })
  const go = () => S.local ? send({ command: 'play' }) : start()
  await (S.item ? assume({ playing: true, at: Date.now(), speed: 1 }, go) : go())
  soon()
}
export async function skip(dir) {
  if (dir === 'next' && onlyAfter()) return play({ uris: after.map(t => t.uri), shuffle: false })
  // Nothing is active, as after a restart: there's no next song until this one plays.
  if (idle()) { await toggle(); await until(() => S.local || S.device, 8e3) }
  // The first press goes to the start of the song. Soloist does that by itself.
  if (dir === 'prev' && !S.local && position() > 3000) return seek(0)
  S.local ? await send({ command: `skip_${dir}` }) : await api('POST', `/me/player/${dir === 'next' ? 'next' : 'previous'}`)
  soon()
}
/** Goes to a song in the queue. The playlist it comes from goes on after it. */
export async function playNext(i) {
  const t = S.queue[i], uris = S.queue.slice(i).map(x => x.uri)
  if (!i && S.playing) return skip('next')
  // Songs added by hand aren't in the playlist: skip to them.
  if (S.local && t.source === 'queue') {
    for (let n = 0; n <= i; n++) {
      const next = S.queue[0]?.uri
      await send({ command: 'skip_next' })
      if (!await until(() => S.item?.uri === next, 3e3)) return
    }
    if (!S.playing) await send({ command: 'play' })
    return
  }
  const listed = S.local && t.source === 'context' && (PLACES.test(S.context) || LIKED.test(S.context))
  return play({ ...listed && { context: S.context, offset: { uri: t.uri } }, uris })
}
export async function seek(ms) {
  ms = Math.max(0, Math.round(ms))
  S.pos = ms; S.at = Date.now()
  if (idle()) return changed()
  S.local ? await send({ command: 'seek', position_ms: ms }) : await api('PUT', `/me/player/seek?position_ms=${ms}`)
  soon()
}
// While the slider moves, Soloist's and Spotify's reports are already out of date.
let volumeSet = 0
const settled = () => Date.now() - volumeSet > 800
const sendLocal = throttle(40, act(v => send({ command: 'set_volume', volume: v })))
const sendRemote = throttle(400, act(v => api('PUT', `/me/player/volume?volume_percent=${v}`)))
// This computer's volume, kept for the next start. `restore`: Soloist hasn't been put back to it yet.
let mine, restore = false
export const rememberVolume = v => { if (v != null) { mine = S.volume = v; draw() } }
const saveVolume = throttle(400, v => invoke('save_volume', { volume: v }).catch(() => {}))
/** `keep` is off for passing changes, such as mute, that shouldn't outlive the app. */
export function volume(v, keep = true) {
  S.volume = v = Math.max(0, Math.min(100, Math.round(v)))
  volumeSet = Date.now()
  draw()
  if (keep && (S.local || !S.device)) { saveVolume(mine = v); restore = !S.local }
  if (S.local) sendLocal(v)
  else if (S.device) sendRemote(v)
}
async function shuffle() {
  const on = !S.shuffle
  if (!S.local && !S.device) { wished.shuffle = S.shuffle = on; return changed() }
  await assume({ shuffle: on }, () => S.local ? send({ command: 'set_shuffle', enabled: on }) : api('PUT', `/me/player/shuffle?state=${on}`))
  soon()
}
async function repeat() {
  const mode = { off: 'context', context: 'track', track: 'off' }[S.repeat]
  if (!S.local && !S.device) { wished.repeat = S.repeat = mode; return changed() }
  await assume({ repeat: mode }, async () => {
    if (!S.local) return api('PUT', `/me/player/repeat?state=${mode}`)
    const ctx = { command: 'set_repeat_context', enabled: mode === 'context' }, one = { command: 'set_repeat_track', enabled: mode === 'track' }
    for (const c of mode === 'track' ? [ctx, one] : [one, ctx]) await send(c)
  })
  soon()
}
export async function like() {
  if (!S.item) return
  const { uri } = S.item
  await write(S.liked ? 'DELETE' : 'PUT', `/me/library?uris=${encodeURIComponent(uri)}`)
  S.liked ? toast('Saved to your library') : toast('Removed from your library', () => write('PUT', `/me/library?uris=${encodeURIComponent(uri)}`))
}
addEventListener('saved', ({ detail: d }) => { if (d.uri === S.item?.uri) { S.liked = d.on; draw() } })
let loud = 50
export const mute = () => { if (S.volume) { loud = S.volume; return volume(0, false) } return volume(loud) }

async function pickDevice(e) {
  const at = under(e.currentTarget)
  const all = await devices()
  menu(at, ['Play on',
    ...all.map(d => [d.name, async () => {
      await api('PUT', '/me/player', { device_ids: [d.id], play: S.playing })
      S.device = d.name
      changed(); soon()
    }, d.is_active ? 'check' : 'device']),
    all.length && '-',
    ['Set up this computer…', () => dispatchEvent(new Event('setup')), 'gear'],
  ])
}
function sleep(e) {
  const set = (label, ms) => [label, () => { clearTimeout(sleepTimer); sleepAtEnd = !ms; if (ms) sleepTimer = setTimeout(() => { $('#sleep').classList.remove('on'); S.playing && act(pause)() }, ms); $('#sleep').classList.add('on'); toast(`Pausing: ${label.toLowerCase()}`) }]
  menu(under(e.currentTarget), ['Stop the music', ...[15, 30, 45, 60].map(m => set(`In ${m} minutes`, m * 60e3)), set('After this track'), ...$('#sleep').classList.contains('on') ? ['-', ['Turn the timer off', () => { clearTimeout(sleepTimer); sleepAtEnd = false; $('#sleep').classList.remove('on') }]] : []])
}

// ---- deck
// Only what changed is redrawn. Rebuilding everything on each event made covers flash.
const drawn = {}
const once = (key, value, fn) => { if (drawn[key] !== value) { drawn[key] = value; fn() } }
const put = (id, name, fill, on) => once(id, `${name}|${!!fill}|${!!on}`, () => { const b = $(id); b.replaceChildren(icon(name, fill)); b.classList.toggle('on', !!on) })
export function draw() {
  const t = S.item, small = pick(t?.images, 60), src = pick(t?.images, 600)
  once('track', JSON.stringify([t?.uri, t?.name, t?.artists, t?.album?.uri, src]), () => {
    $('#title').textContent = t?.name ?? 'Nothing playing'
    t?.album?.uri ? $('#title').href = hrefOf(t.album.uri) : $('#title').removeAttribute('href')
    $('#by').replaceChildren(...t ? (t.artists.length ? t.artists : t.album ? [t.album] : []).flatMap((a, i) => [i ? ', ' : '', h('a', { href: hrefOf(a.uri) }, a.name)]) : ['Pick something to start'])
    $('#big').replaceChildren(h('b', null, t?.name ?? 'Nothing playing'), h('p', null, t?.artists.map(a => a.name).join(', ') || t?.album?.name || ''))
    $('#seek').disabled = !t
    $('#dur').textContent = time(t?.dur)
    $('#like').hidden = !t; $('#keep').hidden = !/^spotify:(track|episode):/.test(t?.uri)
  })
  once('cover', src ?? '', async () => {
    ambient(small, pick(t?.images, 300))
    $('#thumb').replaceChildren(pic(t?.images, 60))
    if (!src) return $('#art').replaceChildren(icon('note'))
    // The old cover stays until the new one is ready to paint.
    const img = h('img', { src, alt: '' })
    await img.decode().catch(() => {})
    if (drawn.cover === src) $('#art').replaceChildren(img)
  })
  const title = t && S.playing ? `${t.name} · Kaiku` : 'Kaiku'
  if (document.title !== title) document.title = title
  const q = S.quality
  $('#quality').textContent = S.local && q && q.tier !== 'unknown' ? { low: 'Low', normal: 'Normal', high: 'High', very_high: 'Very high', lossless: `Lossless${q.source_bit_depth ? ` ${q.source_bit_depth}-bit` : ''}` }[q.tier] ?? '' : ''
  put('#play', S.playing ? 'pause' : 'play', true); $('#play').ariaLabel = S.playing ? 'Pause' : 'Play'
  once('taskbar', !!S.playing, () => (document.body.classList.toggle('going', !!S.playing), invoke('taskbar_playing', { on: !!S.playing }).catch(() => {})))
  // Windows counts on from the position it was last told, so it only needs to hear about jumps.
  once('media', JSON.stringify([t?.uri, t?.name, src, !!S.playing, S.at]), () => invoke('now_playing', { song: t ? { title: t.name, artist: t.artists.map(a => a.name).join(', '), album: t.album?.name ?? '', cover: src ?? null } : null, on: !!S.playing, pos: Math.round(position()), dur: Math.round(t?.dur || 0) }).catch(() => {}))
  put('#shuffle', 'shuffle', false, S.shuffle); $('#shuffle').ariaPressed = S.shuffle; $('#shuffle').ariaLabel = `Shuffle: ${S.shuffle ? 'on' : 'off'}`
  put('#repeat', S.repeat === 'track' ? 'one' : 'repeat', false, S.repeat !== 'off'); $('#repeat').ariaLabel = `Repeat: ${{ off: 'off', context: 'all', track: 'this song' }[S.repeat]}`
  put('#like', 'heart', S.liked, S.liked); $('#like').ariaPressed = S.liked
  put('#mute', S.volume ? 'vol' : 'mute')
  if (!$('#vol').matches(':active')) $('#vol').value = S.volume
  $('#seek').max = t?.dur || 1
  const device = S.local ? 'This PC' : S.device ?? (coming() ? 'Starting…' : engine.paired ? 'This PC' : 'Choose a device')
  once('device', device, () => { $('#device').ariaLabel = `Play on: ${device}`; $('#device').replaceChildren(icon('device'), h('span', null, device)) })
  const next = S.queue.slice(0, 8)
  once('next', next.map(q => q.uri + q.name).join(), () => $('#upnext div').replaceChildren(...!next.length ? [h('p.dim', null, 'Nothing yet. Right-click a song to add it to the queue.')] : next.map((q, i) => h('.small.track', { onclick: act(() => playNext(i)) }, pic(q.images, 40), h('.cell', null, h('.name', null, q.name), h('p', null, q.artists.map(a => a.name).join(', ')))))))
  tick()
}
const fill = r => (r.id === 'seek' ? r.parentNode : r).style.setProperty('--fill', r.value / r.max * 100 + '%')
function tick() {
  if (dragging) return
  $('#seek').value = position()
  fill($('#seek')); fill($('#vol'))
  $('#pos').textContent = time(position())
}
setInterval(() => { if (!document.hidden && S.playing && $('#pos').textContent !== time(position())) tick() }, 500)
addEventListener('playing', draw)

put('#prev', 'prev', true); put('#next', 'next', true); put('#sleep', 'moon'); put('#words', 'mic'); put('#mini', 'mini'); put('#view', 'panel')
$('#play').onclick = act(toggle)
$('#next').onclick = act(() => skip('next'))
$('#prev').onclick = act(() => skip('prev'))
$('#shuffle').onclick = act(shuffle)
$('#repeat').onclick = act(repeat)
$('#like').onclick = act(like)
$('#mute').onclick = act(mute)
$('#device').onclick = act(pickDevice)
$('#sleep').onclick = sleep
$('#words').onclick = () => location.hash === '#/lyrics' ? history.back() : location.hash = '#/lyrics'
$('#mini').onclick = act(() => invoke('mini', { on: innerWidth > 760 }))
$('#vol').oninput = () => volume(+$('#vol').value)
$('#seek').oninput = () => { dragging = true; fill($('#seek')); $('#pos').textContent = time(+$('#seek').value) }
$('#seek').onchange = act(async () => { dragging = false; await seek(+$('#seek').value) })
$('#vol').onwheel = act(e => { e.preventDefault(); return volume(S.volume - Math.sign(e.deltaY) * 4) })
// Media keys, and in a game Ctrl + Alt with Space or an arrow.
const PRESS = { MediaPlayPause: toggle, Space: toggle, MediaTrackNext: () => skip('next'), ArrowRight: () => skip('next'), MediaTrackPrevious: () => skip('prev'), ArrowLeft: () => skip('prev'), ArrowUp: () => volume(S.volume + 5), ArrowDown: () => volume(S.volume - 5) }
listen('media', ({ payload: k }) => act(PRESS[k])())
draw()

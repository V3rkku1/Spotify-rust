// UI test against a fake backend. Run: node test.js [screenshot dir]
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert')
const shots = process.argv[2]
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }

function fake() {
  const B = 'https://api.spotify.com/v1', calls = window.calls = [], on = {}, saved = new Set()
  const cover = n => [640, 300, 64].map(width => ({ width, url: 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9" fill="hsl(${n * 47} 45% 32%)"/><circle cx="${2 + n % 5}" cy="${3 + n % 4}" r="${2 + n % 3}" fill="hsl(${n * 47 + 60} 70% 62%)"/><path d="M0 ${6 + n % 3}L9 ${4 + n % 4}V9H0z" fill="hsl(${n * 47 + 160} 50% 45%)"/></svg>`) }))
  const A = ['Pine Static', 'Velvet Harbour', 'Oona Reef', 'Glass Tram', 'North Kiosk'].map((name, i) => ({ type: 'artist', id: 'ar' + i, uri: 'spotify:artist:ar' + i, name, images: cover(i + 20), genres: ['dream pop'] }))
  const album = i => ({ type: 'album', id: 'al' + i, uri: 'spotify:album:al' + i, name: ['Low Tide Radio', 'Paper Lanterns', 'Winter Garage', 'Soft Machines', 'Eleven Rooms', 'Copper Sky'][i % 6], artists: [A[i % 5]], images: cover(i), release_date: '2025-03-14', album_type: 'album', total_tracks: 12 })
  const track = i => ({ type: 'track', id: 't' + i, uri: 'spotify:track:t' + i, name: ['Ferry Lights', 'Slow Elevator', 'Tin Roof', 'Second Winter', '<img src=x onerror=window.pwned=1>', 'Night Bus Home', 'Marble'][i % 7], artists: [A[i % 5]], album: album(i), duration_ms: 180000 + i * 7000, explicit: i % 4 == 1 })
  const list = i => ({ type: 'playlist', id: 'p' + i, uri: 'spotify:playlist:p' + i, name: ['Rainy commute', 'Kitchen loud', 'Focus', 'Sauna'][i % 4], description: 'Tea &amp; windows', owner: { id: i == 3 ? 'you' : 'me', display_name: 'Robin' }, images: cover(i + 9), public: false, items: { total: 130 } })
  const range = (n, f, s = 0) => Array.from({ length: n }, (_, i) => f(i + s))
  const paged = (u, total, size, f) => { const s = +u.searchParams.get('offset') || 0, n = Math.min(size, total - s); const x = new URL(u); x.searchParams.set('offset', s + size); return { total, items: range(n, f, s), next: s + size < total ? x.href : null } }
  const answer = (method, p, body) => {
    const u = new URL(B + p), at = u.pathname.slice(3)
    if (at == '/me') return { id: 'me', display_name: 'Robin' }
    if (at == '/me/library/contains') return u.searchParams.get('uris').split(',').map(x => saved.has(x))
    if (at == '/me/library') { saved[method == 'PUT' ? 'add' : 'delete'](u.searchParams.get('uris')); return null }
    if (at == '/me/player') return null
    if (at == "/me/player/play" && window.refuse) { window.refuse--; throw { status: 404, message: "Device not found" } }
    if (at == '/me/player/play' && window.unlisted && body.context_uri?.endsWith(':collection')) throw { status: 400, message: 'Invalid context uri' }
    if (at == '/me/player/devices') return { devices: [{ id: 'dev1', name: 'Kaiku' }, ...window.app ? [{ id: 'pc', name: 'DESKTOP', type: 'Computer' }] : []] }
    if (at == '/me/player/recently-played') return { items: range(12, i => ({ track: track(i), played_at: '2026-12-20T18:00:00Z', context: [0, 1, 2, 4].includes(i) ? { type: 'playlist', uri: 'spotify:playlist:' + ['p1', 'p1', 'p8', , 'hidden'][i] } : null })) }
    if (at.startsWith('/me/top/artists')) return { items: A }
    if (at.startsWith('/me/top/tracks')) return { items: range(20, track) }
    if (at == '/me/playlists') return method == 'POST' ? list(7) : paged(u, 4, 50, list)
    if (at == '/me/tracks') return paged(u, 120, 50, i => ({ track: track(i) }))
    if (at == '/me/albums') return paged(u, 9, 50, i => ({ album: album(i) }))
    if (at == '/me/following') return { artists: { items: A, next: null } }
    if (at == '/search' && / year:20\d\d/.test(u.searchParams.get('q')) && u.searchParams.get('type') == 'album') return { albums: { items: [2, 20, 60, 200].map((d, i) => ({ ...album(i), id: 'n' + i, uri: 'spotify:album:n' + i, artists: [A[0]], release_date: new Date(Date.now() - d * 864e5).toISOString().slice(0, 10) })) } }
    if (at == '/search') { const t = u.searchParams.get('type').split(','), f = { track, album, artist: i => A[i % 5], playlist: list }; const r = Object.fromEntries(t.map(k => [k + 's', f[k] ? paged(u, 30, 10, f[k]) : { items: [] }])); if (u.searchParams.has('best_match')) r.best_match = { items: [A[0]] }; return r }
    let m
    if (m = at.match(/^\/playlists\/p(\d)$/)) return method == 'GET' ? list(+m[1]) : null
    if (at.match(/^\/playlists\/p\d\/items$/)) return method == 'GET' ? paged(u, 130, 100, i => ({ item: track(i), added_at: `2025-01-01T00:${String(i % 60).padStart(2, 0)}:${String(Math.floor(i / 60)).padStart(2, 0)}Z` })) : null
    if (m = at.match(/^\/albums\/al(\d+)$/)) return { ...album(+m[1]), label: 'Kiosk Tapes', tracks: { items: range(12, track), next: null } }
    if (at.match(/^\/albums\/al\d+\/tracks/)) return paged(u, 12, 50, track)
    if (m = at.match(/^\/artists\/ar(\d)$/)) return A[m[1]]
    if (at.match(/^\/artists\/ar\d\/albums/)) return paged(u, 14, 10, album)
    if (at.startsWith('/me/player')) return null
    throw { status: 404, message: 'Not found' }
  }
  window.spoken = []
  window.SpeechSynthesisUtterance = function (t) { this.text = t }
  Object.defineProperty(window, 'speechSynthesis', { value: { getVoices: () => [{ name: 'Test voice', localService: true, default: true }], cancel() {}, addEventListener() {}, speak(u) { spoken.push(u.text); u.onstart(); setTimeout(() => u.onend(), 150) } } })
  window.fire = (name, payload) => (window.active ||= !!payload.is_active, on[name]?.forEach(f => f({ payload })))
  window.entity = i => { const t = track(i); return { uri: t.uri, entity_type: 'track', decorations: { identity: { name: t.name }, playback: { duration_ms: t.duration_ms, content_ratings: [] }, visual_identity: { cover: [{ url: t.album.images[0].url, size: 'large' }] }, parent: { entity: { uri: t.album.uri, decorations: { identity: { name: t.album.name } } } }, creators: [{ entity: { uri: t.artists[0].uri, decorations: { identity: { name: t.artists[0].name } } } }] } } }
  let logged = !location.search.includes('out')
  if (logged) localStorage.setup = 'done'
  window.__TAURI__ = {
    window: { getCurrentWindow: () => ({ minimize: () => calls.push(['minimize']), toggleMaximize() {}, setFullscreen: async on => { calls.push(['fullscreen', on]) }, close() {} }) },
    event: { listen: async (n, f) => { (on[n] ??= []).push(f) } },
    core: { invoke: async (cmd, a) => {
      calls.push([cmd, structuredClone(a)])
      if (cmd == 'player_start' && !location.search.includes('out')) setTimeout(() => { fire('player', { type: 'engine', state: 'running' }); setTimeout(() => fire('player', { type: 'auth_state', logged_in: true, is_active: !!window.active, device_name: 'Kaiku' }), 700) }, 100)
      if (cmd == 'player_send' && a.cmd.command == 'play' && a.cmd.uri && !window.deaf) setTimeout(() => fire('player', { type: 'position_sync', position: { position_ms: 0, timestamp_ms: Date.now(), speed: 1 } }))
      if (cmd == 'save_volume') localStorage.fakeVolume = a.volume
      if (cmd == 'eq_levels') return [-20, -14, -18, -22, -25, -24, -28, -31, -36, -44]
      if (cmd == 'status') return { version: '1.2.3', volume: localStorage.fakeVolume && +localStorage.fakeVolume, client_id: '', logged_in: logged, soloist: '/opt/soloist', key: !location.search.includes('out'), normalization: 'auto', exclusive: false, tray: true, eq: calls.findLast(c => c[0] == 'set_eq')?.[1].eq ?? { on: location.search.includes('oldbass'), gains: location.search.includes('oldbass') ? [6, 5, 4, 2, 0, 0, 0, 0, 0, 0] : Array(10).fill(0) }, fade: 0, eq_ready: true, os: 'windows', autostart: !!calls.findLast(c => c[0] == 'set_autostart')?.[1].on, stand_in: false, game: !!calls.findLast(c => c[0] == 'set_game')?.[1].on }
      if (cmd == 'set_stand_in' && window.noSpotify) throw 'No Spotify shortcut found.'
      if (cmd == 'lyrics') return a.title === 'Tin Roof' ? { synced: null, plain: 'Plain words' } : { synced: '[00:01.00]Boats go home\n[00:03.00]under paper light\n[00:06.00]\n[01:30.00]we wait for morning\n[01:40.00]by the water', plain: 'x' }
      if (cmd == 'copied_id') return window.clip ?? null
      if (cmd == 'save_theme') return 'C:\\Users\\x\\Downloads\\Kaiku ' + a.name + '.kaikutheme'
      if (cmd == 'update_check') return '9.9.9'
      if (cmd == 'login') { if (a.clientId.length != 32) throw { status: 400, message: 'A Client ID is 32 letters and digits.' }; logged = true }
      if (cmd == 'api') return structuredClone(answer(a.method, a.path, a.body))
    } },
  }
}

;(async () => {
  const csp = JSON.parse(fs.readFileSync(__dirname + '/src-tauri/tauri.conf.json')).app.security.csp
  const server = http.createServer((q, r) => {
    const f = path.join(__dirname, 'ui', q.url.split('?')[0].replace(/\/$/, '/index.html'))
    if (!fs.existsSync(f)) return r.writeHead(404).end()
    r.writeHead(200, { 'content-type': types[path.extname(f)], 'content-security-policy': csp }).end(fs.readFileSync(f))
  }).listen(0)
  await new Promise(r => server.once('listening', r))
  const url = `http://127.0.0.1:${server.address().port}/`
  const browser = await chromium.launch()
  const open = async (q = '') => {
    const p = await browser.newPage({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: shots ? 2 : 1 })
    p.setDefaultTimeout(5000)
    p.on('pageerror', e => { console.error('PAGE ERROR', e); process.exitCode = 1 })
    p.on('console', m => { if (m.type() == 'error') { console.error('CONSOLE', m.text()); process.exitCode = 1 } })
    await p.addInitScript(fake)
    await p.goto(url + q)
    return p
  }
  const shot = (p, n) => shots && p.screenshot({ path: `${shots}/${n}.png` })
  const last = (p, part) => p.evaluate(s => window.calls.findLast(c => JSON.stringify(c).includes(s)), part)
  const go = async (p, hash, sel) => { await p.evaluate(h => location.hash === h || new Promise(r => { addEventListener('hashchange', r, { once: true }); location.hash = h }), hash); await p.waitForSelector('#page:not([aria-busy])'); await p.waitForSelector(sel) }
  const test = async (name, fn) => { try { await fn(); console.log('ok  ', name) } catch (e) { console.log('FAIL', name, '\n', e.message); process.exitCode = 1 } }

  // New pages have their own storage, so these run next to the rest.
  const more = (async () => {
    const p = await open(); await p.waitForSelector('.card'); await p.waitForFunction(() => /This PC/.test(document.querySelector('#device').textContent))
    const names = () => p.evaluate(() => [...document.querySelectorAll('#page .track .name')].map(n => n.textContent)), play = () => last(p, '/me/player/play').then(c => c[1].body), n = () => p.locator('.track.picked').count()
    const playing = (i, ms = 3500) => p.evaluate(([i, ms]) => fire('player', { type: 'playback_state', status: 'playing', is_active: true, item: entity(i), context: { uri: 'spotify:playlist:p2' }, position: { position_ms: ms, timestamp_ms: Date.now(), speed: 1 }, volume: 62, options: { shuffle: false, repeat: 'off' } }), [i, ms])
    await test('sort a playlist, and play in that order', async () => {
      await go(p, '#/playlist/p0', '#page .track'); const own = await names()
      await p.selectOption('[aria-label="Sort songs"]', 'title'); await p.waitForFunction(() => document.querySelectorAll('#page .track').length === 130 && document.querySelector('#page .track .name').textContent !== 'Ferry Lights')
      const all = await names(); assert.deepEqual(all, all.toSorted(new Intl.Collator([], { numeric: true, sensitivity: 'base' }).compare)); assert.equal(await p.textContent('#page .track >> nth=129 >> .num span'), '130')
      const third = await p.getAttribute('#page .track >> nth=2', 'data-uri'); await p.dblclick('#page .track >> nth=2 >> .len'); await p.waitForFunction(() => calls.some(c => c[1]?.path?.startsWith('/me/player/play'))); assert.equal((await play()).uris[0], third)
      await p.selectOption('[aria-label="Sort songs"]', 'added'); await p.waitForFunction(() => document.querySelector('#page .track').dataset.uri === 'spotify:track:t119')
      await p.selectOption('[aria-label="Sort songs"]', ''); await p.waitForFunction(() => document.querySelector('#page .track').dataset.uri === 'spotify:track:t0'); assert.deepEqual((await names()).slice(0, 40), own.slice(0, 40))
    })
    await test('select songs: Ctrl, Shift, all, queue, remove', async () => {
      const at = i => p.locator('#page .track').nth(i).locator('.len')
      await at(1).click({ modifiers: ['Control'] }); await at(4).click({ modifiers: ['Shift'] }); assert.equal(await n(), 4); await at(2).click({ modifiers: ['Control'] }); assert.equal(await n(), 3); await p.waitForSelector('.picks >> text=3 selected'); await shot(p, 'select')
      await p.click('.picks [aria-label="Add to queue"]'); await p.waitForSelector('#toast >> text=Added 3 songs'); assert.equal(await p.evaluate(() => calls.filter(c => c[1]?.path?.startsWith('/me/player/queue?uri=')).length), 3)
      await p.locator('#page .track').nth(1).click({ button: 'right' }); await p.click('#menu >> text=Remove'); await p.waitForSelector('#dlg >> text=Remove 3 songs?'); await p.click('#dlg .solid'); await p.waitForSelector('#toast >> text=Removed')
      assert.deepEqual((await last(p, 'DELETE'))[1].body, { items: [1, 3, 4].map(i => ({ uri: 'spotify:track:t' + i })) })
      await p.waitForFunction(() => !document.querySelector('.picks')); await p.waitForSelector('#page:not([aria-busy]) .track'); await p.evaluate(() => document.activeElement.blur()); await p.keyboard.press('Control+a'); await p.waitForSelector('.picks >> text=130 selected'); await p.keyboard.press('Escape'); assert.equal(await n(), 0)
    })
    await test('songs a playlist already has: only the new ones, or none', async () => {
      const posts = () => p.evaluate(() => calls.filter(c => c[1]?.method === 'POST' && c[1].path.includes('/items')).map(c => c[1].body.uris))
      await p.evaluate(() => fire('player', { type: 'playback_state', status: 'playing', is_active: true, item: entity(200), position: { position_ms: 0, timestamp_ms: Date.now(), speed: 1 }, volume: 62, options: { shuffle: false, repeat: 'off' } })); const before = (await posts()).length
      await p.click('#keep'); await p.click('#dlg >> text=Focus'); await p.waitForSelector('#toast >> text=Added to Focus'); assert.deepEqual((await posts()).slice(before), [['spotify:track:t200']])
      await playing(1); await p.click('#keep'); await p.click('#dlg >> text=Focus'); await p.waitForSelector('text=already has this song'); await p.click('text=Don’t add'); assert.equal((await posts()).length, before + 1)
    })
    await test('sticky bar, moving bars, header color, lyrics card', async () => {
      await go(p, '#/playlist/p2', '#page .track'); await p.waitForSelector('.track.playing .bars'); assert.equal(await p.locator('.bars').count(), 1); await p.waitForFunction(() => document.querySelector('.hero').style.getPropertyValue('--tint')); await shot(p, 'header')
      assert(await p.isHidden('.stick > b')); const tall = () => p.evaluate(() => document.querySelector('.stick').offsetHeight), h = await tall()
      await p.evaluate(() => document.querySelector('#page').scrollTo(0, 900)); await p.waitForSelector('.stick > b >> text=Focus'); assert.equal(await tall(), h); assert(await p.isVisible('.stick .solid')); await p.waitForTimeout(shots ? 400 : 0); await shot(p, 'sticky')
      await playing(0); await p.waitForSelector('#verse >> text=under paper light'); assert.equal(await p.locator('.bars').count(), 1)
      await go(p, '#/artist/ar0', '.hero.wide img'); await p.waitForTimeout(shots ? 400 : 0); await shot(p, 'banner'); await go(p, '#/playlist/p2', '#page .track')
      for (const width of [1280, 900, 780]) { await p.setViewportSize({ width, height: 820 }); assert(await p.evaluate(() => { const r = document.querySelector('.stick').getBoundingClientRect().right; return [...document.querySelector('.stick').children].every(e => e.getBoundingClientRect().right <= r + 1) }), 'bar too wide at ' + width) }
      await p.setViewportSize({ width: 1280, height: 820 })
    })
    await test('smart shuffle mixes in songs from elsewhere', async () => {
      await go(p, '#/playlist/p0', '#page .track'); await p.click('[aria-label^="Smart shuffle"]'); await p.waitForSelector('#toast >> text=/Mixed in|plain shuffle/'); const { uris } = await play(); assert(uris.length >= 75 && uris.length <= 100 && new Set(uris).size === uris.length, uris.length)
    })
    await test('what’s new: followed artists only, by age, kept', async () => {
      await p.click('#places >> text=What’s new'); await p.waitForSelector('#page >> text=This week'); await p.waitForTimeout(100); await shot(p, 'new')
      assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('#page h2')].map(e => e.textContent)), ['This week', 'This month', 'Earlier']); assert.equal(await p.locator('#page .card').count(), 3); await p.waitForSelector('text=by the 5 artists you follow')
      const asked = () => p.evaluate(() => calls.filter(c => c[1]?.path?.includes('year%3A')).length), a = await asked(); await go(p, '#/home', '.card'); await go(p, '#/new', '#page .card'); assert.equal(await asked(), a)
    })
    await test('recent searches: kept when used, suggested, cleared', async () => {
      await p.fill('#q', 'half'); await p.waitForSelector('text=Best match'); await p.fill('#q', 'pine'); await p.waitForFunction(() => location.hash.endsWith('/pine')); await p.waitForSelector('#page:not([aria-busy]) .card'); await p.click('#page .card a'); await p.waitForSelector('.hero')
      await p.click('#q'); await p.waitForSelector('text=Recent searches'); assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.searches)), ['pine']); await shot(p, 'searches')
      assert(await p.evaluate(() => { const o = [...document.querySelectorAll('#hints option')].map(x => x.value); return o[0] === 'pine' && o.includes('Oona Reef') })); await p.click('#page h2 >> text=Clear'); await p.waitForSelector('text=Recent searches', { state: 'detached' })
    })
    await test('sidebar: pin, sort, both kept', async () => {
      const shown = () => p.evaluate(() => [...document.querySelectorAll('#shelf .item b')].map(b => b.textContent)), order = s => p.waitForFunction(s => [...document.querySelectorAll('#shelf .item b')].map(b => b.textContent).join() === s, s)
      await p.click('#shelf >> text=Sauna', { button: 'right' }); await p.click('#menu >> text=Pin to the top'); await order('Liked songs,Sauna,Rainy commute,Kitchen loud,Focus')
      await p.click('#sort'); await p.click('#menu >> text=A to Z'); await order('Liked songs,Sauna,Focus,Kitchen loud,Rainy commute')
      await p.click('#sort'); await p.click('#menu >> text=Recently played'); await order('Liked songs,Sauna,Focus,Kitchen loud,Rainy commute'); await shot(p, 'pins')
      await p.reload(); await p.waitForSelector('#shelf .item >> nth=2'); assert.equal((await shown())[1], 'Sauna'); await p.click('#shelf >> text=Sauna', { button: 'right' }); await p.click('#menu >> text=Unpin'); await p.waitForFunction(() => document.querySelectorAll('#shelf .item b')[1].textContent !== 'Sauna')
    })
    await p.close()
  })()

  const p = await open()
  await test('home, and play waits for the player, then picks the paired computer', async () => {
    await p.waitForSelector('.card'); assert.match(await p.textContent('#device'), /Starting/)
    await p.hover('.card'); await p.click('.card .go')
    await p.waitForFunction(() => window.calls.some(c => c[1]?.path?.startsWith('/me/player/play?')))
    assert.equal((await last(p, '/me/player/play'))[1].path, '/me/player/play?device_id=dev1')
  })
  await test('jump back in: playlists played from, albums for the rest', async () => {
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.recent .card a')].map(a => a.hash)), ['#/playlist/p1', '#/playlist/p8', '#/album/al3', '#/album/al4', '#/album/al5', '#/album/al6'])
  })
  await test('Soloist events drive the deck', async () => {
    await p.evaluate(() => {
      fire('player', { type: 'engine', state: 'running' }); fire('player', { type: 'auth_state', logged_in: true, is_active: true, device_name: 'Kaiku' })
      fire('player', { type: 'playback_state', status: 'playing', is_active: true, item: entity(0), context: { uri: 'spotify:playlist:p0' }, position: { position_ms: 65000, timestamp_ms: Date.now(), speed: 1 }, volume: 62, options: { shuffle: true, repeat: 'context' }, audio_quality: { tier: 'lossless', source_bit_depth: 24 } })
      fire('player', { type: 'queue_changed', upcoming: [1, 2, 3, 5].map(i => ({ source: 'context', item: entity(i) })) })
    })
    assert.equal(await p.textContent('#title'), 'Ferry Lights')
    assert.match(await p.textContent('#pos'), /^1:0/)
    assert.equal(await p.textContent('#quality'), 'Lossless 24-bit')
    await shot(p, 'home')
  })
  await test('jump back in: what plays now comes first, at once, even a playlist Spotify hides', async () => {
    const tiles = () => p.evaluate(() => [...document.querySelectorAll('.recent .card')].map(c => [c.querySelector('a').hash, c.querySelector('b').textContent]))
    const from = context => p.evaluate(context => fire('player', { type: 'context_changed', context }), context), first = h => p.waitForFunction(h => document.querySelector('.recent .card a')?.hash === h, h)
    // Scrolled down, Home waits with the change until it's back at the top.
    await p.evaluate(() => document.querySelector('#page').scrollTo(0, 0)); await first('#/playlist/p0')
    await from({ uri: 'spotify:playlist:mix', entity_type: 'playlist', decorations: { identity: { name: 'Daily Mix 1' } } }); await first('#/playlist/mix')
    assert.deepEqual((await tiles()).slice(0, 3), [['#/playlist/mix', 'Daily Mix 1'], ['#/playlist/p0', 'Rainy commute'], ['#/playlist/p1', 'Kitchen loud']])
    await from({ uri: 'spotify:album:al9' }); await first('#/album/al9'); await from({ uri: 'spotify:playlist:p1' }); await first('#/playlist/p1')
    assert.deepEqual((await tiles()).map(t => t[0]).slice(0, 4), ['#/playlist/p1', '#/album/al9', '#/playlist/mix', '#/playlist/p0'])
    await from({ uri: 'spotify:playlist:p0' })
  })
  await test('local controls go to Soloist', async () => {
    for (const [sel, cmd] of [['#play', 'pause'], ['#next', 'skip_next'], ['#shuffle', 'set_shuffle'], ['#repeat', 'set_repeat_track']]) { await p.click(sel); assert.equal((await last(p, 'player_send'))[1].cmd.command, cmd) }
    await p.keyboard.press('Control+ArrowLeft')
    assert.equal((await last(p, 'player_send'))[1].cmd.command, 'skip_prev')
    await p.evaluate(() => document.activeElement.blur())
    await p.keyboard.press('Shift+ArrowRight')
    assert((await last(p, 'player_send'))[1].cmd.position_ms >= 75000)
  })
  await test('volume follows the slider, and late reports do not move it back', async () => {
    await p.evaluate(() => { const v = document.querySelector('#vol'); window.sent = calls.length; for (const x of [60, 50, 40, 30]) { v.value = x; v.dispatchEvent(new Event('input')) } })
    await p.waitForFunction(() => calls.slice(sent).filter(c => c[1]?.cmd?.command === 'set_volume').length === 2)
    assert.deepEqual(await p.evaluate(() => calls.slice(sent).filter(c => c[1]?.cmd?.command === 'set_volume').map(c => c[1].cmd.volume)), [60, 30])
    await p.evaluate(() => fire('player', { type: 'volume_changed', volume: 60 })); assert.equal(await p.inputValue('#vol'), '30')
  })
  await test('taskbar preview follows play and pause, and its buttons work', async () => {
    const shown = () => p.evaluate(() => calls.filter(c => c[0] === 'taskbar_playing').map(c => c[1].on))
    await p.evaluate(() => fire('player', { type: 'playback_changed', status: 'playing' })); await p.waitForFunction(() => calls.findLast(c => c[0] === 'taskbar_playing')[1].on === true); assert.equal(await p.getAttribute('#play', 'aria-label'), 'Pause')
    await p.evaluate(() => fire('media', 'MediaPlayPause')); await p.waitForFunction(() => calls.findLast(c => c[0] === 'taskbar_playing')[1].on === false)
    await p.evaluate(() => fire('media', 'MediaPlayPause')); await p.waitForFunction(() => calls.findLast(c => c[0] === 'taskbar_playing')[1].on === true); const n = (await shown()).length
    await p.evaluate(() => { for (let i = 0; i < 5; i++) fire('player', { type: 'playback_changed', status: 'playing' }) }); assert.equal((await shown()).length, n)
  })
  await test('Windows gets the song, its length and where it is', async () => {
    const last = () => p.evaluate(() => calls.findLast(c => c[0] === 'now_playing')[1]), got = await last()
    assert(got.song.title && got.song.artist && got.song.cover && got.on === true && got.dur > 1000, JSON.stringify(got))
    const n = await p.evaluate(() => { const n = calls.length; for (let i = 0; i < 5; i++) fire('player', { type: 'playback_changed', status: 'playing' }); return calls.slice(n).filter(c => c[0] === 'now_playing').length }); assert.equal(n, 0)
    await p.evaluate(() => fire('player', { type: 'position_sync', position: { position_ms: 61e3, timestamp_ms: Date.now(), speed: 1 } })); assert((await last()).pos >= 61e3)
  })
  await test('events do not rebuild covers', async () => {
    await p.evaluate(() => { window.kept = [...document.querySelectorAll('#art img, #thumb img, #upnext img')]; for (let i = 0; i < 5; i++) fire('player', { type: 'playback_changed', status: 'playing' }) })
    assert(await p.evaluate(() => kept.length === 6 && kept.every(i => i.isConnected)))
  })
  await test('playlist: endless list, play from row, escaped text', async () => {
    await go(p, '#/playlist/p0', '#page .track')
    assert.match(await p.textContent('.hero'), /Tea & windows/)
    await shot(p, 'playlist')
    await p.waitForFunction(() => { document.querySelector('#page').scrollTo(0, 1e6); return document.querySelectorAll('#page .track').length === 130 })
    await p.click('#page .track >> nth=104 >> .num')
    assert.deepEqual((await last(p, '/me/player/play'))[1].body, { context_uri: 'spotify:playlist:p0', offset: { position: 104 } })
    assert.equal(await p.evaluate(() => window.pwned), undefined)
  })
  await test('filter searches the whole playlist', async () => {
    await go(p, '#/playlist/p1', '.bar input'); await p.waitForSelector('#page .track')
    await p.fill('.bar input', 'marble')
    await p.waitForFunction(() => document.querySelectorAll('#page .track').length === 130 && document.querySelectorAll('#page .track:not([hidden])').length === 18)
  })
  await test('drag reorders', async () => {
    await go(p, '#/playlist/p0', '#page .track')
    await p.dragAndDrop('#page .track:nth-child(5)', '#page .track:nth-child(2)')
    await p.waitForFunction(() => window.calls.some(c => c[1]?.body?.range_start != null))
    assert.deepEqual((await last(p, 'range_start'))[1].body, { range_start: 4, insert_before: 1 })
  })
  await test('context menu: queue and add to playlist', async () => {
    await p.waitForSelector('#page .track'); await p.click('#page .track', { button: 'right' }); await shot(p, 'menu')
    await p.click('#menu >> text=Add to queue')
    await p.waitForFunction(() => window.calls.some(c => c[1]?.path?.startsWith('/me/player/queue?uri=')))
    await p.click('#page .track', { button: 'right' }); await p.click('#menu >> text=Add to playlist')
    await p.click('#dlg >> text=Focus'); await p.click('#dlg >> text=Add anyway')
    await p.waitForFunction(() => !document.querySelector('#dlg').open)
    assert.deepEqual((await last(p, '"POST"'))[1].body, { uris: ['spotify:track:t0'] })
  })
  await test('save toggles', async () => {
    await go(p, '#/album/al2', '#page .track'); await shot(p, 'album')
    await p.click('#page .track button[aria-label=Save]')
    await p.waitForSelector('#page .track button.on')
    assert.equal((await last(p, '"PUT"'))[1].path, '/me/library?uris=spotify%3Atrack%3At0')
  })
  await test('search, and pasted links', async () => {
    await p.fill('#q', 'pine'); await p.waitForSelector('text=Best match'); await p.waitForSelector('#page .track'); await shot(p, 'search')
    await p.fill('#q', 'https://open.spotify.com/intl-fi/album/al3?si=x'); await p.waitForSelector('.hero >> text=Soft Machines')
  })
  await test('artist, library, stats, queue', async () => {
    await go(p, '#/artist/ar0', 'text=Singles and EPs'); await shot(p, 'artist')
    for (const t of ['tracks', 'albums']) await go(p, '#/library/' + t, t == 'tracks' ? '#page .track' : '.card')
    await go(p, '#/library/tracks', '.hero >> text=120 songs'); await p.waitForSelector('#page .track'); await p.click('.stick .solid'); await p.waitForFunction(() => calls.findLast(c => c[1]?.path?.startsWith('/me/player/play'))?.[1].body?.context_uri === 'spotify:user:me:collection')
    await p.click('#places >> text=Your stats'); await p.waitForSelector('text=Top artists')
    assert.equal(await p.locator('#places a[aria-current]').textContent(), 'Your stats')
    await go(p, '#/queue', 'text=Up next'); assert.equal(await p.locator('#page .track').count(), 5)
  })
  await test('create a playlist', async () => {
    await go(p, '#/library/playlists', 'text=New playlist'); await p.click('text=New playlist')
    await p.fill('#dlg input', 'Lake road'); await p.click('#dlg >> text=Create')
    await p.waitForFunction(() => location.hash === '#/playlist/p7')
    assert.deepEqual((await last(p, 'Lake road'))[1].body, { name: 'Lake road', public: false })
  })
  await test('settings, light theme, mini size', async () => {
    await p.click('#settings'); await p.waitForSelector('text=Volume levelling'); await shot(p, 'settings'); await p.click('[role=tab] >> text=App'); await p.waitForSelector('text=You have version 1.2.3'); assert(await p.isHidden('text=Volume levelling')); await p.fill('.settings input[type=search]', 'zzz'); await p.waitForSelector('text=No setting with that name')
    await p.fill('.settings input[type=search]', 'exclusive'); assert.equal(await p.locator('.opt:visible').count(), 1)
    await p.check('.opt:has-text("Exclusive") input'); assert.deepEqual((await last(p, 'player_options'))[1], { normalization: 'auto', exclusive: true })
    await p.fill('.settings input[type=search]', 'best sound'); const best = p.locator('.opt:has-text("Best sound") input'); assert(!await best.isChecked()); await best.check(); assert.deepEqual((await last(p, 'player_options'))[1], { normalization: 'off', exclusive: true })
    await best.uncheck(); assert.deepEqual((await last(p, 'player_options'))[1], { normalization: 'auto', exclusive: true }); await p.fill('.settings input[type=search]', 'exclusive'); await p.uncheck('.opt:has-text("Exclusive") input')
    // Other apps, the equalizer and the fade go on.
    await p.fill('.settings input[type=search]', 'best sound'); await best.check(); assert.deepEqual((await last(p, 'player_options'))[1], { normalization: 'off', exclusive: false })
    await p.fill('.settings input[type=search]', ''); await p.click('[role=tab] >> text=Look'); await p.click('.settings .pairs [aria-label=Violet]'); await p.waitForSelector('.settings .pairs [aria-label=Violet][aria-pressed=true]'); await p.click('.looks >> text=Paper'); await p.waitForSelector('.looks [aria-pressed=true] >> text=Paper'); assert.equal(await p.$eval('.opt.wide', e => getComputedStyle(e).color), await p.$eval('body', e => getComputedStyle(e).color))
    await go(p, '#/home', '.card'); await shot(p, 'light')
    await p.setViewportSize({ width: 340, height: 600 }); assert(await p.isHidden('main')); assert(await p.isVisible('#play') && await p.isVisible('#mini') && await p.isVisible('#close')); await shot(p, 'mini')
    const r = await p.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])
    assert(r[0] <= 340 && r[1] <= 600, 'overflow ' + r)
  })
  await test('sidebar: kinds, drop on a playlist, panel toggle, update', async () => {
    await p.setViewportSize({ width: 1280, height: 820 })
    await go(p, '#/album/al1', '#page .track')
    await p.dragAndDrop('#page .track >> nth=1', '#shelf >> text=Kitchen loud')
    await p.click('#dlg >> text=Add anyway'); await p.waitForSelector('text=Added to Kitchen loud')
    assert.deepEqual((await last(p, '/playlists/p1/items'))[1].body, { uris: ['spotify:track:t1'] })
    await p.click('#kinds >> text=Albums'); await p.waitForSelector('#shelf >> text=Copper Sky')
    await p.click('#view'); assert(await p.isHidden('#panel')); await p.click('#view'); assert(await p.isVisible('#panel'))
    await p.click('#min'); assert(await last(p, 'minimize'))
    await p.click('text=Update to 9.9.9'); assert(await last(p, 'update_install'))
  })
  await test('sign out: goes back to setup', async () => {
    const q = await open(); await q.waitForSelector('.card'); await go(q, '#/settings/app', 'text=Your Spotify account'); await q.click('text=Sign out'); await q.waitForSelector('#dlg .steps'); assert(await last(q, 'logout')); await q.close()
  })
  await test('aurora: sky draws, covers fly and lean, simple effects stop it', async () => {
    const q = await open(); await q.waitForSelector('.card'); await go(q, '#/theme/themes', '.looks'); await q.click('.looks >> text=Aurora'); await q.waitForSelector('#sky:not([hidden])')
    await go(q, '#/home', '.lists .card'); await q.hover('.lists .card >> nth=1'); await q.waitForFunction(() => document.querySelectorAll('.lists .pic')[1].style.transform.includes('perspective'))
    await q.click('.lists .card a >> nth=1'); await q.waitForFunction(() => document.querySelector('.hero .pic')?.style.viewTransitionName === 'cover'); await q.waitForFunction(() => document.querySelector('.hero .pic').style.viewTransitionName === '')
    // The cover travels to full screen and back, also with quick presses.
    await q.evaluate(() => { for (const k of ['f', 'f']) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })) }); await q.waitForSelector('body.zen'); await q.waitForFunction(() => !document.querySelector('#art').style.viewTransitionName)
    assert(await q.isVisible('#silk')); await q.keyboard.press('Escape'); await q.waitForSelector('body:not(.zen)'); await q.waitForSelector('#silk', { state: 'hidden' }); await q.waitForFunction(() => { const c = window.calls.findLast(c => c[0] === 'fullscreen'); return c[1] === false })
    // The mark in the sidebar follows the mouse and comes home. Paused, the sky stands still.
    const mark = () => q.evaluate(() => { const m = parseFloat(getComputedStyle(document.querySelector('#places'), '::before').top), top = s => document.querySelector(s).offsetTop; return [Math.abs(m - top('#places [aria-current]')) < 1, Math.abs(m - top('#places a:last-child')) < 1] })
    await go(q, '#/home', '.lists .card'); await q.hover('#places a:last-child'); await q.waitForTimeout(700); assert.deepEqual(await mark(), [false, true]); await q.mouse.move(700, 300); await q.waitForTimeout(700); assert.deepEqual(await mark(), [true, false])
    await q.evaluate(() => { document.body.classList.remove('going'); window.draws = 0; const p = WebGLRenderingContext.prototype, d = p.drawArrays; p.drawArrays = function (...a) { window.draws++; return d.apply(this, a) } }); await q.waitForTimeout(4500); const d = await q.evaluate(() => window.draws); await q.waitForTimeout(700); assert.equal(await q.evaluate(() => window.draws), d)
    // A page wears its cover's colors and gives them back. Albums stand in a row, the middle one in front.
    const glow = () => q.evaluate(() => getComputedStyle(document.querySelector('#page')).getPropertyValue('--glow')), song = await q.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--glow'))
    await go(q, '#/artist/ar0', '.hero.wide'); await q.waitForSelector('#page.tinted'); assert.notEqual(await glow(), song); await go(q, '#/library/albums', '.flow .card'); await q.waitForSelector('#page:not(.tinted)'); assert.equal(await glow(), song)
    const front = i => q.waitForFunction(i => { const z = [...document.querySelectorAll('.flow .card')].map(c => new DOMMatrix(getComputedStyle(c).transform).m43); return z.filter(v => v > 60).length === 1 && z[0] > 60 === i }, i)
    await front(true); await q.click('[aria-label="More: Flip through"]'); await front(false)
    // Quick clicks through pages end on the last one.
    await q.evaluate(async () => { for (const x of ['#/library/playlists', '#/queue', '#/dj', '#/album/al1']) { location.hash = x; await new Promise(r => setTimeout(r, 30)) } }); await q.waitForSelector('.hero >> text=Paper Lanterns'); await q.waitForSelector('#page .track')
    await go(q, '#/theme/motion', '.opt'); await q.check('.opt:has-text("Simple effects") input'); await q.waitForSelector('#sky', { state: 'hidden' }); assert.deepEqual(await q.evaluate(() => document.getAnimations().filter(a => a.animationName).map(a => a.animationName + a.effect.pseudoElement)), []); await q.close()
  })
  await test('layout: rows move sideways, panels sized by dragging, dates in wide windows', async () => {
    const q = await open(); await q.waitForSelector('.repeat .card'); const wide = s => q.$eval(s, e => e.offsetWidth)
    assert(await q.isDisabled('[aria-label="Back: On repeat this month"]')); await q.click('[aria-label="More: On repeat this month"]'); await q.waitForFunction(() => document.querySelector('.repeat .row1').scrollLeft > 200); assert(await q.isEnabled('[aria-label="Back: On repeat this month"]'))
    const drag = async (s, dx) => { const b = await q.locator(s + ' .grip').boundingBox(); await q.mouse.move(b.x + 4, 300); await q.mouse.down(); await q.mouse.move(b.x + 4 + dx, 300, { steps: 4 }); await q.mouse.up() }
    await drag('#side', 60); assert.equal(await wide('#side'), 336); await drag('#panel', -70); assert.equal(await wide('#panel'), 370)
    await q.reload(); await q.waitForSelector('.card'); assert.deepEqual([await wide('#side'), await wide('#panel')], [336, 370])
    await drag('#side', -250); assert.equal(await wide('#side'), 72); await drag('#side', 200); assert.equal(await wide('#side'), 272); await q.dblclick('#panel .grip'); assert.equal(await wide('#panel'), 300)
    await go(q, '#/playlist/p0', '#page .track'); await q.waitForSelector('#page .when', { state: 'attached' }); assert(await q.isHidden('#page .when >> nth=0')); await q.setViewportSize({ width: 1700, height: 900 }); await q.waitForSelector('#page .when >> text=2025'); await q.close()
  })
  await test('customize: looks, darkness, sizes, saved for next time', async () => {
    await p.click('#customize'); await p.click('.looks >> text=Black'); await p.waitForSelector('.looks [aria-pressed=true] >> text=Black')
    assert.equal(await p.evaluate(() => getComputedStyle(document.body).backgroundColor), 'color(srgb 0 0 0)')
    await p.click('text=Colors'); await p.fill('.slide:has-text("Darkness") input', '80'); await p.click('text=Shape and text'); await p.check('.opt:has-text("Compact lists") input'); await shot(p, 'customize')
    assert.deepEqual(await p.evaluate(() => { const { dark, glow, compact } = JSON.parse(localStorage.prefs); return [dark, glow, compact] }), [80, 0, true])
    await p.click('[role=tab] >> text=Themes'); await p.click('.looks >> text=Kaiku'); await p.waitForSelector('.looks [aria-pressed=true] >> text=Kaiku'); await go(p, '#/album/al1', '#page .track'); await shot(p, 'compact')
  })
  await test('themes: ready-made, own picture, save, share, add, code, way back', async () => {
    for (const t of ['Aurora', 'Graphite', 'Silver', 'Cyberpunk', 'Idol stage', 'Old school', 'Terminal']) {
      await go(p, '#/theme', '.looks'); await p.click(`.looks >> text=${t}`); await p.waitForSelector(`.looks [aria-pressed=true] >> text=${t}`); await p.waitForTimeout(shots ? 900 : 50)
      await shot(p, 'theme-' + t.split(' ')[0].toLowerCase()); await go(p, '#/home', '.card'); await p.waitForTimeout(shots ? 900 : 50); await shot(p, 'home-' + t.split(' ')[0].toLowerCase())
    }
    await go(p, '#/theme/back', 'text=Behind everything')
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
    await p.setInputFiles('.opt:has-text("picture or video") input[type=file]', { name: 'a.png', mimeType: 'image/png', buffer: png }); await p.waitForSelector('#cover canvas'); assert.equal(await p.evaluate(() => document.documentElement.dataset.back), 'image')
    await p.setInputFiles('.opt:has-text("Sticker picture") input', { name: 'a.png', mimeType: 'image/png', buffer: png }); await p.waitForSelector('#sticker img', { state: 'attached' })
    await p.click('[role=tab] >> text=Sounds'); await p.waitForSelector('text=Your own sounds')
    await p.click('[role=tab] >> text=Code'); await p.fill('#maker textarea', '.card{rotate:3deg}#nope{'); await p.click('[role=tab] >> text=Themes')
    await p.click('text=Save theme'); await p.fill('#dlg input', 'Mine'); await p.click('#dlg .solid'); await p.click('[aria-label="Share Mine"]')
    await p.waitForFunction(() => calls.some(c => c[0] === 'save_theme')); const data = (await last(p, 'save_theme'))[1].data, t = JSON.parse(data)
    assert(t.files.image && t.files.sticker && t.look.css.includes('3deg'))
    await p.keyboard.press('Control+Shift+R'); await p.waitForFunction(() => document.documentElement.dataset.frame === 'glass' && !document.querySelector('#sticker img') && !JSON.parse(localStorage.prefs).css)
    // Someone else's file: bad values are dropped, code only with consent.
    Object.assign(t, { name: '<img src=x onerror=window.pwned=1>' }); Object.assign(t.look, { accent: 'red;}', round: 1e9, frame: '__proto__', evil: 1 }); t.files.evil = t.files.image; t.files.sticker = 'data:image/svg+xml;base64,AAAA'
    await p.setInputFiles('[aria-label="Theme file"]', { name: 'x.kaikutheme', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(t)) }); await p.click('text=Add without code')
    await p.waitForSelector('.own >> nth=1'); const now = await p.evaluate(() => JSON.parse(localStorage.prefs)); assert.deepEqual([now.accent, now.round, now.frame, now.css, now.evil], ['#ff7a59', 150, 'glass', '', undefined])
    assert(!await p.evaluate(() => window.pwned || document.querySelector('#sticker img')))
    await p.reload(); await p.waitForSelector('#cover canvas'); assert.equal(await p.evaluate(() => JSON.parse(localStorage.prefs).back), 'image')
    await p.setInputFiles('[aria-label="Theme file"]', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('nope') }).catch(async () => { await go(p, '#/theme/themes', '.looks'); await p.setInputFiles('[aria-label="Theme file"]', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('nope') }) }); await p.waitForSelector('#toast >> text=isn’t a Kaiku theme')
    await p.keyboard.press('Control+Shift+R'); await p.waitForSelector('.looks [aria-pressed=true] >> text=Kaiku')
    await p.evaluate(() => fire('player', { type: 'playback_state', status: 'playing', is_active: true, item: entity(0), position: { position_ms: 75000, timestamp_ms: Date.now(), speed: 1 }, volume: 62, options: { shuffle: false, repeat: 'off' } })); await go(p, '#/home', '.card'); await p.waitForSelector('#cover canvas'); await p.waitForTimeout(shots ? 900 : 0); await shot(p, 'home-cover')
  })
  await test('video background: plays silent, stops for simple effects, saved', async () => {
    await go(p, '#/settings/look', '.settings .looks'); await p.click('.opt:has-text("Background") button >> text=Change'); await p.waitForSelector('text=Behind everything')
    const clip = Buffer.from(await p.evaluate(() => new Promise(done => {
      const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = 320; c.height = 200
      const r = new MediaRecorder(c.captureStream(20), { mimeType: 'video/webm' }), t = setInterval(() => { g.fillStyle = `hsl(${Date.now() / 5 % 360} 60% 45%)`; g.fillRect(0, 0, 320, 200) }, 40)
      r.ondataavailable = async e => done([...new Uint8Array(await e.data.arrayBuffer())]); r.start(); setTimeout(() => { r.stop(); clearInterval(t) }, 700)
    })))
    await p.setInputFiles('.opt:has-text("picture or video") input[type=file]', { name: 'a.webm', mimeType: 'video/webm', buffer: clip })
    await p.waitForFunction(() => { const v = document.querySelector('#cover video'); return v && v.muted && !v.paused && v.currentTime > 0 }); assert(await p.isHidden('.slide:has-text("Blur")')); await shot(p, 'video')
    await p.click('[role=tab] >> text=Motion'); await p.check('.opt:has-text("Simple effects") input'); await p.waitForFunction(() => document.querySelectorAll('#cover video').length === 1 && document.querySelector('#cover video').paused); await p.uncheck('.opt:has-text("Simple effects") input')
    await p.reload(); await p.waitForSelector('#cover video'); await p.keyboard.press('Control+Shift+R'); await p.waitForFunction(() => !document.querySelector('#cover video'))
    await p.evaluate(() => fire('player', { type: 'playback_state', status: 'playing', is_active: true, item: entity(0), position: { position_ms: 75000, timestamp_ms: Date.now(), speed: 1 }, volume: 62, options: { shuffle: false, repeat: 'off' } }))
  })
  await test('equalizer: preset and band', async () => {
    await p.click('#equalizer'); await p.click('#dlg >> text=More bass'); await p.fill('#bands input >> nth=9', '3')
    // The curve runs from the middle of the top knob position to the middle of the bottom one.
    const [svg, input] = await p.evaluate(() => ['svg', 'input'].map(s => { const r = document.querySelector('#bands ' + s).getBoundingClientRect(); return [r.top, r.bottom] }))
    assert(Math.abs(svg[0] - input[0] - 7) < 1.5 && Math.abs(input[1] - svg[1] - 7) < 1.5, `${svg} ${input}`)
    await p.waitForFunction(() => document.querySelector('.live i:nth-child(2)').style.transform.startsWith('scaleY(0.9'))
    await shot(p, 'eq')
    assert.deepEqual((await last(p, '"save":true'))[1].eq, { on: true, gains: [9, 8, 6, 3, 0, 0, 0, 0, 0, 3] })
    assert(await p.locator('#equalizer.on').count()); assert.equal(await p.locator('#dlg .chip[aria-pressed=true]').count(), 0)
    // Drawing: one quick stroke sets every band on its way, a double click puts one back to 0.
    const g = await p.locator('#bands svg').boundingBox(), spot = (i, db) => [g.x + g.width * (i + .5) / 10, g.y + g.height * (12 - db) / 24], now = async () => (await last(p, '"save":true'))[1].eq.gains
    await p.mouse.move(...spot(0, 9)); await p.mouse.down(); await p.mouse.move(...spot(9, 0)); await p.mouse.up(); assert.deepEqual(await now(), [9, 8, 7, 6, 5, 4, 3, 2, 1, 0])
    await p.mouse.dblclick(...spot(0, 5)); assert.equal((await now())[0], 0)
    await p.click('#dlg >> text=More bass'); await p.focus('#bands input >> nth=9'); for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowUp')
    assert.deepEqual(await now(), [9, 8, 6, 3, 0, 0, 0, 0, 0, 3])
    await p.fill('[aria-label="Preset name"]', 'Mine'); await p.click('text=Save preset'); await p.waitForSelector('#dlg .chip[aria-pressed=true] >> text=Mine')
    await p.click('#dlg >> text=Late night'); await p.waitForSelector('#dlg .chip[aria-pressed=true] >> text=Late night'); assert.equal(await p.inputValue('#bands input >> nth=0'), '-7')
    await p.click('#dlg >> text=Done')
  })
  await test('screensaver: comes after five quiet minutes, goes at a touch', async () => {
    const q = await browser.newPage({ bypassCSP: true, viewport: { width: 1280, height: 820 } }); await q.clock.install(); await q.addInitScript(fake); await q.addInitScript(() => { localStorage.prefs ??= '{"rest":true}' }); await q.goto(url); await q.clock.runFor(1500); await q.waitForSelector('.card')
    await q.clock.runFor(4 * 60e3); assert(!await q.isVisible('#clock')); await q.clock.runFor(80e3); await q.waitForSelector('.rest.zen #clock'); assert(await q.isHidden('#dock') && await q.isVisible('#art'))
    await q.mouse.move(200, 200); await q.waitForSelector('body:not(.rest):not(.zen)'); assert(await q.isVisible('#dock') && await q.isVisible('.card')); await q.close()
  })
  await test('opening: builds block by block once, not again on the next page, and not with simple effects', async () => {
    const q = await open(), names = () => q.evaluate(() => document.getAnimations().map(a => a.animationName)); await q.waitForSelector('.card'); assert((await names()).includes('tile'))
    await q.waitForSelector('html:not(.opening)', { state: 'attached' }); await go(q, '#/library/albums', '.card'); assert(!(await names()).includes('tile'))
    await q.evaluate(async () => (await import('./theme.js')).look({ lite: true })); await q.reload(); await q.waitForSelector('.card'); assert.equal((await names()).filter(n => ['tile', 'block', 'slide'].includes(n)).length, 0); await q.close()
  })
  await test('help: tips with keys, search in the sidebar, Ctrl+F, shortcuts, no internet', async () => {
    const q = await open(); await q.waitForSelector('.card'); await q.waitForSelector('html:not(.opening)', { state: 'attached' })
    await q.hover('#words'); await q.waitForSelector('#tip:popover-open >> text=LyricsY'); await q.hover('#mini'); await q.waitForSelector('#tip >> text=Mini player'); const box = await q.locator('#tip').boundingBox(); assert(box.y + box.height < 760 && box.x + box.width <= 1280)
    await q.mouse.down(); await q.waitForSelector('#tip', { state: 'hidden' }); await q.mouse.move(600, 300); await q.mouse.up()
    await q.click('#places >> text=Search'); await q.waitForSelector('text=Browse by genre'); assert.equal(await q.evaluate(() => document.activeElement.id), 'q'); assert.equal(await q.locator('#places a[aria-current]').textContent(), 'Search')
    await go(q, '#/playlist/p1', '#page .track'); await q.focus('#page'); await q.keyboard.press('Control+f'); assert.equal(await q.evaluate(() => document.activeElement.ariaLabel), 'Find in this list')
    await q.focus('#page'); await q.keyboard.press('Shift+?'); await q.waitForSelector('#set-keys:not([hidden]) >> text=Find in a list')
    await q.context().setOffline(true); await q.waitForSelector('#offline:not([hidden])'); await q.context().setOffline(false); await q.waitForSelector('#offline', { state: 'hidden' }); await q.close()
  })
  // Waits for real seconds, so it runs next to the rest.
  const radio = test('a song from search goes on with similar music, not the other results', async () => {
    const q = await open(); await q.waitForFunction(() => /This PC/.test(document.querySelector('#device').textContent)); await go(q, '#/search/track/gold', '#page .track')
    const starts = () => q.evaluate(() => calls.filter(c => c[1]?.cmd?.uri || c[1]?.path?.startsWith('/me/player/play')).map(c => c[1].cmd?.uri ?? c[1].body.uris)), queued = () => q.evaluate(() => calls.filter(c => c[1]?.path?.startsWith('/me/player/queue?uri=')).map(c => decodeURIComponent(c[1].path.split('=')[1])))
    const plays = (i, ms) => q.evaluate(([i, ms]) => fire('player', { type: 'playback_state', status: 'playing', is_active: true, item: entity(i), position: { position_ms: ms, timestamp_ms: Date.now(), speed: 1 }, volume: 50, options: { shuffle: false, repeat: 'off' } }), [i, ms]), upcoming = list => q.evaluate(l => fire('player', { type: 'queue_changed', upcoming: l.map(([i, source]) => ({ item: entity(i), source })) }), list)
    await plays(9, 0)
    // Spotify adds its own: nothing else is needed.
    await q.click('#page .track >> nth=0 >> .num'); await plays(0, 0); await upcoming([[5, 'autoplay']]); await q.waitForTimeout(3500); assert.deepEqual(await starts(), ['spotify:track:t0']); assert.equal(await q.locator('#upnext .track').count(), 1)
    // It adds nothing: Kaiku does. The song itself is never started again.
    await q.click('#page .track >> nth=1 >> .num'); await plays(1, 20000); await upcoming([]); await q.waitForFunction(() => document.querySelectorAll('#upnext .track').length > 5); assert(await q.evaluate(() => calls.some(c => decodeURIComponent(c[1]?.path ?? '').includes('genre:"dream pop" year:2020-2030'))))
    await go(q, '#/queue', '#page .track >> nth=5'); const next = await q.$$eval('#page .track', t => t.map(x => x.dataset.uri)).then(u => u.filter(x => x !== 'spotify:track:t1')); assert.equal(new Set(next).size, next.length)
    await q.waitForTimeout(5100); assert.deepEqual(await queued(), [], 'too early')
    // Near its end one song joins the queue, and only one.
    await plays(1, 175000); await q.waitForFunction(() => calls.some(c => c[1]?.path?.startsWith('/me/player/queue?uri=')), null, { timeout: 7000 }); const i = +next[0].match(/\d+$/)[0]; await upcoming([[i, 'queue']]); await q.waitForTimeout(5100); assert.deepEqual(await queued(), [next[0]]); assert.deepEqual(await starts(), ['spotify:track:t0', 'spotify:track:t1'])
    // Next goes on with the rest as one list.
    await plays(i, 0); await upcoming([]); await q.click('#next'); await q.waitForFunction(() => calls.some(c => c[1]?.path?.startsWith('/me/player/play'))); assert.deepEqual((await starts()).at(-1), next.slice(1)); await q.close()
  })
  const ignored = test('a player that ignores a song gets it through Spotify', async () => {
    const q = await open(); await q.waitForFunction(() => /This PC/.test(document.querySelector('#device').textContent)); await q.evaluate(() => { window.deaf = true; fire('player', { type: 'auth_state', logged_in: true, is_active: true, device_name: 'Kaiku' }) }); await go(q, '#/search/track/gold', '#page .track')
    await q.click('#page .track >> nth=2 >> .num'); await q.waitForFunction(() => calls.some(c => c[1]?.path?.startsWith('/me/player/play'))); assert.deepEqual((await last(q, '/me/player/play'))[1].body, { uris: ['spotify:track:t2'] }); await q.close()
  })
  await test('undo: removed songs go back where they were, and a removed heart returns', async () => {
    const q = await open(); await q.waitForSelector('.card'); await go(q, '#/playlist/p0', '#page .track')
    const at = i => q.locator('#page .track').nth(i).locator('.len'); await at(2).click({ modifiers: ['Control'] }); await at(3).click({ modifiers: ['Control'] }); await at(6).click({ modifiers: ['Control'] })
    await q.click('.picks [aria-label="Remove…"]'); await q.click('#dlg .solid'); await q.click('#toast >> text=Undo'); await q.waitForFunction(() => calls.filter(c => c[1]?.method === 'POST' && c[1].path.includes('/items')).length === 2)
    assert.deepEqual(await q.evaluate(() => calls.filter(c => c[1]?.method === 'POST' && c[1].path.includes('/items')).map(c => c[1].body)), [{ uris: ['spotify:track:t2', 'spotify:track:t3'], position: 2 }, { uris: ['spotify:track:t6'], position: 6 }])
    await go(q, '#/library/tracks', '#page .track'); await q.click('#page .track >> nth=0 >> [aria-label=Save]'); await q.waitForSelector('#page .track >> nth=0 >> [aria-label=Save]:not(.on)'); await q.click('#toast >> text=Undo'); await q.waitForSelector('#page .track >> nth=0 >> [aria-label=Save].on'); await q.close()
  })
  await test('window: its close button stays in view at every width', async () => {
    const q = await open(); await q.waitForSelector('#update:not([hidden])')
    for (const layout of ['side', 'top']) for (const width of [761, 800, 861, 901, 1001, 1121, 1261]) {
      await q.setViewportSize({ width, height: 700 }); await q.evaluate(l => { document.documentElement.dataset.layout = l; document.querySelector('#offline').hidden = false }, layout)
      const b = await q.locator('#close').boundingBox(); assert(b.x + b.width <= width, `${layout} ${width}: ${b.x + b.width - width} past the edge`)
    }
    await q.close()
  })
  await test('liquid glass: rows slide under the sidebar, lenses fit, light and dark, simple effects', async () => {
    const q = await open(); await q.waitForSelector('.card'); await go(q, '#/theme/themes', '.looks'); await q.click('.looks >> text="Liquid glass"'); await go(q, '#/home', '.row1 .card')
    await q.waitForFunction(() => ['#dock', '#side', '#q', '#window'].every(s => document.querySelector(s).matches('.bent'))); const glass = () => q.$eval('#side', e => getComputedStyle(e).backdropFilter); assert.equal(await glass(), 'none', 'nothing under it yet')
    const edge = await q.$eval('#side', e => e.getBoundingClientRect().right), row = q.locator('#page .repeat .row1'), left = i => row.locator('.card').nth(i).evaluate(e => e.getBoundingClientRect().left)
    assert(await left(0) >= edge); const seen = await row.evaluate(r => { const end = r.getBoundingClientRect().right; return [...r.children].filter(c => c.getBoundingClientRect().right <= end).length })
    await q.click('[aria-label="More: On repeat this month"]'); await q.waitForFunction(() => document.querySelector('#page .repeat .row1').scrollLeft > 300); await q.waitForTimeout(600); assert(await left(0) < edge); assert(await left(seen) >= edge, 'a card was skipped'); assert.match(await glass(), /url\(.*#lens-side/)
    const tone = () => q.$eval('#lens-side feFuncR', e => e.getAttribute('tableValues')), dark = await tone(); await go(q, '#/theme/colors', '#page select, #page .opt'); await q.evaluate(async () => (await import('./theme.js')).look({ theme: 'light' })); assert.notEqual(await tone(), dark)
    await q.evaluate(async () => (await import('./theme.js')).look({ lite: true })); assert.equal(await q.$eval('#side', e => getComputedStyle(e).backdropFilter), 'none')
    // With things flying behind it the glass has no live blur, so it needs its own colour.
    for (const frame of ['liquid', 'glass']) { await q.evaluate(async frame => (await import('./theme.js')).look({ lite: false, fx: 'notes', frame }), frame); const [blur, back] = await q.$eval('#dock', e => [getComputedStyle(e).backdropFilter, getComputedStyle(e).backgroundColor]); assert.equal(blur, 'none'); assert(+back.match(/[\d.]+(?=\)$)/) > .8, frame + ' ' + back) }
    await q.evaluate(async () => (await import('./theme.js')).look({ fx: 'none', frame: 'liquid' }))
    for (const width of [761, 1001, 1121, 1261]) { await q.setViewportSize({ width, height: 700 }); const b = await q.locator('#close').boundingBox(); assert(b.x + b.width <= width, `${width}: past the edge`) }
    await q.close()
  })
  await test('speed: pages load from the press on, refused playlists are remembered', async () => {
    const q = await open(); await q.waitForSelector('#page .artists .card'); const asked = s => q.evaluate(s => calls.filter(c => c[0] === 'api' && c[1].path.includes(s)).length, s)
    await go(q, '#/settings', '.opt'); await go(q, '#/home', '.card'); assert.equal(await asked('/playlists/hidden'), 1)
    await q.locator('#page .artists .card a').first().scrollIntoViewIfNeeded(); await q.hover('#page .artists .card a >> nth=0'); await q.mouse.down(); await q.waitForFunction(() => calls.some(c => c[1]?.path?.startsWith('/search?q=artist'))); assert.equal(await q.evaluate(() => location.hash), '#/home')
    await q.mouse.up(); await q.waitForSelector('#page:not([aria-busy]) .hero.wide'); assert.equal(await asked('/search?q=artist'), 1)
    await q.close()
  })
  await test('gaming mode: a switch, no effects during a game, keys from inside it', async () => {
    const q = await open(); await go(q, '#/theme/themes', '.looks'); await q.click('.looks >> text=Aurora'); await q.waitForSelector('#sky:not([hidden])')
    await go(q, '#/settings', '[role=tab]'); await q.click('[role=tab] >> text=App'); await q.check('.opt:has-text("Gaming mode") input'); assert.deepEqual(await last(q, 'set_game'), ['set_game', { on: true }])
    await q.evaluate(() => fire('game', true)); await q.waitForSelector('#sky', { state: 'hidden' }); assert.equal(await q.evaluate(() => document.getAnimations().filter(a => a.animationName).length), 0); assert.equal(await q.evaluate(() => JSON.parse(localStorage.prefs).lite), false)
    const vol = () => q.$eval('#vol', e => +e.value), was = await vol(); await q.evaluate(() => fire('media', 'ArrowDown')); await q.waitForFunction(v => +document.querySelector('#vol').value === v, was - 5)
    await q.evaluate(() => fire('game', false)); await q.waitForSelector('#sky:not([hidden])'); await q.close()
  })
  await test('settings: open Kaiku instead of Spotify, and back off when that fails', async () => {
    const q = await open(); await go(q, '#/settings', '[role=tab]'); await q.click('[role=tab] >> text=App'); const box = '.opt:has-text("Open Kaiku instead") input'
    await q.check(box); assert.deepEqual(await last(q, 'set_stand_in'), ['set_stand_in', { on: true }]); assert(await q.isChecked(box))
    await q.uncheck(box); await q.evaluate(() => { window.noSpotify = true }); await q.click(box); await q.waitForSelector('text=No Spotify shortcut found.'); await q.waitForSelector(box + ':not(:checked)'); await q.close()
  })
  await test('like Spotify: play buttons pause, the queue keeps its playlist, liked songs are a list, shuffle and repeat stay', async () => {
    const q = await open(), wait = f => q.waitForFunction(f), sent = () => q.evaluate(() => calls.filter(c => c[0] === 'player_send').map(c => c[1].cmd.command)), body = () => last(q, '/me/player/play').then(c => c[1].body)
    const state = (i, context, status = 'playing') => q.evaluate(([i, uri, status]) => fire('player', { type: 'playback_state', status, is_active: true, item: entity(i), context: { uri }, position: { position_ms: 9000, timestamp_ms: Date.now(), speed: 1 }, volume: 50, options: { shuffle: true, repeat: 'context' } }), [i, context, status])
    const upcoming = (from, n, source = 'context') => q.evaluate(([from, n, source]) => fire('player', { type: 'queue_changed', upcoming: Array.from({ length: n }, (_, i) => ({ source, item: entity(from + i) })) }), [from, n, source])
    await wait(() => /This PC/.test(document.querySelector('#device').textContent))
    // Chosen before anything plays: used at the start.
    await q.click('#shuffle'); await q.click('#repeat'); await go(q, '#/playlist/p1', '#page .track'); await q.click('#page .track >> nth=3 >> .num'); await wait(() => calls.some(c => c[1]?.path?.startsWith('/me/player/repeat')))
    assert.equal((await last(q, '/me/player/shuffle'))[1].path, '/me/player/shuffle?state=true&device_id=dev1'); assert.equal((await last(q, '/me/player/repeat'))[1].path, '/me/player/repeat?state=context')
    // The same buttons pause what plays, only in the list it plays from.
    await state(3, 'spotify:playlist:p1'); await q.waitForSelector('.stick .solid >> text=Pause'); assert.match(await q.getAttribute('#page .track >> nth=3 >> .num', 'aria-label'), /^Pause/)
    await q.click('.stick .solid'); assert.equal((await sent()).at(-1), 'pause'); await state(3, 'spotify:playlist:p1', 'paused'); await q.waitForSelector('.stick .solid >> text=Play'); await q.click('#page .track >> nth=3 >> .num'); assert.equal((await sent()).at(-1), 'play'); await state(3, 'spotify:playlist:p1')
    await go(q, '#/playlist/p2', '#page .track'); assert.match(await q.getAttribute('#page .track >> nth=3 >> .num', 'aria-label'), /^Play/)
    // Ten songs is all Soloist tells by itself.
    await upcoming(4, 10); assert.equal((await sent()).at(-1), 'get_queue'); await upcoming(4, 30); await upcoming(5, 10); await go(q, '#/queue', '#page .track'); assert.equal(await q.locator('#page .track').count(), 30)
    await q.click('#page .track >> nth=20 >> .num'); await wait(() => calls.findLast(c => c[1]?.path?.startsWith('/me/player/play'))[1].body.offset.uri === 'spotify:track:t24'); assert.deepEqual(await body(), { context_uri: 'spotify:playlist:p1', offset: { uri: 'spotify:track:t24' } })
    // Songs added by hand aren't in the playlist.
    await upcoming(50, 3, 'queue'); await q.click('#page .track >> nth=2 >> .num'); assert.equal((await sent()).at(-1), 'skip_next'); await state(50, 'spotify:playlist:p1'); await upcoming(51, 2, 'queue'); await q.waitForFunction(() => calls.filter(c => c[1]?.cmd?.command === 'skip_next').length === 2)
    // Liked songs, and the songs themselves when Spotify refuses the list.
    await go(q, '#/library/tracks', '#page .track'); await q.click('#page .track >> nth=4 >> .num'); await wait(() => calls.findLast(c => c[1]?.path?.startsWith('/me/player/play'))[1].body.context_uri?.endsWith(':collection')); assert.deepEqual(await body(), { context_uri: 'spotify:user:me:collection', offset: { uri: 'spotify:track:t4' } })
    await q.evaluate(() => { window.unlisted = true }); await q.click('#page .track >> nth=5 >> .num'); await wait(() => calls.findLast(c => c[1]?.path?.startsWith('/me/player/play'))[1].body.uris?.[0] === 'spotify:track:t5')
    await q.reload(); await q.waitForSelector('.card, .track'); assert.equal(await q.getAttribute('#shuffle', 'aria-pressed'), 'true'); await q.close()
  })
  await test('liked songs are a playlist: sidebar, Home and Library', async () => {
    const q = await open(), at = '#shelf .item >> nth=0'; await q.waitForSelector('.lists .card'); await q.waitForSelector('#shelf .item'); assert(await q.locator(at).isVisible()); assert.match(await q.locator(at).textContent(), /^Liked songs/); assert.match(await q.locator('.lists .card').first().textContent(), /^Liked songs/)
    await q.waitForFunction(() => /This PC/.test(document.querySelector('#device').textContent)); await q.locator('.lists .card').first().hover(); await shot(q, 'liked'); await q.locator('.lists .card .go').first().click(); await q.waitForFunction(() => calls.findLast(c => c[1]?.path?.startsWith('/me/player/play'))?.[1].body.context_uri === 'spotify:user:me:collection')
    await go(q, '#/library/playlists', '#page .card'); await q.waitForFunction(() => document.querySelectorAll('#page .card').length === 5); await shot(q, 'liked2'); await q.click('#page .card.liked a'); await q.waitForSelector('.hero.liked'); assert.equal(await q.locator('#shelf [aria-current]').textContent(), 'Liked songsYour saved tracks'); await q.close()
  })
  await test('size sliders show their default and go back to it', async () => {
    const q = await open(); await go(q, '#/settings/layout', '#set-layout'); const row = q.locator('#set-layout .opt.slide:has-text("Sidebar width")'), side = () => q.evaluate(() => document.querySelector('#side').offsetWidth), was = await side()
    assert.match(await row.textContent(), /Default: 276 px/); assert(await row.locator('button').isHidden())
    await row.locator('input').fill('340'); await q.waitForFunction(w => document.querySelector('#side').offsetWidth > w, was); await shot(q, 'reset')
    await row.locator('button').click(); assert.equal(await row.locator('output').textContent(), '276 px'); assert(await row.locator('button').isHidden()); await q.waitForFunction(w => document.querySelector('#side').offsetWidth === w, was); await q.close()
  })
  await test('settings: fade between songs; an old weak preset becomes the strong one', async () => {
    const q = await open('?oldbass'); await q.waitForFunction(() => calls.some(c => c[0] === 'set_eq')); assert.deepEqual((await last(q, 'set_eq'))[1].eq, { on: true, gains: [9, 8, 6, 3, 0, 0, 0, 0, 0, 0] })
    await go(q, '#/settings/sound', '[aria-label=Preset]'); const fade = q.locator('.opt:has-text("Fade between songs")'); assert.equal(await fade.locator('output').textContent(), 'Off'); await fade.locator('input').fill('6'); assert.equal(await fade.locator('output').textContent(), '6 s'); await shot(q, 'fade'); assert.deepEqual(await last(q, 'set_fade'), ['set_fade', { secs: 6 }]); await q.close()
  })
  await test('settings: start with Windows', async () => {
    const q = await open(); await go(q, '#/settings', '[role=tab]'); await q.click('[role=tab] >> text=App'); const box = '.opt:has-text("Start with Windows") input'
    assert(!await q.isChecked(box)); await q.check(box); assert.deepEqual(await last(q, 'set_autostart'), ['set_autostart', { on: true }]); await go(q, '#/home', '.card'); await go(q, '#/settings', '[role=tab]'); await q.click('[role=tab] >> text=App'); assert(await q.isChecked(box)); await q.close()
  })
  await test('equalizer from settings: one click on, off and preset; own preset can go', async () => {
    const eq = () => last(p, 'set_eq').then(c => c[1].eq)
    await go(p, '#/settings/sound', '[aria-label=Preset]'); await p.selectOption('[aria-label=Preset]', 'Mine'); assert.equal((await eq()).gains[9], 3); assert(await p.isChecked('.opt [aria-label=Equalizer]'))
    await p.uncheck('.opt [aria-label=Equalizer]'); assert.equal((await eq()).on, false); assert.equal(await p.locator('#equalizer.on').count(), 0)
    await p.click('.settings >> text=Adjust'); await p.click('#dlg >> text=Mine'); await p.click('text=Delete “Mine”'); assert.equal(await p.locator('#dlg .chip >> text=Mine').count(), 0); await p.click('#dlg >> text=Done')
    await p.waitForFunction(() => document.querySelector('[aria-label=Preset]')?.selectedOptions[0].textContent === 'My own mix')
  })
  await test('one click: play from the sidebar, add the song to a playlist, messages above dialogs', async () => {
    await p.click('#shelf .item:has-text("Kitchen loud") .pic'); await p.waitForFunction(() => calls.findLast(c => c[1]?.cmd?.uri)?.[1].cmd.uri === 'spotify:playlist:p1')
    await p.click('#keep'); await p.waitForSelector('#dlg >> text=Add to playlist'); await p.evaluate(() => import('./core.js').then(c => c.toast('Above')))
    await p.waitForTimeout(300); assert(await p.evaluate(() => { const t = document.querySelector('#toast'), r = t.getBoundingClientRect(); t.style.pointerEvents = 'auto'; document.querySelector('#dlg').style.height = '88vh'; const top = t.matches(':popover-open') && r.top < innerHeight; t.style.pointerEvents = ''; document.querySelector('#dlg').style.height = ''; return top })); await p.keyboard.press('Escape')
  })
  await test('shrink the library, hide the panel, full screen', async () => {
    await p.click('#fold'); await p.click('#hide'); await shot(p, 'rail')
    assert.equal(await p.evaluate(() => document.querySelector('#side').offsetWidth), 72); assert(await p.isHidden('#panel'))
    await p.evaluate(() => document.activeElement.blur()); await p.keyboard.press('f'); await p.waitForSelector('.zen #art img'); await shot(p, 'zen')
    await p.keyboard.press('Escape'); assert.deepEqual((await last(p, 'fullscreen'))[1], false); assert(await p.isVisible('#page'))
  })
  await test('lyrics: follow, light up, seek, untimed', async () => {
    const at = (i, ms, speed = 1) => p.evaluate(([i, ms, speed]) => fire('player', { type: 'playback_state', status: 'playing', is_active: true, item: entity(i), position: { position_ms: ms, timestamp_ms: Date.now(), speed }, volume: 62, options: { shuffle: false, repeat: 'off' } }), [i, ms, speed])
    await at(0, 3500); await p.click('#words'); await p.waitForSelector('.line.now >> text=paper'); await p.waitForTimeout(500); await shot(p, 'lyrics')
    await at(0, 92000); await p.waitForSelector('.line.now >> text=morning'); assert.equal(await p.locator('.line.sung').count(), 3)
    await p.keyboard.press('f'); await p.waitForTimeout(1200); await shot(p, 'lyrics-full'); assert(await p.isVisible('.line.now') && await p.isVisible('#art img')); await p.keyboard.press('Escape')
    await p.click('.line >> text=Boats'); assert.equal((await last(p, 'position_ms'))[1].cmd.position_ms, 1000)
    await at(2, 0); await p.waitForSelector('.guess .line >> text=Plain words'); await at(2, 60000); await p.waitForSelector('.guess .line.now >> text=Plain words')
    await p.click('#words'); await p.waitForSelector('.lyrics', { state: 'detached' })
  })
  await test('DJ: talks, turns the music down and back, changes sets, takes requests, lets go', async () => {
    const say = () => p.evaluate(() => spoken.length), sets = () => p.evaluate(() => calls.filter(c => c[1]?.path?.startsWith('/me/player/play') && c[1].body?.uris).map(c => c[1].body.uris))
    const playing = (uri, ms) => p.evaluate(([i, ms]) => fire('player', { type: 'playback_state', status: 'playing', is_active: true, item: entity(i), position: { position_ms: ms, timestamp_ms: Date.now(), speed: 1 }, volume: 62, options: { shuffle: false, repeat: 'off' } }), [+uri.match(/\d+$/)[0], ms])
    await p.waitForTimeout(900); await go(p, '#/dj', 'text=Start the DJ'); const n = (await sets()).length
    await p.click('text=Start the DJ'); await p.waitForSelector('text=Stop the DJ'); assert.equal(await say(), 1)
    await p.waitForTimeout(400); await shot(p, 'dj')
    assert.deepEqual(await p.evaluate(() => calls.filter(c => c[1]?.cmd?.command === 'set_volume').slice(-2).map(c => c[1].cmd.volume)), [22, 62])
    const set = (await sets()).at(-1); assert(set.length > 2 && set.length <= 5)
    await playing(set[0], 5000); await p.waitForTimeout(700); assert.equal((await sets()).length, n + 1)
    const end = await p.evaluate(i => entity(i).decorations.playback.duration_ms, +set.at(-1).match(/\d+$/)[0])
    await playing(set.at(-1), end - 700); await p.waitForFunction(k => spoken.length === k, 2); assert.equal((await sets()).length, n + 2)
    await p.fill('.dj form input', '90s rock'); await p.click('.dj form button'); await p.waitForFunction(k => spoken.length === k, 3)
    assert(await last(p, 'genre%3A%22rock%22%20year%3A1990-1999'))
    const asked = (await sets()).at(-1); await playing(asked[0], 1000); await p.waitForTimeout(700); await playing('x1000', 1000); await p.waitForSelector('text=Start the DJ')
  })
  await test('DJ: finds artists with typos, songs, own playlists, styles', async () => {
    const plays = () => p.evaluate(() => calls.filter(c => c[1]?.cmd?.uri || c[1]?.path?.startsWith('/me/player/play') && c[1].body).map(c => c[1].body ?? { context_uri: c[1].cmd.uri })), who = u => p.evaluate(u => u.map(x => [entity(+x.match(/\d+$/)[0])].map(e => [e.decorations.identity.name, e.decorations.creators[0].entity.decorations.identity.name])[0]), u)
    const ask = async t => { const n = (await plays()).length; await p.fill('.dj form input', t); await p.click('.dj form button'); await p.waitForFunction(n => calls.filter(c => c[1]?.cmd?.uri || c[1]?.path?.startsWith('/me/player/play') && c[1].body).length > n, n); return (await plays()).at(-1) }
    assert((await who((await ask('Play some glas tram songs please')).uris)).every(x => x[1] === 'Glass Tram'))
    assert.deepEqual((await who((await ask('second winter by Glass Tram')).uris))[0], ['Second Winter', 'Glass Tram'])
    assert.equal((await ask('kitchen loud')).context_uri, 'spotify:playlist:p1'); await p.waitForSelector('text=Or did you mean'); await shot(p, 'dj-ask')
    const n = (await plays()).length; await p.click('.dj .bar:has-text("Or did you mean") button'); await p.waitForFunction(n => calls.filter(c => c[1]?.cmd?.uri || c[1]?.path?.startsWith('/me/player/play') && c[1].body).length > n, n)
    assert.deepEqual(await p.evaluate(async () => { const { ask, style, alike } = await import('./find.js'); return [ask('Hey DJ, can you play Bohemian Rhapsody - Queen'), ask('Soita Haloo Helsinki!'), style('90s rock').filter, style('calm rock').filter, style('the 1975').mood, alike('the weeknd', 'the weekend') > .85, ask('music')] }), ['bohemian rhapsody by queen', 'haloo helsinki', 'genre:"rock" year:1990-1999', '', false, true, 'music'])
    await p.click('text=Stop the DJ')
  })
  await test('hide parts: stays through themes, whole sidebar, minimal look', async () => {
    await go(p, '#/theme/layout', 'text=Sidebar width'); const sw = (g, t) => `section:has(h2:text-is("${g}")) .opt:has-text("${t}") input`
    await p.uncheck(sw('Sidebar', 'DJ')); assert(await p.isHidden('#places .to-orb')); await shot(p, 'layout')
    await go(p, '#/theme/themes', '.looks'); await p.click('.looks >> text=Cyberpunk'); await p.waitForSelector('.looks [aria-pressed=true] >> text=Cyberpunk'); assert(await p.isHidden('#places .to-orb')); assert(await p.isVisible('#places .to-stats'))
    await p.click('.looks button >> text=/^Minimal$/'); await p.waitForFunction(() => document.documentElement.dataset.frame === 'bare'); assert(await p.isHidden('#places .to-stats')); await go(p, '#/home', '.card'); await p.waitForTimeout(shots ? 700 : 0); await shot(p, 'home-minimal'); assert.notEqual(await p.evaluate(() => getComputedStyle(document.querySelector('#play')).backgroundColor), 'rgba(0, 0, 0, 0)'); assert(await p.evaluate(() => [...document.querySelectorAll('#places a')].every(a => a.offsetHeight < 60)))
    await go(p, '#/theme/layout', 'text=Sidebar width'); await p.uncheck(sw('Sidebar', 'Whole sidebar')); assert(await p.isHidden('#side')); assert(await p.isVisible('nav > a >> text=Home')); assert(await p.evaluate(() => document.querySelector('#page').offsetWidth > 700)); await p.check(sw('Sidebar', 'Whole sidebar')); assert(await p.isVisible('#side'))
    await go(p, '#/theme/themes', '.looks'); await p.click('.looks >> text=Minimal light'); await p.waitForTimeout(100); await go(p, '#/home', '.card'); await p.waitForTimeout(shots ? 700 : 0); await shot(p, 'home-minlight')
    await p.keyboard.press('Control+Shift+R'); await p.waitForFunction(() => document.documentElement.dataset.frame === 'glass'); assert(await p.isVisible('#places .to-orb'))
  })
  await test('theme maker: undo, reset a tab, color pairs, match the song', async () => {
    const pref = k => p.evaluate(k => JSON.parse(localStorage.prefs)[k], k)
    await go(p, '#/theme/colors', '.pairs'); await p.click('.pairs [aria-label=Violet]'); assert.equal(await pref('accent'), '#a78bfa')
    for (const v of ['70', '80', '90']) await p.fill('.slide:has-text("Darkness") input', v)
    await p.click('#undo'); assert.deepEqual([await pref('dark'), await pref('accent')], [65, '#a78bfa'])
    await p.check('.opt:has-text("Match the song") input'); await p.waitForSelector('.pairs', { state: 'detached' }); await shot(p, 'match')
    assert.match(await p.evaluate(() => getComputedStyle(document.querySelector('.on, #play')).color + getComputedStyle(document.querySelector('.switch:checked')).backgroundColor), /oklch\(0\.76/)
    await p.keyboard.press('Control+z'); await p.waitForSelector('.pairs'); await shot(p, 'colors')
    await p.click('text=Reset this tab'); await p.waitForFunction(() => JSON.parse(localStorage.prefs).accent === '#ff7a59')
  })
  await test('back returns to the same place', async () => {
    await go(p, '#/playlist/p0', '#page .track'); await p.evaluate(() => document.querySelector('#page').scrollTo(0, 900)); await go(p, '#/home', '.card'); assert.equal(await p.evaluate(() => document.querySelector('#page').scrollTop), 0)
    await p.click('#back'); await p.waitForFunction(() => Math.abs(document.querySelector('#page').scrollTop - 900) < 3)
  })
  await test('a list that was left is freed', async () => {
    await go(p, '#/playlist/p1', '.hero'); await p.waitForFunction(() => !!document.querySelector('#page .track')); await p.click('#page .track .len', { modifiers: ['Control'] }); await p.waitForSelector('.picks'); await p.evaluate(() => { window.gone = new WeakRef(document.querySelector('#page .track')) }); await go(p, '#/home', '.card')
    const c = await p.context().newCDPSession(p); await c.send('HeapProfiler.collectGarbage'); assert.equal(await p.evaluate(() => !gone.deref()), true)
  })
  await test('moving around: shaky clicks, leaving a search, window can be dragged', async () => {
    await go(p, '#/home', '.card')
    for (const s of ['#places a:has-text("Your stats")', '#shelf a >> nth=1', '#places a:has-text("Home")', '#page .card a']) {
      const from = await p.evaluate(() => location.hash), b = await p.locator(s).first().boundingBox(), x = b.x + 30, y = b.y + 14
      await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + 9, y + 3, { steps: 4 }); await p.mouse.up(); await p.waitForFunction(h => location.hash !== h, from); await p.waitForSelector('#page:not([aria-busy])')
    }
    await p.click('#q'); await p.keyboard.type('pine'); await p.click('#places a:has-text("Home")'); await p.waitForTimeout(600); assert.equal(await p.evaluate(() => location.hash), '#/home')
    const grab = () => p.evaluate(() => { let n = 0; for (let x = 2; x < innerWidth; x += 4) if (document.elementFromPoint(x, 26)?.hasAttribute('data-tauri-drag-region')) n += 4; return n })
    await p.setViewportSize({ width: 900, height: 700 }); assert(await grab() > 190, 'drag area ' + await grab()); await p.setViewportSize({ width: 1280, height: 820 })
    await p.click('#equalizer'); await p.waitForSelector('#bands'); assert(await grab() > 1200); await p.keyboard.press('Escape')
  })
  await test('hearts agree, saving keeps pages, Up next keeps the queue, sleep icon, tooltips, no old search text', async () => {
    const playing = i => p.evaluate(i => { fire('player', { type: 'playback_state', status: 'playing', is_active: true, item: entity(i), context: { uri: 'spotify:playlist:p0' }, position: { position_ms: 1000, timestamp_ms: Date.now(), speed: 1 }, volume: 62, options: { shuffle: false, repeat: 'off' } }) }, i)
    await playing(8); await go(p, '#/playlist/p0', '#page .track'); await p.waitForTimeout(200)
    const heart = '#page .track[data-uri="spotify:track:t8"] [data-save]', was = await p.getAttribute('#like', 'aria-pressed')
    const asked = () => p.evaluate(() => calls.filter(c => c[0] === 'api' && c[1].path.includes('/playlists/p0')).length), before = await asked()
    await p.locator(heart).first().click(); await p.waitForFunction(w => document.querySelector('#like').ariaPressed !== w, was)
    await p.click('#like'); await p.waitForFunction(([s, w]) => document.querySelector(s).ariaPressed === w, [heart, was])
    await go(p, '#/home', '.card'); await go(p, '#/playlist/p0', '#page .track'); assert.equal(await asked(), before, 'saving a song reloaded the playlist')
    await p.evaluate(() => fire('player', { type: 'queue_changed', upcoming: [1, 2, 3].map(i => ({ item: entity(i), source: 'context' })) })); if (await p.isHidden('#panel')) await p.click('#view'); await p.locator('#upnext .track').nth(1).click()
    await p.waitForFunction(() => calls.findLast(c => c[1]?.path?.startsWith('/me/player/play'))?.[1].body?.offset?.uri === 'spotify:track:t2')
    await p.click('#sleep'); await p.click('#menu >> text=After this track'); assert(await p.locator('#sleep.on').count()); await playing(9); await p.waitForSelector('#sleep:not(.on)')
    await p.hover('#equalizer'); await p.waitForSelector('#tip:popover-open >> text=EqualizerE')
    const n = await p.evaluate(() => { document.querySelector('#q').focus(); return calls.length }); await p.keyboard.type('pine'); await p.keyboard.press('Enter'); await p.waitForFunction(() => location.hash.endsWith('/pine'), null, { timeout: 300 })
    await go(p, '#/home', '.card'); assert.equal(await p.inputValue('#q'), '')
  })
  await test('restart: keeps the volume and the song, and Play goes on from there', async () => {
    await p.evaluate(() => { fire('player', { type: 'playback_state', status: 'playing', is_active: true, item: entity(1), context: { uri: 'spotify:playlist:p0' }, position: { position_ms: 42000, timestamp_ms: Date.now(), speed: 0 }, volume: 62, options: { shuffle: false, repeat: 'off' } }) }); await p.waitForTimeout(900)
    await p.fill('#vol', '17'); await p.waitForTimeout(450); await p.click('#mute'); await p.waitForTimeout(450); await go(p, '#/home', '.card'); await p.reload(); await p.waitForSelector('.card')
    assert.equal(await p.inputValue('#vol'), '17'); assert.equal(await p.textContent('#title'), 'Slow Elevator'); assert.equal(await p.textContent('#pos'), '0:42')
    await p.click('#play'); await p.waitForFunction(() => calls.some(c => c[1]?.path?.startsWith('/me/player/play?')))
    assert.deepEqual((await last(p, '/me/player/play?'))[1], { method: 'PUT', path: '/me/player/play?device_id=dev1', body: { context_uri: 'spotify:playlist:p0', offset: { uri: 'spotify:track:t1' }, position_ms: 42000 }, jpeg: null })
    // Spotify reports its own idea of the volume first: ours wins once, later changes elsewhere are followed.
    const state = volume => p.evaluate(volume => fire('player', { type: 'playback_state', status: 'playing', is_active: true, item: entity(1), position: { position_ms: 42000, timestamp_ms: Date.now(), speed: 1 }, volume, options: { shuffle: false, repeat: 'off' } }), volume)
    await state(40); assert.equal((await last(p, 'set_volume'))[1].cmd.volume, 17); assert.equal(await p.inputValue('#vol'), '17')
    await p.waitForTimeout(900); await state(55); assert.equal(await p.inputValue('#vol'), '55')
  })
  await test('play wakes this computer when the device is gone', async () => {
    const r = await open(); await r.waitForSelector('.card'); await r.waitForFunction(() => /This PC/.test(document.querySelector('#device').textContent))
    await r.evaluate(() => { window.refuse = 2 }); await r.hover('.card'); await r.click('.card .go')
    await r.waitForFunction(() => calls.some(c => c[1]?.cmd?.command === 'activate')); await r.evaluate(() => fire('player', { type: 'device_changed', is_active: true }))
    await r.waitForFunction(() => calls.filter(c => c[1]?.path?.startsWith('/me/player/play')).length === 3); assert.equal((await last(r, '/me/player/play'))[1].path, '/me/player/play?device_id=dev1'); await r.close()
  })
  await test('play starts a player that quit, instead of finding no device', async () => {
    const r = await open(); await r.waitForSelector('.card'); await r.waitForFunction(() => /This PC/.test(document.querySelector('#device').textContent))
    await r.evaluate(() => { for (let i = 0; i < 4; i++) { fire('player', { type: 'engine', state: 'running' }); fire('player', { type: 'engine', state: 'stopped', message: 'Soloist quit (code 1).' }) } calls.length = 0 })
    await r.hover('.card'); await r.click('.card .go'); await r.waitForFunction(() => calls.some(c => c[1]?.path?.startsWith('/me/player/play?')))
    assert.equal(await r.evaluate(() => calls.filter(c => c[0] === 'player_start').length), 1); assert.equal((await last(r, '/me/player/play?'))[1].path, '/me/player/play?device_id=dev1'); await r.close()
  })
  const q = await open('?out')
  await test('a restarted player goes on where the song was; the queue page follows along', async () => {
    const r = await open(); await r.waitForSelector('.card'); await r.waitForFunction(() => /This PC/.test(document.querySelector('#device').textContent))
    const at = i => r.evaluate(i => fire('player', { type: 'playback_state', status: 'playing', is_active: true, item: entity(i), context: { uri: 'spotify:playlist:p0' }, position: { position_ms: 60000, timestamp_ms: Date.now() - 20000, speed: 1 }, volume: 62, options: { shuffle: false, repeat: 'off' } }), i)
    await at(1); await go(r, '#/queue', '#page .track'); await at(2); await r.waitForSelector('#page .track >> text=Tin Roof')
    await r.evaluate(() => { fire('player', { type: 'engine', state: 'stopped', message: '' }); fire('player', { type: 'engine', state: 'running' }); fire('player', { type: 'auth_state', logged_in: true, is_active: false, device_name: 'Kaiku' }) })
    await r.waitForFunction(() => calls.some(c => c[1]?.path?.startsWith('/me/player/play?'))); const b = (await last(r, '/me/player/play?'))[1].body
    assert.equal(b.offset.uri, 'spotify:track:t2'); assert(b.position_ms >= 80000 && b.position_ms < 90000, b.position_ms); await r.close()
  })
  await test('setup: every step, errors, pairing', async () => {
    const player = e => q.evaluate(e => fire('player', e), e)
    await q.evaluate(() => { navigator.clipboard.writeText = async t => { window.copied = t } }); await q.click('text=Create app'); await q.waitForSelector('text=is copied'); assert.equal(await q.evaluate(() => copied), 'http://127.0.0.1:8000/callback')
    await q.fill('#dlg input', 'nope'); await q.click('#dlg .solid'); await q.waitForSelector('text=32 letters'); await shot(q, 'setup1')
    await q.evaluate(() => { window.clip = 'a'.repeat(32); dispatchEvent(new Event('focus')) })
    await q.waitForSelector('text=Turn on sound'); await shot(q, 'setup2')
    await q.fill('#dlg input', 'k1'); await q.click('#dlg .solid'); assert.equal((await last(q, 'player_key'))[1].key, 'k1')
    await player({ type: 'download', received: 5e6, total: 1e7 }); await q.waitForSelector('#dlg >> text=50%')
    await player({ type: 'engine', state: 'starting' }); await player({ type: 'engine', state: 'stopped', message: 'Soloist quit (code 3). Bad key' }); await q.waitForSelector('#dlg >> text=Bad key')
    await player({ type: 'engine', state: 'running' })
    await q.waitForSelector('text=Pick Kaiku in Spotify'); await shot(q, 'setup3')
    await q.evaluate(() => { window.app = 1 }); await q.click('text="Open Spotify"'); await q.waitForSelector('#dlg >> text=A song is playing'); assert.equal((await last(q, 'open_spotify'))[1].url, 'spotify:')
    assert.deepEqual((await last(q, '/me/player/play?'))[1], { method: 'PUT', path: '/me/player/play?device_id=pc', body: { uris: ['spotify:track:t0'] }, jpeg: null })
    await player({ type: 'auth_state', logged_in: true, is_active: false, device_name: 'Kaiku' })
    await q.click('text=Start listening'); await q.waitForSelector('.card'); assert.equal(await q.evaluate(() => localStorage.setup), 'done')
  })
  await test('player: renews when expired, restarts after a crash', async () => {
    const player = e => q.evaluate(e => fire('player', e), e), starts = () => q.evaluate(() => calls.filter(c => c[0] === 'player_start').map(c => c[1].fresh))
    await player({ type: 'engine', state: 'stopped', message: 'This Soloist build has expired (they last 90 days).' })
    await q.waitForFunction(() => calls.some(c => c[0] === 'player_start')); assert.deepEqual(await starts(), [true])
    await player({ type: 'engine', state: 'running' }); await player({ type: 'engine', state: 'stopped', message: 'Soloist quit (code 1).' })
    await q.waitForSelector('text=Restarting it'); await q.waitForFunction(() => calls.filter(c => c[0] === 'player_start').length === 2); assert.deepEqual(await starts(), [true, false])
  })
  await Promise.all([more, radio, ignored])
  await browser.close(); server.close()
})()

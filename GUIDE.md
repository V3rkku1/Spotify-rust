# Kaiku: full guide

A Windows music player for Spotify Premium, written in Rust (Tauri 2) with a plain HTML, CSS and JavaScript interface. It has its own design and is not made or endorsed by Spotify.

![Home, with sample data](docs/home.png)

## Features

- **Play** on this computer (up to lossless) or on any Spotify Connect device; switch devices, queue, shuffle, repeat, seek, volume, volume levelling, exclusive output, one switch for the best sound
- **Library**: playlists, liked songs, albums, artists, podcasts, saved episodes, audiobooks
- **Playlists**: create, edit, cover image, reorder by dragging, add, remove, delete, filter, sort. Smart shuffle mixes in songs that fit, and Kaiku asks before adding a song twice
- **More like this**: a song played from search goes on with similar music, not the other results. Spotify picks it, or Kaiku by genre and years when Spotify doesn't. The song that plays is never interrupted for it
- **Select several songs** with Ctrl, Shift or Ctrl + A, then play, queue, add, save or remove them together
- **What's new**: the last 3 months of releases by the artists you follow, checked twice a day at most (the first 150 artists)
- **Sidebar**: right-click to pin, sort by recently played or A to Z
- **Search** every type, with recent searches and suggestions, browse by genre, or paste a Spotify link
- **Lyrics** that follow the music and light up word by word, also in full screen, and the current lines in the now playing panel. Click a line to jump there
- **DJ**: sets from your favorites, throwbacks, liked songs and new releases, a voice between them, and requests like "90s rock", an artist, a song or a playlist. It follows simple rules, not an AI model
- **Stats**: top artists and tracks for 4 weeks, 6 months or a year, saved as a playlist in one click; recent plays
- **Theme maker**: ready-made themes (Liquid glass, clear lenses that bend the covers sliding under them, Aurora, a quiet dark look with slow light in the song's colors and soft motion, Paper, a printed page, Graphite, Silver, Cyberpunk, Idol stage, Old school, Terminal and more) and tools to make your own: colors, the song cover or your own picture or video behind the app, panels, fonts, moving backgrounds, click effects, a sticker, a mouse pointer, interface sounds and CSS. Let the colors follow the song, undo any change, and hide any part you don't use. Share a theme as one file. Ctrl + Shift + R brings the standard look back
- **Equalizer**: built in, 10 bands you can draw with the mouse over the live music, 14 presets and your own, with a switch in Settings, only for Kaiku's music
- **Fade between songs**: a slider from off to 12 seconds, in Settings. Each song fades out and the next one fades in, without playing both at once
- **Picks up where you left off**: volume, song, position, shuffle and repeat are kept between starts
- Tips on every icon button with its keyboard shortcut, `?` for all shortcuts, Ctrl+F to find a song in a list, and Undo after removing songs, hearts or playlists
- Side panels you can drag wider, narrower or hide, full-screen player, a screensaver with the cover and the time, tray icon that keeps music playing, a gaming mode that rests while a game fills the screen and gives you music keys inside it, a switch to start with Windows, and one that makes your Spotify shortcuts open Kaiku
- Sleep timer, always-on-top mini player, media keys, play and skip buttons on the taskbar preview, the song in Windows' own media controls, keyboard shortcuts
- Updates itself: a button appears when a new version is out

## Setup (once)

Kaiku walks you through it on first start, with buttons that open the right pages and copy what you need:

1. Create a free app ID on Spotify's developer site, paste it and sign in.
2. Paste your player key. Kaiku then downloads [Soloist](https://developer.spotify.com/personal/documentation/soloist), Spotify's official background player, straight from Spotify.
3. Press Open Spotify and pick Kaiku in its device list, once. Kaiku starts the song that makes it show up. A phone on the same Wi-Fi works too.

Steps 2 and 3 are only for sound on this computer. Skip them to control other devices.

Soloist builds stop working after 90 days, so Kaiku replaces its copy after 60. If the player crashes, Kaiku restarts it up to 3 times. Spotify sign-in lasts 6 months. Windows on ARM has no Soloist build.

### The best sound

Settings, Sound, **Best sound** turns off volume levelling, so songs reach Windows as they were mastered, up to lossless. Other apps, the equalizer and the fade still work. Most songs on Spotify are 44.1 kHz. If your speakers are set to another rate, Windows converts it: choose 44100 Hz in Windows' sound settings to avoid that. **Exclusive audio output** skips Windows' mixing altogether, but silences other apps and turns the equalizer and the fade off.

## What Spotify doesn't let other apps do

Its own lyrics and AI DJ, downloads, Discover Weekly and other made-for-you mixes, radio, Jam, friend activity, music videos and true crossfade (two songs at once) have no public API.

Removing a track from a playlist removes every copy of it in that playlist; the API has no per-position removal.

## Develop

Needs Rust 1.88+. Only Windows is released, but it also runs on Linux for development: `libwebkit2gtk-4.1-dev librsvg2-dev`.

```sh
cd src-tauri && cargo run     # run
cd src-tauri && cargo test    # login, limits, Soloist bridge
node test.js                  # interface, needs Playwright
```

Every push tests the app on Windows. A push to `main` also puts the setup file in a draft release named after the version. The Soloist process tests use shell scripts, so run `cargo test` on Linux too when you change `soloist.rs`.

### How the equalizer works

Soloist has no equalizer and plays straight to Windows. While the equalizer or the fade is on, Kaiku turns Soloist's own output down to -80 dB in Windows' volume mixer, records only Soloist's sound from Windows, filters it and plays it. That adds about 40 ms. With every band at 0 the filter changes nothing. Nothing is saved, and other apps aren't recorded. If the recorded sound is louder than turned-down sound can be, Kaiku stays silent, so a mistake can't become a loud burst. It needs Windows 10 version 2004 or newer.

`cargo test -- --ignored live_sound` checks it on a real or virtual sound device; CI does this on every push.

## Release and updates

1. For each new version, raise `version` in `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, then push to `main`.
2. When the build finishes, open Actions, Publish, and press Run workflow. It makes the draft the latest release. Don't publish it as a pre-release: those are never offered as updates. Installed apps offer it within 6 hours, or at next start.

Kaiku asks GitHub for the latest release, downloads its setup file and installs it only if it matches the SHA-256 checksum GitHub lists. That catches damaged or swapped downloads, but updates aren't signed: anyone who can publish releases in this repository can update every installed copy. Protect the account with two-factor login. Updates only work while this repository is public.

## Notes

Lyrics come from [LRCLIB](https://lrclib.net), a free community database. Kaiku sends it the song's title, artist, album and length when you open lyrics, and for each song played while the now playing panel is shown. To stop the second, hide Lyrics under Theme maker, Layout. Lines are timed there; the timing of single words is estimated.

The login token is stored in a file only your user account can read, not in the system keychain. Soloist's local control port has no password, so other programs on the computer could control playback.

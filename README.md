# Kaiku

A desktop music player for Spotify Premium, written in Rust (Tauri 2) with a plain HTML, CSS and JavaScript interface. It has its own design and is not made or endorsed by Spotify.

![Home, with sample data](docs/home.png)

## Features

- **Play** on this computer (up to lossless) or on any Spotify Connect device; switch devices, queue, shuffle, repeat, seek, volume, volume levelling, exclusive output
- **Library**: playlists, liked songs, albums, artists, podcasts, saved episodes, audiobooks
- **Playlists**: create, edit, cover image, reorder by dragging, add, remove, delete, filter
- **Search** every type, browse by genre, or paste a Spotify link
- **Stats**: top artists and tracks for 4 weeks, 6 months or a year, saved as a playlist in one click; recent plays
- **Customize**: ready-made looks down to pure black, darkness, cover glow, glass blur, text size, compact lists, accent color, simple effects for slow computers
- **Equalizer** (Windows): 10 bands and presets, through the free [Equalizer APO](https://sourceforge.net/projects/equalizerapo/). It changes all sound on the computer while Kaiku is open
- Sidebars that shrink or hide, full-screen player, tray icon that keeps music playing (Windows and macOS)
- Sleep timer, always-on-top mini player, media keys, keyboard shortcuts
- Updates itself: a button appears when a new version is out

## Setup (once)

Kaiku walks you through it on first start, with buttons that open the right pages and copy what you need:

1. Create a free app ID on Spotify's developer site, paste it and sign in.
2. Download [Soloist](https://developer.spotify.com/personal/documentation/soloist), Spotify's official background player. Its terms don't allow bundling it. Kaiku finds it in your Downloads folder and unpacks it.
3. Paste a Soloist API key.
4. Pick Kaiku once in Spotify on a phone on the same Wi-Fi.

Steps 2 to 4 are only for sound on this computer. Skip them to control other devices.

Soloist runs on Windows x64, Apple Silicon Macs and Linux. Each build stops working after 90 days; Settings shows a Renew button when that happens. Spotify sign-in lasts 6 months.

## What Spotify doesn't let other apps do

Lyrics, downloads, Discover Weekly and other made-for-you mixes, radio, DJ, Jam, friend activity, music videos and crossfade have no public API.

Removing a track from a playlist removes every copy of it in that playlist; the API has no per-position removal.

## Develop

Needs Rust 1.88+. On Linux: `libwebkit2gtk-4.1-dev librsvg2-dev`.

```sh
cd src-tauri && cargo run     # run
cd src-tauri && cargo test    # login, limits, Soloist bridge
node test.js                  # interface, needs Playwright
```

Every push tests the app and puts installers in a draft release named after the version. The Windows setup file ends in `-setup.exe`.

## Release and updates

1. Once: add the update signing key as the Actions secret `TAURI_SIGNING_PRIVATE_KEY`, and keep a backup. Installed apps only accept updates signed with this key. Without the secret, installers build but can't be offered as updates.
2. For each new version, raise `version` in `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, then push.
3. When the build finishes, open Releases and publish the draft. Installed apps offer it within 6 hours, or at next start.

Installed apps read `latest.json` from the latest release without signing in, so updates only work while this repository is public. On Linux, only the AppImage updates itself.

## Notes

The login token is stored in a file only your user account can read, not in the system keychain. Soloist's local control port has no password, so other programs on the computer could control playback.

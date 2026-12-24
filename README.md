# Kaiku

A Windows music player for **Spotify Premium**, written in Rust. Not made or endorsed by Spotify.

![Home, with sample data](docs/home.png)

## Download

Get `Kaiku_x.y.z_x64-setup.exe` from [Releases](https://github.com/V3rkku1/Spotify-rust/releases/latest). Windows may warn on first launch, because the file isn't code-signed. Kaiku shows a button when a new version is out.

On first start, Kaiku walks you through three steps:

1. Create a free app ID on Spotify's developer site and sign in.
2. Paste your player key.
3. Press **Open Spotify** and pick Kaiku in its device list.

Steps 2 and 3 are only for sound on this computer. Skip them to control other devices.

## What it does

- **Play** here (up to lossless) or on any Spotify Connect device
- **Library and playlists**: create, edit, sort, smart shuffle
- **Lyrics** that follow the music
- **DJ** that builds sets from your music and takes requests
- **Equalizer** with 10 bands
- **Themes**: ready-made ones, or make and share your own
- **Stats**: your top artists and songs
- Mini player, sleep timer, media keys, tray icon

## Build

Needs Rust 1.88 or newer.

```sh
cd src-tauri
cargo run     # run
cargo test    # tests
```

Every feature, limits, privacy notes and how to release: [GUIDE.md](GUIDE.md)

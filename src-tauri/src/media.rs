//! The song in Windows' media controls: the volume panel, the lock screen, headset buttons and apps that ask Windows what's playing.
#![cfg_attr(not(windows), allow(dead_code))]

#[derive(serde::Deserialize, PartialEq)]
pub struct Song {
    title: String,
    artist: String,
    album: String,
    cover: Option<String>,
}

#[cfg(windows)]
pub use live::{attach, show};

#[cfg(windows)]
mod live {
    use super::Song;
    use std::sync::{Mutex, OnceLock};
    use windows::{
        Foundation::{TimeSpan, TypedEventHandler, Uri},
        Media::{MediaPlaybackStatus as Status, MediaPlaybackType, SystemMediaTransportControls as Controls, SystemMediaTransportControlsButton as Button, SystemMediaTransportControlsTimelineProperties as Timeline},
        Storage::Streams::RandomAccessStreamReference,
        Win32::{Foundation::HWND, System::WinRT::ISystemMediaTransportControlsInterop},
        core::{Result, factory},
    };

    static CONTROLS: OnceLock<Controls> = OnceLock::new();
    static SHOWN: Mutex<Option<Song>> = Mutex::new(None);

    /// `press` gets the same names the keyboard's media keys send.
    pub fn attach(win: isize, press: impl Fn(&'static str) + Send + 'static) -> Result<()> {
        let c: Controls = unsafe { factory::<Controls, ISystemMediaTransportControlsInterop>()?.GetForWindow(HWND(win as _))? };
        c.SetIsPlayEnabled(true)?;
        c.SetIsPauseEnabled(true)?;
        c.SetIsNextEnabled(true)?;
        c.SetIsPreviousEnabled(true)?;
        c.SetIsEnabled(false)?;
        c.ButtonPressed(&TypedEventHandler::new(move |c: windows::core::Ref<Controls>, e: windows::core::Ref<windows::Media::SystemMediaTransportControlsButtonPressedEventArgs>| {
            let playing = c.ok()?.PlaybackStatus()? == Status::Playing;
            match (e.ok()?.Button()?, playing) {
                // Kaiku only knows a toggle, so a second "pause" must not start the music.
                (Button::Play, false) | (Button::Pause, true) => press("MediaPlayPause"),
                (Button::Next, _) => press("MediaTrackNext"),
                (Button::Previous, _) => press("MediaTrackPrevious"),
                _ => {}
            }
            Ok(())
        }))?;
        let _ = CONTROLS.set(c);
        Ok(())
    }

    /// `pos` and `dur` in milliseconds.
    pub fn show(song: Option<Song>, on: bool, pos: i64, dur: i64) -> Result<()> {
        let Some(c) = CONTROLS.get() else { return Ok(()) };
        c.SetIsEnabled(song.is_some())?;
        c.SetPlaybackStatus(if on { Status::Playing } else { Status::Paused })?;
        let mut shown = SHOWN.lock().unwrap();
        // Setting the same song again makes Windows load its cover again.
        if *shown != song {
            let d = c.DisplayUpdater()?;
            d.ClearAll()?;
            if let Some(s) = &song {
                d.SetType(MediaPlaybackType::Music)?;
                let m = d.MusicProperties()?;
                m.SetTitle(&s.title.as_str().into())?;
                m.SetArtist(&s.artist.as_str().into())?;
                m.SetAlbumTitle(&s.album.as_str().into())?;
                // Without a usable cover the song still shows.
                if let Some(r) = s.cover.as_deref().and_then(|u| RandomAccessStreamReference::CreateFromUri(&Uri::CreateUri(&u.into()).ok()?).ok()) {
                    d.SetThumbnail(&r)?;
                }
            }
            d.Update()?;
            *shown = song;
        }
        let ms = |t: i64| TimeSpan { Duration: t * 10_000 };
        let t = Timeline::new()?;
        t.SetEndTime(ms(dur))?;
        t.SetMaxSeekTime(ms(dur))?;
        t.SetPosition(ms(pos))?;
        c.UpdateTimelineProperties(&t)
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use windows::{Win32::UI::WindowsAndMessaging::{CreateWindowExW, WINDOW_EX_STYLE, WS_OVERLAPPEDWINDOW}, core::w};

        #[test]
        fn windows_gets_the_song() {
            let win = unsafe { CreateWindowExW(WINDOW_EX_STYLE(0), w!("STATIC"), w!("t"), WS_OVERLAPPEDWINDOW, 0, 0, 9, 9, None, None, None, None).unwrap() };
            attach(win.0 as isize, |_| {}).unwrap();
            let c = CONTROLS.get().unwrap();
            let song = || Some(Song { title: "Tin Roof".into(), artist: "Oona Reef".into(), album: "Winter Garage".into(), cover: Some("not a link".into()) });
            show(song(), true, 5_000, 180_000).unwrap();
            let title = || c.DisplayUpdater().unwrap().MusicProperties().unwrap().Title().unwrap().to_string();
            assert!(c.IsEnabled().unwrap() && c.PlaybackStatus().unwrap() == Status::Playing && title() == "Tin Roof");
            show(song(), false, 6_000, 180_000).unwrap();
            assert!(c.PlaybackStatus().unwrap() == Status::Paused && title() == "Tin Roof");
            show(None, false, 0, 0).unwrap();
            assert!(!c.IsEnabled().unwrap());
        }
    }
}

//! Kaiku's own equalizer. Soloist plays straight to Windows, so its sound is recorded from Windows
//! (only Soloist's, never other apps'), filtered, and played by Kaiku. Nothing is saved. Songs fade here too.
#![cfg_attr(not(windows), allow(dead_code))] // Linux is only for development
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::VecDeque, f64::consts::PI, sync::Mutex, time::{Duration, Instant}};

/// Frames a second when the speakers' own rate doesn't work.
const RATE: f64 = 48000.;
const BANDS: [f64; 10] = [32., 64., 125., 250., 500., 1000., 2000., 4000., 8000., 16000.];
/// How much each band adds to how loud typical music sounds.
const WEIGHTS: [f64; 10] = [0.1, 0.5, 0.8, 0.9, 0.8, 0.7, 0.7, 0.5, 0.25, 0.06];
/// Frames between the small steps of a moving slider.
const STEP: usize = 15;

#[derive(Clone, Copy, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Eq {
    pub on: bool,
    pub gains: [f32; 10],
}

/// The settings the audio thread follows while it runs.
#[derive(Default)]
pub struct Control(Mutex<Eq>, Mutex<Meter>, Mutex<Fade>);

/// Songs fade out at their end and in at their start. Without overlap: Soloist only sends one song at a time.
#[derive(Default)]
struct Fade {
    secs: f64,
    song: Option<Song>,
}

/// How long the song is and where it was, all in ms.
#[derive(Clone, Copy)]
struct Song {
    len: f64,
    pos: f64,
    at: f64,
    speed: f64,
}

fn clock() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs_f64() * 1000.
}

impl Fade {
    fn gain(&self, now: f64) -> f32 {
        let Some(s) = self.song.filter(|_| self.secs > 0.) else { return 1. };
        let (pos, out) = (s.pos + (now - s.at) * s.speed, (self.secs * 1000.).min(s.len / 4.));
        let left = s.len - pos;
        // Past the end without news of the next song: never stay silent because of that.
        if left < -1500. {
            return 1.;
        }
        // The start comes back quicker, or there would be a hole between songs.
        ((left / out).min(pos / (out / 3.)).clamp(0., 1.) * PI / 2.).sin() as f32
    }
    /// Follows what Soloist says about the song.
    fn hear(&mut self, e: &Value, now: f64) {
        let len = |item: &Value| item["decorations"]["playback"]["duration_ms"].as_f64().filter(|l| *l > 0. && item["entity_type"] == "track");
        let place = |song: &mut Option<Song>| {
            if let (Some(s), Some(pos)) = (song, e["position"]["position_ms"].as_f64()) {
                (s.pos, s.at, s.speed) = (pos, e["position"]["timestamp_ms"].as_f64().unwrap_or(now), e["position"]["speed"].as_f64().unwrap_or(1.));
            }
        };
        match e["type"].as_str() {
            Some("playback_state") => {
                self.song = len(&e["item"]).filter(|_| e["is_active"] == true).map(|len| Song { len, pos: 0., at: now, speed: 0. });
                place(&mut self.song);
            }
            Some("track_changed") => self.song = len(&e["item"]).map(|len| Song { len, pos: 0., at: now, speed: 1. }),
            Some("position_sync") => place(&mut self.song),
            Some("engine") => self.song = None,
            _ => {}
        }
    }
}

/// How loud each band is, in dB. Only measured while someone looks.
#[derive(Default)]
struct Meter {
    asked: Option<Instant>,
    heard: Option<(Instant, [f32; 10])>,
}

const SILENT: f32 = -100.;
fn fresh(t: Instant) -> bool {
    t.elapsed() < Duration::from_millis(400)
}

impl Control {
    pub fn set(&self, eq: Eq) {
        *self.0.lock().unwrap() = Eq { on: eq.on, gains: eq.gains.map(|g| if g.is_finite() { g.clamp(-12., 12.) } else { 0. }) };
    }
    pub fn get(&self) -> Eq {
        *self.0.lock().unwrap()
    }
    /// Seconds; 0 is off.
    pub fn set_fade(&self, secs: u8) {
        self.2.lock().unwrap().secs = secs.min(12) as f64;
    }
    pub fn hear(&self, event: &Value) {
        self.2.lock().unwrap().hear(event, clock());
    }
    fn fade(&self) -> f32 {
        self.2.lock().unwrap().gain(clock())
    }
    /// Whether the sound has to go through Kaiku.
    fn needed(&self) -> bool {
        self.get().on || self.2.lock().unwrap().secs > 0.
    }
    pub fn levels(&self) -> [f32; 10] {
        let mut m = self.1.lock().unwrap();
        m.asked = Some(Instant::now());
        m.heard.filter(|h| fresh(h.0)).map_or([SILENT; 10], |h| h.1)
    }
    fn watched(&self) -> bool {
        self.1.lock().unwrap().asked.is_some_and(fresh)
    }
    fn heard(&self, levels: [f32; 10]) {
        self.1.lock().unwrap().heard = Some((Instant::now(), levels));
    }
}

/// One peaking filter, an octave wide (Audio EQ Cookbook, Robert Bristow-Johnson).
#[derive(Clone, Copy, Default)]
struct Band {
    b: [f64; 3],
    a: [f64; 2],
    mem: [[f64; 2]; 2],
}

impl Band {
    fn tune(&mut self, freq: f64, gain: f64, rate: f64) {
        let (a, w) = (10f64.powf(gain / 40.), 2. * PI * freq / rate);
        let alpha = w.sin() / (2. * std::f64::consts::SQRT_2);
        let a0 = 1. + alpha / a;
        self.b = [(1. + alpha * a) / a0, -2. * w.cos() / a0, (1. - alpha * a) / a0];
        self.a = [-2. * w.cos() / a0, (1. - alpha / a) / a0];
    }
    /// Lets only this octave through.
    fn only(freq: f64, rate: f64) -> Self {
        let w = 2. * PI * freq / rate;
        let alpha = w.sin() / (2. * std::f64::consts::SQRT_2);
        let a0 = 1. + alpha;
        Self { b: [alpha / a0, 0., -alpha / a0], a: [-2. * w.cos() / a0, (1. - alpha) / a0], ..Self::default() }
    }
    fn run(&mut self, side: usize, x: f64) -> f64 {
        let m = &mut self.mem[side];
        let y = self.b[0] * x + m[0];
        m[0] = self.b[1] * x - self.a[0] * y + m[1];
        m[1] = self.b[2] * x - self.a[1] * y;
        y
    }
    /// Squared loudness change at a frequency.
    fn power(&self, freq: f64, rate: f64) -> f64 {
        let w = 2. * PI * freq / rate;
        let part = |c: [f64; 3]| (c[0] + c[1] * w.cos() + c[2] * (2. * w).cos()).powi(2) + (c[1] * w.sin() + c[2] * (2. * w).sin()).powi(2);
        part(self.b) / part([1., self.a[0], self.a[1]])
    }
}

/// Follows the loudness of each band.
struct Spectrum([(Band, f64); 10], f64);

impl Spectrum {
    fn new(rate: f64) -> Self {
        Self(BANDS.map(|f| (Band::only(f, rate), 0.)), rate)
    }
    fn run(&mut self, sound: &[f32]) -> [f32; 10] {
        for frame in sound.chunks_exact(2) {
            let x = (frame[0] + frame[1]) as f64 / 2.;
            for (band, power) in &mut self.0 {
                *power += (band.run(0, x).powi(2) - *power) / (0.05 * self.1);
            }
        }
        std::array::from_fn(|i| (10. * self.0[i].1.max(1e-10).log10()) as f32)
    }
}

struct Filter {
    rate: f64,
    gains: [f64; 10],
    bands: [Band; 10],
    level: f64,
    limiter: Limiter,
}

/// Turns peaks down just before they arrive (5 ms), then lets go slowly, both sides together.
struct Limiter {
    rate: f64,
    /// 5 ms in frames.
    look: usize,
    /// Sound on its way through, with the gain each frame may have at most.
    wait: VecDeque<[f64; 2]>,
    lows: VecDeque<(usize, f64)>,
    recent: VecDeque<f64>,
    sum: f64,
    gain: f64,
    n: usize,
}

const CEILING: f64 = 0.98;

impl Limiter {
    fn new(rate: f64) -> Self {
        let look = (rate / 200.) as usize;
        Self { rate, look, wait: VecDeque::from(vec![[0.; 2]; look - 1]), lows: VecDeque::new(), recent: VecDeque::from(vec![1.; look]), sum: look as f64, gain: 1., n: 0 }
    }
    fn run(&mut self, frame: [f64; 2], ceiling: f64) -> [f64; 2] {
        self.wait.push_back(frame);
        let most = (ceiling / frame[0].abs().max(frame[1].abs()).max(1e-9)).min(1.);
        // The lowest gain needed by any waiting frame.
        while self.lows.back().is_some_and(|l| l.1 >= most) {
            self.lows.pop_back();
        }
        self.lows.push_back((self.n, most));
        if self.lows[0].0 + self.look <= self.n {
            self.lows.pop_front();
        }
        self.n += 1;
        self.gain = (self.gain + (1. - self.gain) / (0.15 * self.rate)).min(self.lows[0].1);
        // Averaging makes it a ramp that ends exactly where the peak is.
        self.recent.push_back(self.gain);
        self.sum += self.gain - self.recent.pop_front().unwrap();
        let g = self.sum / self.look as f64;
        self.wait.pop_front().unwrap().map(|s| s * g)
    }
}

impl Filter {
    fn new(rate: f64) -> Self {
        let mut f = Self { rate, gains: [0.; 10], bands: Default::default(), level: 1., limiter: Limiter::new(rate) };
        f.tune();
        f
    }

    fn tune(&mut self) {
        for ((band, freq), gain) in self.bands.iter_mut().zip(BANDS).zip(self.gains) {
            band.tune(freq, gain, self.rate);
        }
    }

    /// Makes up half of what the bands add: all of it hid the bass that was asked for, none is far too loud.
    /// Peaks are the limiter's job: turning everything down far enough for them made each preset up to 7 dB quieter.
    fn even_level(&self) -> f64 {
        let power = BANDS.iter().zip(WEIGHTS).map(|(&f, w)| w * self.bands.iter().map(|b| b.power(f, self.rate)).product::<f64>()).sum::<f64>();
        let even = (WEIGHTS.iter().sum::<f64>() / power).sqrt();
        if even < 1. { even.sqrt() } else { even }
    }

    /// Filters stereo samples in place, gliding to new gains so that moving a slider doesn't click.
    fn process(&mut self, sound: &mut [f32], target: &[f32; 10]) {
        // Every 10 ms.
        for block in sound.chunks_mut((self.rate / 100.) as usize * 2) {
            let (old, from) = (self.gains, self.level);
            let new: [f64; 10] = std::array::from_fn(|i| old[i] + (target[i] as f64 - old[i]).clamp(-1., 1.));
            let moving = new != old;
            if moving {
                self.gains = new;
                self.tune();
                self.level = self.even_level();
            }
            // With every band at 0 the song passes bit for bit, its loudest peaks too.
            let ceiling = if new == [0.; 10] && !moving { 1. } else { CEILING };
            let steps = block.len().div_ceil(STEP * 2) as f64;
            for (n, part) in block.chunks_mut(STEP * 2).enumerate() {
                let (at, frames) = (n as f64 / steps, (part.len() / 2) as f64);
                if moving {
                    self.gains = std::array::from_fn(|i| old[i] + (new[i] - old[i]) * (n + 1) as f64 / steps);
                    self.tune();
                }
                for (i, frame) in part.chunks_mut(2).enumerate() {
                    let level = from + (self.level - from) * (at + (i + 1) as f64 / frames / steps);
                    let wet: [f64; 2] = std::array::from_fn(|side| self.bands.iter_mut().fold(frame[side] as f64, |x, b| b.run(side, x)) * level);
                    for (s, y) in frame.iter_mut().zip(self.limiter.run(wet, ceiling)) {
                        *s = y.clamp(-1., 1.) as f32;
                    }
                }
            }
            self.gains = new; // exact, so it stops moving
        }
    }
}

#[cfg(windows)]
pub use live::Live;

#[cfg(windows)]
mod live {
    use super::*;
    use std::{
        path::PathBuf,
        sync::{Arc, atomic::{AtomicBool, Ordering}},
        thread::JoinHandle,
    };
    use wasapi::{AudioClient, Direction, SampleType, StreamMode, WaveFormat};
    use windows::{
        Win32::{
            Media::Audio::{DEVICE_STATE_ACTIVE, IAudioSessionControl2, IAudioSessionManager2, IMMDeviceEnumerator, ISimpleAudioVolume, MMDeviceEnumerator, eRender},
            System::{Com::{CLSCTX_ALL, CoCreateInstance}, Threading::AvSetMmThreadCharacteristicsW},
        },
        core::{Interface, w},
    };

    /// Soloist's own output is turned down to this (-80 dB) in Windows' mixer while Kaiku plays the filtered copy.
    /// Windows records after that mixer, in floating point, so turning it back up loses nothing.
    const DUCK: f32 = 1e-4;
    /// Anything louder than this can't be turned-down sound. Never amplify it.
    const GUARD: f32 = DUCK * 1.5;
    /// Sound kept waiting for the speakers, in seconds: enough to ride out a late wake-up.
    const AHEAD: f64 = 0.03;

    type Res<T> = Result<T, Box<dyn std::error::Error>>;

    pub struct Live {
        stop: Arc<AtomicBool>,
        thread: Option<JoinHandle<()>>,
    }

    impl Live {
        /// `marker` exists while Windows may remember the turned-down volume, even after a crash.
        pub fn start(pid: u32, control: Arc<Control>, marker: PathBuf, report: impl Fn(String) + Send + 'static) -> Self {
            let stop = Arc::new(AtomicBool::new(false));
            let ended = stop.clone();
            let thread = std::thread::spawn(move || {
                let _ = wasapi::initialize_mta().ok();
                // Before other programs, so a busy computer doesn't make the music stutter.
                let _ = unsafe { AvSetMmThreadCharacteristicsW(w!("Pro Audio"), &mut 0) };
                let mut fails = 0;
                while !ended.load(Ordering::Relaxed) {
                    if !control.needed() {
                        if marker.exists() && restore(pid) {
                            let _ = std::fs::remove_file(&marker);
                        }
                        std::thread::sleep(Duration::from_millis(200));
                        continue;
                    }
                    let _ = std::fs::write(&marker, "");
                    let began = Instant::now();
                    // At the speakers' own rate Windows has nothing to convert. Otherwise it does so twice: on the way in and out.
                    let rate = speakers().filter(|r| *r >= 44100. && fails < 2).unwrap_or(RATE);
                    let result = play(pid, &control, &ended, rate);
                    if restore(pid) {
                        let _ = std::fs::remove_file(&marker);
                    }
                    if let Err(e) = result {
                        // A changed or unplugged device ends the stream: open a new one.
                        fails = if began.elapsed() > Duration::from_secs(10) { 1 } else { fails + 1 };
                        if fails == 4 {
                            report(format!("The equalizer and the fade can't run: {e}"));
                            control.set(Eq { on: false, ..control.get() });
                            control.set_fade(0);
                            fails = 0;
                        }
                        std::thread::sleep(Duration::from_millis(500));
                    }
                }
            });
            Self { stop, thread: Some(thread) }
        }
    }

    impl Drop for Live {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::Relaxed);
            let _ = self.thread.take().map(JoinHandle::join);
        }
    }

    /// The process's sliders in Windows' volume mixer, on every device.
    fn volumes(pid: u32) -> windows::core::Result<Vec<ISimpleAudioVolume>> {
        let mut found = vec![];
        unsafe {
            let all: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let devices = all.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
            for d in 0..devices.GetCount()? {
                // A device can vanish between being listed and opened.
                let Ok(sessions) = devices.Item(d).and_then(|d| d.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None)).and_then(|m| m.GetSessionEnumerator()) else { continue };
                for i in 0..sessions.GetCount()? {
                    let Ok(s) = sessions.GetSession(i).and_then(|s| s.cast::<IAudioSessionControl2>()) else { continue };
                    if s.GetProcessId().is_ok_and(|p| p == pid) {
                        found.push(s.cast()?);
                    }
                }
            }
        }
        Ok(found)
    }

    fn is_ducked(v: f32) -> bool {
        (v - DUCK).abs() < DUCK * 0.05
    }

    /// Gives back full volume. True when there was a slider to set.
    fn restore(pid: u32) -> bool {
        let all = volumes(pid).unwrap_or_default();
        for v in &all {
            unsafe {
                if v.GetMasterVolume().is_ok_and(is_ducked) {
                    let _ = v.SetMasterVolume(1., std::ptr::null());
                }
            }
        }
        !all.is_empty()
    }

    /// Soloist's sliders, held down, and the level each was set to by someone else.
    struct Ducked {
        pid: u32,
        sliders: Vec<ISimpleAudioVolume>,
        user: f32,
        searched: Instant,
    }

    impl Ducked {
        /// Turns down any slider that's up. True if all were already down.
        fn hold(&mut self) -> bool {
            let mut held = !self.sliders.is_empty();
            for s in &self.sliders {
                match unsafe { s.GetMasterVolume() } {
                    Ok(v) if is_ducked(v) => {}
                    Ok(v) => {
                        // Set in Windows' mixer or by Soloist: apply it to our copy instead.
                        self.user = v;
                        held = false;
                        let _ = unsafe { s.SetMasterVolume(DUCK, std::ptr::null()) };
                    }
                    Err(_) => held = false,
                }
            }
            held
        }
        fn search(&mut self) {
            if self.searched.elapsed() > Duration::from_millis(30) {
                self.searched = Instant::now();
                self.sliders = volumes(self.pid).unwrap_or_default();
            }
        }
    }

    /// How many frames a second the speakers play.
    fn speakers() -> Option<f64> {
        let c = AudioClient::new_default_device_client(Direction::Render).ok()?;
        Some(c.get_mixformat().ok()?.get_samplespersec() as f64)
    }

    fn play(pid: u32, control: &Control, ended: &AtomicBool, rate: f64) -> Res<()> {
        let format = WaveFormat::new(32, 32, SampleType::Float, rate as usize, 2, None);
        let ahead = (rate * AHEAD) as usize;
        let mut input = AudioClient::new_application_loopback_client(pid, true)?;
        input.initialize_client(&format, Direction::Capture, StreamMode::EventsShared { autoconvert: true, buffer_duration_hns: 200_000 }, None)?;
        let ready = input.set_get_eventhandle()?;
        let capture = input.get_audiocaptureclient()?;
        // Follows the default device when it changes.
        let mut output = AudioClient::new_default_device_client(Direction::Render)?;
        output.initialize_client(&format, Direction::Render, StreamMode::PollingShared { autoconvert: true, buffer_duration_hns: 2_000_000 }, None)?;
        let render = output.get_audiorenderclient()?;
        let size = output.get_buffer_size()? as usize;

        let (mut filter, mut spectrum) = (Filter::new(rate), Spectrum::new(rate));
        let mut down = Ducked { pid, sliders: vec![], user: 1., searched: Instant::now() - Duration::from_secs(1) };
        let (mut bytes, mut sound, mut out) = (std::collections::VecDeque::new(), Vec::<f32>::new(), Vec::<u8>::new());
        let (mut held, mut checked, mut fade, mut song) = (false, Instant::now(), 0f32, 1f32);
        input.start_stream()?;
        output.start_stream()?;
        while !ended.load(Ordering::Relaxed) {
            let eq = control.get();
            if !control.needed() {
                break;
            }
            let _ = ready.wait_for_event(100); // times out while nothing plays
            bytes.clear();
            while capture.get_next_packet_size()?.unwrap_or(0) > 0 {
                capture.read_from_device_to_deque(&mut bytes)?;
            }
            sound.clear();
            sound.extend(bytes.make_contiguous().chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())));
            let peak = sound.iter().fold(0f32, |a, s| a.max(s.abs()));
            if peak > 0. && (!held || peak > GUARD) {
                down.search();
                held = down.hold();
            } else if checked.elapsed() > Duration::from_millis(100) {
                checked = Instant::now();
                held = down.hold();
            }
            if sound.is_empty() {
                continue;
            }
            // Until the original is down, it's heard directly. Playing our copy too would double it.
            let safe = held && peak <= GUARD;
            for s in &mut sound {
                fade = if safe { (fade + 50. / rate as f32).min(1.) } else { 0. };
                *s = if safe { *s / DUCK * down.user * fade } else { 0. };
            }
            filter.process(&mut sound, if eq.on { &eq.gains } else { &[0.; 10] });
            // Glides, so a jump inside the song doesn't click.
            let to = control.fade();
            for frame in sound.chunks_exact_mut(2) {
                song += (to - song) / (0.03 * rate as f32);
                frame.iter_mut().for_each(|s| *s *= song);
            }
            if control.watched() {
                control.heard(spectrum.run(&sound));
            }

            let waiting = size - output.get_available_space_in_frames()? as usize;
            out.clear();
            if waiting == 0 {
                out.resize(ahead * 8, 0);
            }
            out.extend(sound.iter().flat_map(|s| s.to_le_bytes()));
            // The two clocks drift apart slowly. Drop a little rather than fall ever further behind.
            let room = (size - waiting).min((ahead * 3).saturating_sub(waiting));
            out.truncate(room * 8);
            render.write_to_device(&out, None)?;
        }
        Ok(())
    }

    /// Needs a sound device, so it only runs when asked: cargo test -- --ignored live_sound
    #[cfg(test)]
    mod tests {
        use super::*;

        /// Everything but the two tones, in dB: what converting and filtering add. Whole periods only, or the tones leak into it.
        fn noise(sound: &[f32], rate: f64) -> f64 {
            let mut left: Vec<f64> = sound.iter().step_by(2).take((rate / 4.) as usize * 2).map(|s| *s as f64).collect();
            let n = left.len() as f64;
            for f in [64., 1000.] {
                let w = |i: usize| 2. * PI * f * i as f64 / rate;
                let (re, im) = left.iter().enumerate().fold((0., 0.), |(re, im), (i, s)| (re + s * w(i).cos(), im + s * w(i).sin()));
                left.iter_mut().enumerate().for_each(|(i, s)| *s -= 2. / n * (re * w(i).cos() + im * w(i).sin()));
            }
            10. * (left.iter().map(|s| s * s).sum::<f64>() / n).max(1e-20).log10()
        }

        fn loudness(sound: &[f32], freq: f64, rate: f64) -> f64 {
            let (mut re, mut im) = (0., 0.);
            for (i, s) in sound.iter().step_by(2).enumerate() {
                let w = 2. * PI * freq * i as f64 / rate;
                re += *s as f64 * w.cos();
                im += *s as f64 * w.sin();
            }
            20. * (4. * re.hypot(im) / sound.len() as f64).max(1e-9).log10()
        }

        fn record(pid: u32, secs: f64) -> Vec<f32> {
            let format = WaveFormat::new(32, 32, SampleType::Float, speakers().unwrap() as usize, 2, None);
            let mut c = AudioClient::new_application_loopback_client(pid, true).unwrap();
            c.initialize_client(&format, Direction::Capture, StreamMode::EventsShared { autoconvert: true, buffer_duration_hns: 200_000 }, None).unwrap();
            let (ready, r) = (c.set_get_eventhandle().unwrap(), c.get_audiocaptureclient().unwrap());
            c.start_stream().unwrap();
            let (began, mut bytes) = (Instant::now(), std::collections::VecDeque::new());
            while began.elapsed().as_secs_f64() < secs {
                let _ = ready.wait_for_event(100);
                while r.get_next_packet_size().unwrap().unwrap_or(0) > 0 {
                    r.read_from_device_to_deque(&mut bytes).unwrap();
                }
            }
            bytes.make_contiguous().chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect()
        }

        /// The other program in the test below: plays 64 Hz and 1 kHz at -20 dB each.
        #[test]
        #[ignore]
        fn helper_tone() {
            if std::env::var_os("KAIKU_TONE").is_none() {
                return;
            }
            let _ = wasapi::initialize_mta().ok();
            let rate = speakers().unwrap();
            let format = WaveFormat::new(32, 32, SampleType::Float, rate as usize, 2, None);
            let mut c = AudioClient::new_default_device_client(Direction::Render).unwrap();
            c.initialize_client(&format, Direction::Render, StreamMode::PollingShared { autoconvert: true, buffer_duration_hns: 2_000_000 }, None).unwrap();
            let r = c.get_audiorenderclient().unwrap();
            c.start_stream().unwrap();
            let (began, mut n) = (Instant::now(), 0u64);
            while began.elapsed() < Duration::from_secs(40) {
                let room = c.get_available_space_in_frames().unwrap() as u64;
                let data: Vec<u8> = (n..n + room)
                    .flat_map(|i| {
                        let t = 2. * PI * i as f64 / rate;
                        let s = (0.1 * ((64. * t).sin() + (1000. * t).sin())) as f32;
                        [s, s].map(f32::to_le_bytes).concat()
                    })
                    .collect();
                r.write_to_device(&data, None).unwrap();
                n += room;
                std::thread::sleep(Duration::from_millis(20));
            }
        }

        #[test]
        #[ignore]
        fn live_sound() {
            let _ = wasapi::initialize_mta().ok();
            let mut tone = std::process::Command::new(std::env::current_exe().unwrap()).args(["helper_tone", "--ignored"]).env("KAIKU_TONE", "1").spawn().unwrap();
            let (pid, me) = (tone.id(), std::process::id());
            std::thread::sleep(Duration::from_secs(2));
            let rate = speakers().unwrap();
            let level = |pid| {
                let s = record(pid, 1.5);
                // Skip the start, where the recording may still be settling.
                let s = &s[s.len() / 4 / 2 * 2..];
                let peak = s.iter().fold(0f32, |a, b| a.max(b.abs()));
                (loudness(s, 64., rate), loudness(s, 1000., rate), peak, noise(s, rate))
            };
            let before = level(pid);
            println!("{rate} Hz, before {before:?}");

            let control = Arc::new(Control::default());
            let mut gains = [0.; 10];
            gains[5] = -12.;
            control.set(Eq { on: true, gains });
            let marker = std::env::temp_dir().join("kaiku-eq-test");
            let live = Live::start(pid, control.clone(), marker.clone(), |e| panic!("{e}"));
            // From the first moment, nothing may ever be louder than the tone itself.
            let start = record(me, 2.).iter().fold(0f32, |a, b| a.max(b.abs()));
            // The tone is a child of this process, so both are recorded here: what a listener hears.
            let (with, own) = (level(me), level(pid));
            println!("start peak {start}, with {with:?}, original {own:?}");
            // As if someone moved Soloist's slider in Windows' volume mixer.
            for v in volumes(pid).unwrap() {
                unsafe { v.SetMasterVolume(0.5, std::ptr::null()).unwrap() };
            }
            let moved = record(me, 1.);
            let burst = moved.iter().fold(0f32, |a, b| a.max(b.abs()));
            let half = level(me);
            println!("slider at half: peak {burst}, {half:?}");
            control.set(Eq { on: false, gains });
            std::thread::sleep(Duration::from_secs(1));
            let after = level(me);
            println!("after {after:?}");
            drop(live);
            let _ = tone.kill();

            let near = |a: f64, b: f64| (a - b).abs() < 1.;
            assert!(near(before.0, -20.) && near(before.1, -20.), "the test tone itself");
            assert!(near(with.0 - with.1, 12.) && (with.0 + 20.).abs() < 2., "1 kHz down 12 dB, the rest about as loud");
            assert!(own.1 < -95., "the original is silent");
            assert!(start < 0.28 && burst < 0.28, "no loud burst");
            assert!(near(half.0, with.0 - 6.), "the mixer slider still works");
            assert!(near(after.0, -20.) && near(after.1, -20.), "back to normal");
            assert!(with.3 < -90., "clean sound");
            assert!(!marker.exists());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(freq: f64, amp: f64) -> Vec<f32> {
        (0..48000).flat_map(|i| [(amp * (2. * PI * freq * i as f64 / RATE).sin()) as f32; 2]).collect()
    }
    fn change(gains: [f32; 10], freq: f64) -> f64 {
        let (mut f, mut s) = (Filter::new(RATE), tone(freq, 0.5));
        f.process(&mut s, &gains);
        let rms = |s: &[f32]| (s.iter().map(|x| (*x as f64).powi(2)).sum::<f64>() / s.len() as f64).sqrt();
        20. * (rms(&s[48000..]) / rms(&tone(freq, 0.5)[48000..])).log10()
    }

    #[test]
    fn bands_do_what_they_say() {
        assert!(change([0.; 10], 1000.).abs() < 0.01);
        let mut cut = [0.; 10];
        cut[5] = -12.;
        assert!((change(cut, 100.) - change(cut, 1000.) - 12.).abs() < 0.3);
        let mut boost = [0.; 10];
        boost[1] = 6.;
        assert!((change(boost, 64.) - change(boost, 4000.) - 6.).abs() < 0.3);
    }

    #[test]
    fn flat_changes_nothing() {
        let loud = tone(997., 1.);
        let (mut f, mut s) = (Filter::new(RATE), loud.clone());
        f.process(&mut s, &[0.; 10]);
        let late = (f.limiter.look - 1) * 2;
        assert!(s[late..] == loud[..loud.len() - late]);
    }

    #[test]
    fn same_sound_at_every_rate() {
        let mut gains = [0.; 10];
        (gains[0], gains[5]) = (12., -12.);
        // Loudness of a tone after the filter, and the highest peak of a loud one.
        let run = |rate: f64, freq: f64, amp: f64| {
            let mut s: Vec<f32> = (0..rate as usize * 2).flat_map(|i| [(amp * (2. * PI * freq * i as f64 / rate).sin()) as f32; 2]).collect();
            Filter::new(rate).process(&mut s, &gains);
            let s = &s[s.len() / 2..];
            (10. * (s.iter().map(|x| (*x as f64).powi(2)).sum::<f64>() / s.len() as f64).log10(), s.iter().fold(0f32, |a, x| a.max(x.abs())) as f64)
        };
        for rate in [44100., 96000., 192000.] {
            for freq in [32., 1000., 4000.] {
                assert!((run(rate, freq, 0.05).0 - run(RATE, freq, 0.05).0).abs() < 0.3, "{rate} {freq}");
            }
            assert!(run(rate, 32., 1.).1 <= CEILING + 1e-6);
        }
    }

    #[test]
    fn a_bit_louder_never_quieter() {
        // Ten tones as loud as in typical music, and Kaiku's presets.
        let music: Vec<f32> = (0..96000).flat_map(|i| [(BANDS.iter().zip(WEIGHTS).map(|(f, w)| 0.12 * w.sqrt() * (2. * PI * f * i as f64 / RATE + f).sin()).sum::<f64>()) as f32; 2]).collect();
        let power = |s: &[f32]| s[96000..].iter().map(|x| (*x as f64).powi(2)).sum::<f64>();
        for gains in [[12., 12., 9., 3., -1., -1., 0., 0., 0., 0.], [9., 8., 6., 3., 0., 0., 0., 0., 0., 0.], [0., 0., 0., 0., 0., 0., 3., 6., 8., 9.], [-6., -4., -1., 2., 5., 6., 6., 3., 0., -1.], [-7., -4., -3., 0., 2., 3., 2., 0., -3., -4.]] {
            let (mut f, mut s) = (Filter::new(RATE), music.clone());
            f.process(&mut s, &gains);
            let db = 10. * (power(&s) / power(&music)).log10();
            assert!(db > -0.8 && db < 6., "{gains:?}: {db:.1} dB");
        }
    }

    #[test]
    fn limiter_keeps_the_shape_of_loud_music() {
        // A boosted full-scale tone must get quieter, not squared off.
        let (mut f, mut s) = (Filter::new(RATE), tone(64., 1.));
        let mut gains = [0.; 10];
        gains[1] = 12.;
        f.process(&mut s, &gains);
        let left: Vec<f64> = s[48000..].iter().step_by(2).map(|x| *x as f64).collect();
        let peak = left.iter().fold(0f64, |a, x| a.max(x.abs()));
        let rms = (left.iter().map(|x| x * x).sum::<f64>() / left.len() as f64).sqrt();
        assert!(peak <= CEILING + 1e-6 && (peak / rms - 2f64.sqrt()).abs() < 0.03, "peak {peak}, rms {rms}");
    }

    #[test]
    fn never_past_full_scale_and_no_clicks() {
        for f in [40., 90., 1500.] {
            let (mut filter, mut s) = (Filter::new(RATE), tone(f, 1.));
            let (a, b) = s.split_at_mut(48000);
            filter.process(a, &[0.; 10]);
            filter.process(b, &[12.; 10]);
            // Louder steps than the tone's own slope would be heard as clicks. The limiter turning down makes it a bit steeper.
            let step = s.chunks(2).map(|c| c[0]).collect::<Vec<_>>().windows(2).map(|w| (w[1] - w[0]).abs()).fold(0., f32::max);
            assert!((step as f64) < 2. * PI * f / RATE * 1.5, "{f} Hz: {step}");
            assert!(s.iter().all(|x| x.abs() <= 1.));
        }
    }

    #[test]
    fn spectrum_shows_the_right_band() {
        let l = Spectrum::new(RATE).run(&tone(1000., 0.5));
        assert!((l[5] + 9.).abs() < 0.5, "{l:?}");
        assert!(l.iter().enumerate().all(|(i, v)| i == 5 || *v < l[5] - 6.), "{l:?}");
        let c = Control::default();
        assert!(!c.watched());
        assert_eq!(c.levels(), [SILENT; 10]);
        c.heard(l);
        assert!(c.watched() && c.levels() == l);
    }

    #[test]
    fn songs_fade_at_both_ends() {
        let item = |len| serde_json::json!({"entity_type": "track", "decorations": {"playback": {"duration_ms": len}}});
        let state = |pos| serde_json::json!({"type": "playback_state", "is_active": true, "item": item(200_000), "position": {"position_ms": pos, "timestamp_ms": 1000, "speed": 1}});
        let mut f = Fade { secs: 6., song: None };
        assert_eq!(f.gain(0.), 1.);
        f.hear(&state(100_000), 1000.);
        assert_eq!(f.gain(1000.), 1.);
        assert!((f.gain(98_000.) - 0.707).abs() < 0.01 && f.gain(101_000.) < 0.01, "half gone 3 s before the end");
        assert_eq!(f.gain(103_000.), 1., "no news: play on");
        f.hear(&serde_json::json!({"type": "track_changed", "item": item(180_000)}), 101_000.);
        assert!(f.gain(101_000.) < 0.01 && f.gain(102_000.) > 0.7 && f.gain(103_100.) == 1.);
        // Off, a podcast, or music on another device: untouched.
        f.hear(&serde_json::json!({"type": "track_changed", "item": {"entity_type": "episode", "decorations": {"playback": {"duration_ms": 9000}}}}), 0.);
        assert_eq!(f.gain(0.), 1.);
        f.hear(&state(0), 1000.);
        assert!(f.gain(1000.) < 0.01);
        f.secs = 0.;
        assert_eq!(f.gain(1000.), 1.);
    }

    #[test]
    fn control_rejects_bad_gains() {
        let c = Control::default();
        c.set(Eq { on: true, gains: [f32::NAN, 99., -99., 0., 0., 0., 0., 0., 0., 3.] });
        assert_eq!(c.get().gains, [0., 12., -12., 0., 0., 0., 0., 0., 0., 3.]);
    }
}

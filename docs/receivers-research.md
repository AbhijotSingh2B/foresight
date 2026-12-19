# Receivers research: making the PC a playback target for iPhone apps

Researched 2026-12-19 from project READMEs, release pages, npm and GitHub issues. Nothing was downloaded or run. Items marked (unverified) were not confirmed on a primary page.

## 1. YouTube app "cast" receiver (DIAL + Lounge)

**yt-cast-receiver** (patrickkfkan), npm, MIT.
- Latest on npm: 2.1.0 (2025-10-28). README changelog mentions 2.1.1 (no date). No GitHub releases. Maintained but slowly; the author calls it work-in-progress and "may not be reliable enough for production".
- Open issues: #11 (opened 2026-12-13) says YouTube Music on Android 9.49 ignores the receiver's playback state since mid-December 2026. This is a fresh protocol-drift sign. #7 "Not working, please fix" (May 2025). Only 2 open.
- How it works: DIAL server advertises over SSDP so the Cast button shows the PC. Manual "Link with TV code" pairing also works. YouTube.js (youtubei.js ^16) does the Innertube calls.
- It has no player. You subclass `Player` and implement doPlay(video, position), doPause, doResume, doStop, doSeek, doSetVolume/GetVolume, doGetPosition/GetDuration. You detect end-of-video yourself.
- Playing: the app must resolve and play the video itself. Options: open a browser window/embedded YouTube player (audible on the default Windows device, so loopback hears it), or use yt-dlp + mpv/ffplay headless (extra binaries; yt-dlp breaks often). Headless audio-only via yt-dlp is the fragile part. Browser window on youtube.com with the video id is the most robust, but ads and autoplay policy apply.
- On the iPhone: a Cast icon appears in the YouTube app; the PC shows up under its name; play, pause, seek, queue and volume work. Mute is not supported by the mobile apps (receiver sets volume 0). Autoplay is disabled if any sender lacks support.
- Dependencies: express, node-persist, query-string, uuid, line-by-line, newline-remove, @patrickkfkan/peer-dial, youtubei.js. This breaks the "only ws" rule (about 8 direct deps plus transitive).
- Licence catch: the DIAL server uses a forked peer-dial that the README says is "free for non commercial use". Fine for a personal app; a problem if the app is ever distributed commercially.
- Terms: it uses YouTube's private Innertube and Lounge APIs without Google approval. No account is needed, but Google can break it at any time. Do not redistribute casually.
- Node 24: engines say >=18, ESM-only. Fine (the project is ESM-capable).
- Alternative: write a tiny own DIAL + Lounge receiver. Large effort and the same fragility; not recommended.

## 2. Spotify Connect receiver

- **Premium is required** by every open-source Connect receiver (librespot README: "only works with Spotify Premium").
- **librespot** (Rust, MIT): latest release v0.8.0 (2025-11-10). No prebuilt assets at all, so you must build with Cargo yourself. Default audio backend rodio, discovery via libmdns (no Bonjour needed on Windows per README, runtime behaviour unverified). 100 open issues. Known problem: newer accounts hit "audio key error" (issue #1649, locked, no workaround). Disclaimer says Spotify likely forbids this; use is at your own risk.
- **go-librespot** (Go, GPL-3.0): latest v0.10.8 (2026-12-08), very active, 12 open issues. Release asset `go-librespot_windows_amd64.tar.gz` exists (prebuilt Windows binary). WASAPI backend plays to the default Windows device (so loopback capture hears it). Built-in mDNS responder, no Bonjour or Avahi needed. Config in `config.yml` (device_name, audio_backend, zeroconf_enabled, credentials: zeroconf/interactive/device_auth, server on port 3678 with an HTTP API and events, useful for now-playing and on/off). Single static binary (size not stated; Go binaries of this kind are typically 10-25 MB, unverified).
- **spotifyd**: Rust, wraps librespot, no Windows prebuilt in my research (unverified); not worth it.
- Terms: Spotify's developer terms do not mention Connect and bar reverse-engineering the Spotify Platform. These projects use the reverse-engineered protocol, so they are in a grey zone and could cause an account warning in theory. For a private, personal, Premium-account setup the practical risk is low but nonzero. Never bundle with credentials.
- Spotify's official Web API cannot make a PC a Connect target, so there is no sanctioned route.
- GPL-3.0 note: running go-librespot as a separate process (spawn it) does not make our app GPL. Redistributing the binary requires shipping its licence and source offer. Fine for personal use.
- Alternative: no receiver at all. The Spotify desktop app on the PC is itself a Connect target for the phone, and its audio already reaches the loopback capture. This costs nothing and is the zero-risk option.

## 3. AirPlay audio receiver on Windows

- **UxPlay** (GPL-3.0): v1.73.7 (2026-09-04) stable; v1.74 (June 2026, experimental) adds built-in mDNS, removing the Bonjour/Avahi dependency on Windows. Before 1.74, Windows needs Bonjour SDK 3.0. No prebuilt Windows binaries (build from source with MSYS2/MinGW-64). Needs GStreamer (base, good, bad, libav), OpenSSL 1.1.1+, libplist 2+. Total runtime is large (GStreamer is roughly 100-300 MB, unverified). 31 open issues; #539 (audio dies after pause/resume, July 2026, open); #535 mirroring on iOS 27 (open); 1.73.7 fixes a security bug and an iOS 27 TEARDOWN change, so the maintainer is tracking new iOS releases.
- Audio-only mode: streams ALAC with optional cover art (`-ca`, `-md` metadata). `-as <sink>` picks the GStreamer sink (on Windows `directsoundsink`/`wasapisink`, unverified), `-n name`, `-nohold`, `-pin`. Firewall and network profile (Public vs Private) often block discovery on Windows.
- Does iOS 18+ Apple Music work? UxPlay speaks the "legacy" AirPlay protocol. It does not implement AirPlay 2 multi-room. The README names Apple Music audio with cover art as a use, and I found no open issue saying iOS 18 Apple Music audio is broken, but I also found no explicit confirmation (unverified). Real-device testing is needed.
- **shairport-sync** (MIT-style): no native Windows build; only Cygwin is mentioned for the classic (AirPlay 1) build. AirPlay 2 mode needs NQPTP and supports Linux, FreeBSD, macOS, OpenBSD only. Not viable for Windows.
- **Shairport4w / ShairportQt**: AirPlay 1 audio receiver for Windows, slow development. AirPlay 1 mode on a modern iPhone works for Music but the iPhone may show it as an older device (unverified).
- Commercial AirPlay receivers for Windows (AirPlayServer by xenos1337, Airfoil Satellite, others) exist but are closed or unofficial; not bundleable.
- Bonjour: UxPlay <=1.73 needs it; 1.74 does not (experimental).

## 4. Bonus: Google Cast audio receiver on Windows

- Nothing mature. Google's open-source Open Screen `cast/standalone_receiver` exists, but real Cast senders (YouTube Music, Spotify, Google Home) require a device certificate that Google issues to manufacturers, so unofficial receivers are rejected by most apps.
- go-cast / GoCast are sender-plus-demo implementations; FCast (FUTO) is a different open protocol with its own senders (not the iPhone's YouTube Music/Spotify apps). Music Assistant's Chromecast-audio-emulation thread has no solution.
- Verdict: skip. Note YouTube's own DIAL cast (section 1) is the one Cast-like path that works without Google certificates, and Spotify has its Connect path.

## Recommendation

Build order:
1. **Spotify via go-librespot** first: prebuilt Windows binary, active (release 11 days ago), built-in mDNS, WASAPI to the default device, small HTTP API. One process, config file generated by us, pairing via zeroconf (iPhone sees the PC under Spotify's device list). Premium needed. Also offer the free option: just run the normal Spotify desktop app, which already works.
2. **AirPlay via UxPlay** second, audio-only (`-as`, no video), but only after trying 1.74's built-in mDNS on the real iPhone. The GStreamer dependency makes it the heaviest and the only one needing a build from source or a third-party-built bundle. Test iOS 18+ Apple Music first before investing.
3. **YouTube via yt-cast-receiver** third, as an npm dependency plus a browser-window or yt-dlp player. Cheapest to start (pure JS) but the least stable (open protocol-drift issue #11, non-commercial licence on peer-dial, private APIs).
4. Skip Google Cast.

Packaging:
- Binaries (go-librespot, UxPlay bundle): a `tools/` folder with a pinned version manifest (name, version, URL, SHA-256, size). A "Download" button on the page that fetches only after the owner agrees (project rule: no downloads without asking), verifies SHA-256, extracts into `tools/<name>/<version>/`. Keep binaries out of git.
- yt-cast-receiver: adding it breaks the single-dependency rule; either accept the owner's OK for one optional dependency installed on demand, or vendor-pin it. Keep it behind a feature switch.
- Process management: spawn each helper via child_process, restart with backoff, log stdout/stderr to the event log, kill on exit (Windows job-object caveat: use `taskkill /T` on shutdown), per-helper on/off switch persisted in `data/`.
- Audio routing: all helpers must output to the default Windows device so the existing loopback capture hears them. Do not change Windows sound settings, only document it.

Risks:
- Protocols are reverse-engineered and can break without notice (YouTube Lounge, Spotify auth, new iOS releases).
- Spotify: terms grey area, Premium needed, account-flag risk is low but real.
- GPL-3.0 (go-librespot, UxPlay): fine as separate processes for personal use; redistribution needs licence and source notices.
- Windows firewall prompts and Public network profile block mDNS/SSDP; the app needs a setup check and guidance.
- Three programs competing for the same service names and ports (4048 DDP is ours; UxPlay and go-librespot use their own).
- Latency: these receivers add buffering. The show's Delayed mode must be tuned per source.
- Bundle size: UxPlay's GStreamer runtime is large.

# Tapalog Relax

An iPhone-first, offline nature sound mixer for falling asleep. Choose a scene, press Play, lock the phone and let the sound fade gently to silence. Free, with no account, ads, paywalls or subscriptions.

## Current stage · P5 transfer and release, in progress

Backup: the user's compositions, changed scenes, unsaved changes and settings in one `.trelax` file (JSON, versioned; `src/model/backup.ts`). A file is checked and shown before anything is written; what differs comes in as a copy.

Own sounds: recorded with the microphone (asked for only by a tap on «Record») or taken from a file, trimmed to three minutes at most, made into a seamless loop and levelled with the built-in sounds (`src/audio/own.ts`). They stay in a database of their own on the phone (`src/model/own.ts`), never get into links or QR codes, and go into a backup only when the user ticks it: the first line of the file is then the JSON, the samples follow.

Catalog: 18 ready-made compositions of the built-in sounds on three shelves, for the night, for a child, for work (`src/model/catalog.ts`). Nothing is downloaded. Each can be listened to for half a minute and added to the collection; what played before comes back (`src/session/trial.ts`).

Sharing: a link, a QR code or a file with one composition (`src/model/share.ts`). The whole recipe is after `#` in the link, which browsers do not send to a server. The receiver sees what is inside first; nothing plays by itself. The QR encoder is the `qrcode` package (MIT), loaded only when the code is shown.

Installing: on an iPhone in a browser the gallery and the settings offer the steps to the home screen (`src/model/install.ts`). A page of the site opens the app as `?lang=ru`: the steps come at once, in that language, and the home-screen icon keeps it (`app.<lang>.webmanifest`, chosen in `index.html`).

About: the author's other programs, where the sounds and pictures come from, what iPhone does not let the app do, and licences (`src/ui/about.ts`). The tools for checks (journal, sound output) are hidden: five quick taps on the build line show them.

Network: the app loads its own files and asks for nothing else. Playing and going through the screens makes no requests; links to other sites open only on a tap.

Updates: a new build is collected next to the old one and checked as a whole. If it breaks off, or the site is updated half way, the old build goes on, also offline. It is applied on a tap, never during a session. Files that did not change are not loaded again. Compositions, drafts, settings and own sounds live apart from the app files and are not touched.

Supporting the project is not active: nothing of it is seen while `<meta name="support-link">` in `index.html` is empty (`src/model/support.ts`).

## P4 living scenes

The app is an installable web app (TypeScript + Vite). Sound is rendered live in an AudioWorklet. P1 proved it plays on a locked iPhone. P2 added six scenes, seven sound sources, a mixer with drafts, compare and undo, a library, a collection, the sleep timer, four interface languages and an offline set that can restore missing files.

P4 has begun with new sounds: white, pink, brown and green noise, synthesised on the device with no files and no loop, and a room fan (a CC0 recording). Birds and an owl (CC0 recordings) and far thunder (synthesised) come and go with pauses of a changing length, set per sound in the mixer; the same call never sounds twice in a row. Over a session nature falls asleep: birds sing less, then the wind, the single voices and the crickets fade, and only the steady background is left; it can be turned off in the timer. The mixer has three kinds of dynamics: static, natural and dynamic. Its second tab is a map: each sound can be put to a side, nearer or farther, or sent along a route, chosen or drawn by hand. The library shows its fifteen sounds three in a row. “Create an atmosphere” in the collection makes up a calm mix of one of four kinds, remembers the last twenty and offers favourite sounds more often. The scene has its surroundings: time of day and season by the clock and calendar or by hand, weather that follows the sounds (rain brings drops, wind brings clouds and leaves) or is chosen, and three modes of movement; none of it needs the network or the location. The mixer, the library, the timer and the scene slide up over the player, with a slider on every sound and a strip that shows and controls what plays. The timer has an “All night” choice: eight hours with a quiet fade over the last 30 minutes.

P3 was the closed-beta build for the night:

- three night modes: auto-lock, night clock, clock on the dimmed scene;
- the clock shows hours and minutes in dark red, amber, muted green or warm white, at 20 brightness steps (0–10 % by 1, then 20–100 % by 10), with a slow drift;
- clock gestures, each can be turned off: double tap for +15 min or «Sleep again», swipe for brightness and volume, hold to finish; one tap always shows the way back;
- «Sleep again»: 30 minutes, 30 s fade-in, half the normal volume;
- the screen is kept on while the clock is shown, with a choice for after the timer;
- after a call the sound may come back over 5 seconds; removed headphones always need a tap.

The clock lives in the app while the screen is on: iOS does not show it over the lock screen. Four of the sounds (stream, wind, fire, crickets) are temporary.

## Layout

| Path | Contents |
|---|---|
| `src/audio/` | P0 sound port, sleep envelope, audio-thread engine, worklet, AudioContext adapter |
| `src/session/` | Transport state machine |
| `src/model/` | Recipes, scenes, collection with drafts and undo, IndexedDB storage, app settings |
| `src/platform/` | Journal, offline/service worker, page and device events |
| `src/ui/`, `src/main.ts` | Interface, texts in four languages, scene art |
| `tests/` | Vitest suites (P0 parity, sources, noise, collection, night, T02, T03, T06–T09, T12, T13, T17, T20) |
| `scripts/` | iPhone HTTPS server and certificates, browser smoke test |
| `p0/` | Original P0 prototype, kept unchanged as the sound reference |

## Commands

```bash
npm install
```

```bash
npm run check
```

```bash
npm run iphone
```

```bash
npm run release
```

`npm run release` makes the files for a web server in `release/`, without the P0 prototype, from a clean commit. The build id is the time and hash of the commit, so the same commit gives the same files byte for byte: the script builds twice, compares, and prints a checksum. It publishes nothing. The app goes to https://relax.tapalog.com/ only by hand: Actions → Release → Run workflow. `SMOKE_DIST=release node scripts/smoke.mjs chromium` checks that folder.

`npm run dev` starts a local dev server; add `?speed=60` to the URL to watch a session on an accelerated clock (UI checks only). `npm run smoke` runs the built app in headless Chromium.

## Credits

- Product decisions: Saša (Alexander Kotov).
- Specification v0.2 (requirements, architecture, plan and checks), the interactive design mockup and the P0 audio prototype (`p0/`): Astra 6.3.
- P1–P5 implementation: Claude Code.

## Sources

Scene pictures (`src/assets/scenes/`): made with AI in ChatGPT for this project by Astra.

Forest: "Greenfield Park 08:23 Forest with birds" by Pjkasinski3, [Freesound #171699](https://freesound.org/people/Pjkasinski3/sounds/171699/), CC0 1.0.

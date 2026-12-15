# Tapalog Relax

An iPhone-first, offline nature sound mixer for falling asleep. Choose a scene, press Play, lock the phone and let the sound fade gently to silence. Free, with no account, ads, paywalls or subscriptions.

The specification by Astra 6.3 is in [docs/spec-v0.2](docs/spec-v0.2/) (Russian): requirements R01–R50, architecture, plan and checks T01–T21. The current stage, verified results and next step are in [docs/STATUS.md](docs/STATUS.md).

## Current stage · P1 audio on iPhone

The P1 build is an installable web app (TypeScript + Vite). It plays the approved P0 sound live in an AudioWorklet: Greenfield Park forest, synthetic rain and surf. It has independent channel levels, master volume, pause, a sleep timer with smooth fades, +15 minutes and a local exportable journal. The release gate is a test on a physical iPhone with the screen locked. Automated tests cannot establish that. See [docs/P1-IPHONE.md](docs/P1-IPHONE.md).

## Layout

| Path | Contents |
|---|---|
| `src/audio/` | P0 sound port, sleep envelope, audio-thread engine, worklet, AudioContext adapter |
| `src/session/` | Transport state machine and persisted settings |
| `src/platform/` | Journal, offline/service worker, page and device events |
| `src/ui/`, `src/main.ts` | P1 interface |
| `tests/` | Vitest suites (P0 parity, T03, T06–T09, T17, T20) |
| `scripts/` | iPhone HTTPS server and certificates, browser smoke test, icon generator |
| `p0/` | Original P0 prototype, kept unchanged as the sound reference |
| `docs/` | Assignment, status, traceability, iPhone test form, asset licences |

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

`npm run dev` starts a local dev server; add `?speed=60` to the URL to watch a session on an accelerated clock (UI checks only). `npm run smoke` runs the built app in headless Chromium.

## Credits

- Product decisions: Saša (Alexander Kotov).
- Specification v0.2 (requirements, architecture, plan and checks), the interactive design mockup and the P0 audio prototype (`p0/`): Astra 6.3.
- P1 implementation: Claude Code.

## Sources

Forest: "Greenfield Park 08:23 Forest with birds" by Pjkasinski3, [Freesound #171699](https://freesound.org/people/Pjkasinski3/sounds/171699/), CC0 1.0. All assets and their status are listed in [docs/ASSETS.md](docs/ASSETS.md).

# Tapalog Relax

An iPhone-first, offline nature sound mixer for falling asleep. Choose a scene, press Play, lock the phone and let the sound fade gently to silence. Free, with no account, ads, paywalls or subscriptions.

## Current stage · P2 first evening

The app is an installable web app (TypeScript + Vite). Sound is rendered live in an AudioWorklet. P1 proved it plays on a locked iPhone. P2 adds:

- six scenes;
- seven sound sources: the P0 forest, rain and surf, plus temporary synthesised stream, wind, fire and crickets;
- a mixer with drafts kept apart from the original, hold-to-compare and 20-step undo;
- a library and a collection of your own compositions;
- the sleep timer;
- four interface languages (English, Spanish, Ukrainian, Russian);
- an offline set that can restore missing files.

Scene backgrounds are temporary vector art.

## Layout

| Path | Contents |
|---|---|
| `src/audio/` | P0 sound port, sleep envelope, audio-thread engine, worklet, AudioContext adapter |
| `src/session/` | Transport state machine |
| `src/model/` | Recipes, scenes, collection with drafts and undo, IndexedDB storage, app settings |
| `src/platform/` | Journal, offline/service worker, page and device events |
| `src/ui/`, `src/main.ts` | Interface, texts in four languages, scene art |
| `tests/` | Vitest suites (P0 parity, sources, collection, T03, T06–T09, T13, T17, T20) |
| `scripts/` | iPhone HTTPS server and certificates, browser smoke test, icon generator |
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

`npm run dev` starts a local dev server; add `?speed=60` to the URL to watch a session on an accelerated clock (UI checks only). `npm run smoke` runs the built app in headless Chromium.

## Credits

- Product decisions: Saša (Alexander Kotov).
- Specification v0.2 (requirements, architecture, plan and checks), the interactive design mockup and the P0 audio prototype (`p0/`): Astra 6.3.
- P1 and P2 implementation: Claude Code.

## Sources

Forest: "Greenfield Park 08:23 Forest with birds" by Pjkasinski3, [Freesound #171699](https://freesound.org/people/Pjkasinski3/sounds/171699/), CC0 1.0.

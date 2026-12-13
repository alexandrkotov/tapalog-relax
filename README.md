# Tapalog Relax

An iPhone-first, offline nature sound mixer for falling asleep. Choose a scene, press Play, lock the phone and let the sound fade gently to silence.

## First milestone · audio under lock

The release gate is a test on a physical iPhone with the screen locked using the side button. All layers and their subtle variations must remain audible, preserve their balance during the fade and stop at the selected time. Suspend visuals while hidden. Test Safari and the installed Home Screen app separately. A desktop test cannot establish this.

## Product decisions

- Installable PWA. Support Android and desktop browsers as well. No account, ads, paywalls or subscriptions. Optional donations only.
- Start with rain, ocean surf and forest. Combine natural recordings and quiet randomized layers. Avoid sudden peaks, clicks, obvious loops and gaps.
- Let listeners adjust individual levels and master volume, save mixes, import recordings and keep downloaded packs and settings on the device.
- Use a dark animated vector landscape. Keep Sounds, Play/Pause, Timer and Volume within thumb reach. Put advanced options inside the relevant controls. Support English and Russian.
- First launch targets gentle rain at 40%, 60 minutes total, 10 seconds of fade-in and a smooth fade over the final 30 minutes. Restore preferences on later visits.
- Support independent fade lengths, linear, exponential and smooth curves, and a gentle 15-minute extension.

## Verification still required

Alongside the locked-screen test, check offline startup, interruptions, lock-screen controls, Bluetooth output and battery use over a full night. If background audio fails, record the device, OS, run mode and failure time before choosing a different playback architecture.

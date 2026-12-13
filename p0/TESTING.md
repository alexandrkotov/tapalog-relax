# Locked-screen audio probe

This is a timing experiment, not the final sound library. Three synthetic layers are mixed before playback into one local mono PCM WAV at 22,050 Hz. The phone's media player advances the audio. No JavaScript timer controls the fade or the stop. The display reads the media position.

Choose the mix before pressing Play. Adjust the device volume while listening. The two-second fade-in and the final fade over half of the session are baked into the samples. The 5-minute limit keeps each PCM buffer below 14 MB. Rendering a full night this way would require excessive memory. Live mixing, real recordings and long sessions are separate work.

## Run

From the p0 folder, run `node --test mix.test.mjs` to check the renderer. Serve this folder as a static site with the correct JavaScript MIME type for .mjs. For desktop smoke tests, use `python3 -m http.server 8080 --bind 127.0.0.1` and open http://127.0.0.1:8080/. For an iPhone use a trusted HTTPS origin reachable from the phone. Opening the HTML as a file will not load the module or install the offline cache.

## On a physical iPhone

1. Start at low system volume. Check the three tracks separately in 30-second runs, then enable all three. Compare with an unlocked baseline.
2. Select two minutes and press Start. Lock with the side button after 10 seconds. Listen without unlocking. The mix should soften after 1 minute, reach silence and end at 2 minutes. A separate stopwatch helps. Record any dropouts or abrupt changes.
3. Unlock and verify the end state. Repeat for five minutes from the installed Home Screen app. Wait for offline readiness, close the app, enable airplane mode, reopen it and repeat the test.
4. Check pause, resume and reset. Repeat after a call and with Bluetooth output. Record device model, OS, launch mode, elapsed time, audible behavior and the final position. An ended event alone does not prove background playback.

Physical iPhone results are pending. Do not claim continuous locked playback or all-night support from the automated tests.

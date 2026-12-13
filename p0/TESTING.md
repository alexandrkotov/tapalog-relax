# Locked-screen audio probe

The default two-minute test starts with only the Greenfield Park recording. The mixer combines stereo forest with optional synthetic rain and ocean before playback. A 22,050 Hz PCM WAV contains all timing. Without forest the output stays mono. The display follows the media position.

Choose the mix before pressing Play. Adjust volume on the device. The rendered samples include a two-second fade-in and a fade over the final half of the session. A five-minute stereo session uses 26.46 MB for the output buffer alone. This experiment does not support all-night sessions or live edits.

## Source

Greenfield Park 08:23 Forest with birds.mp3 by Pjkasinski3, [Freesound #171699](https://freesound.org/people/Pjkasinski3/sounds/171699/), [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). The public stereo preview from 00:16 to 01:01 was equalized to reduce rumble and sharp highs, then resampled. A three-second equal-power overlap blends the end into the beginning. Listen for gaps or volume jumps around 42 and 84 seconds.

## Run

From the p0 folder, run `node --test mix.test.mjs` to check the renderer. Serve this folder as a static site with the correct JavaScript MIME type for .mjs. For desktop smoke tests, use `python3 -m http.server 8080 --bind 127.0.0.1` and open http://127.0.0.1:8080/. For an iPhone use a trusted HTTPS origin reachable from the phone. Opening the HTML as a file will not load the module or install the offline cache.

## On a physical iPhone

1. Start at low system volume. Check the three tracks separately in 30-second runs, then enable all three. Compare with an unlocked baseline.
2. Select two minutes and press Start. Lock with the side button after 10 seconds. Listen without unlocking. The mix should soften after 1 minute, reach silence and end at 2 minutes. A separate stopwatch helps. Record any dropouts or abrupt changes.
3. Unlock and verify the end state. Repeat for five minutes from the installed Home Screen app. Wait for offline readiness, close the app, enable airplane mode, reopen it and repeat the test.
4. Check pause, resume and reset. Repeat after a call and with Bluetooth output. Record device model, OS, launch mode, elapsed time, audible behavior and the final position. An ended event alone does not prove background playback.

Physical iPhone results are pending. Do not claim continuous locked playback or all-night support from the automated tests.

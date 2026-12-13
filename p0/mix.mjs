// Short locked-screen experiment. Render timing into PCM before playback.
export const rate = 22050;
export const durations = [30, 120, 300];

export function envelope(t, length) {
  const x = Math.max(0, Math.min(1, t / 2, (length - t) / (length / 2)));
  return x * x * (3 - 2 * x);
}

// Keep timing decisions off the rain/ocean random stream. The original
// noise samples still excite the canopy, but gusts have their own rhythm.
function woodland(seed) {
  let state = (seed * 2147483646 | 0) + 1;
  function rand() {
    state = state * 16807 % 2147483647;
    return state / 2147483647;
  }
  const tau = Math.PI * 2;
  // Each syllable describes onset, duration, start/end frequencies and arc.
  const songs = [
    [[0,.28,1650,1310,340],[.36,.13,1530,2040,80],[.53,.24,1930,1280,180]],
    [[0,.19,1190,1480,180],[.26,.32,1540,1050,210]],
    [[0,.35,1420,1780,190],[.39,.10,1910,1620,120],[.54,.11,1790,1470,70],[.68,.21,1570,1260,40]]
  ];
  let notes = [], nextSong = 1.7 + rand()*.55;
  function sing(t) {
    const song = songs[Math.floor(rand()*songs.length)];
    const pitch = .92 + rand()*.25, speed = .86 + rand()*.28;
    const level = .034 + .016*rand();
    notes = [];
    for (const [start, duration, a, b, arc] of song) {
      const at = t + start*speed, span = duration*speed;
      const gain = level * (.75 + .25*rand());
      for (const [delay, echo] of [[0,1],[.073,.22],[.151,.10]]) {
        notes.push({at:at+delay, span, a, b, arc, pitch, gain:gain*echo, phase:0});
      }
    }
    nextSong = t + 6.2 + rand()*8.4;
  }
  let low = 0, mid = 0, bass = 0, high = 0;
  let gustAt = -1.4, span = 5.3, strength = .8;
  let flutter = 0, flutterTarget = .5, nextFlutter = 0;
  let air = 0, rustle = 0;
  return function sample(i, t, noise) {
    if (i % 64 === 0) {
      if (t >= nextSong) sing(t);
      else if (notes.length) {
        const last = notes[notes.length - 1];
        if (t > last.at + last.span) notes = [];
      }
      if (t > gustAt + span) {
        gustAt = t + .35 + 1.85*rand();
        span = 3.3 + 5.4*rand();
        strength = .60 + rand()*.40;
      }
      if (t >= nextFlutter) {
        flutterTarget = rand();
        nextFlutter = t + .05 + .16*rand();
      }
      flutter += .045*(flutterTarget-flutter);
      const gust = strength * Math.sin(Math.PI * Math.max(0,(t-gustAt)/span))**2;
      air = .41 + .87*gust + .075*Math.sin(t*1.43);
      rustle = .003 + .10*gust*gust*flutter;
    }
    // Low, rolling air through trunks and a short, lighter flutter in leaves.
    high += .55*(noise-high);
    mid += .145*(high-mid);
    low += .086*(mid-low);
    bass += .027*(low-bass);
    let sound = air*(low-bass) + rustle*(high-mid);
    for (const note of notes) {
      const u = (t-note.at)/note.span;
      if (u < 0 || u >= 1) continue;
      const hz = note.pitch * (note.a + (note.b-note.a)*u +
        note.arc*4*u*(1-u) + 13*Math.sin(tau*4*u));
      note.phase += tau*hz/rate;
      sound += note.gain * Math.sin(Math.PI*u)**2 *
        (Math.sin(note.phase) + .09*Math.sin(2*note.phase));
    }
    return sound;
  };
}

export function render(length, levels, random = Math.random) {
  if (!durations.includes(length) || levels.length !== 3 ||
      !levels.every(x => Number.isFinite(x) && x >= 0 && x <= 1)) {
    throw new RangeError('Invalid duration or mix');
  }
  const count = rate * length;
  const bytes = new ArrayBuffer(44 + count * 2);
  const view = new DataView(bytes);
  function label(offset, str) {
    for (let i = 0; i < str.length; i++) view.setUint8(offset+i, str.charCodeAt(i));
  }
  label(0, 'RIFF');
  view.setUint32(4, bytes.byteLength - 8, true);
  label(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  label(36, 'data');
  view.setUint32(40, count * 2, true);
  const [rain, ocean, forest] = levels;
  let mist = 0, swell = 0, drop = 0;
  let surf = 0, phase = 0, freq = 0, next = 0;
  let canopy;
  const gain = 0.72 / Math.max(1, rain + ocean + forest);
  for (let i = 0; i < count; i++) {
    const t = i / rate;
    if (i % 128 === 0) {
      surf = 0.58 + 0.32 * Math.sin(0.81*t + 0.5*Math.sin(0.29*t));
    }
    if (i >= next) {
      next = i + Math.floor(rate * (0.16 + random()*1.6));
      freq = (650 + 750 * random()) * 2*Math.PI/rate;
      drop = 0.025 + 0.05*random();
      phase = 0;
    }
    phase += freq;
    drop *= 0.996;
    const hiss = random()*2 - 1;
    mist += 0.34 * (hiss - mist);
    swell += 0.047 * (random()*2 - 1 - swell);
    const noise = random();
    if (i === 0 && forest) canopy = woodland(noise);
    const trees = forest ? canopy(i, t, noise*2 - 1) : 0;
    const layers = rain*(mist*0.36 + hiss*0.05 + drop*Math.sin(phase))
      + ocean*surf*swell*1.8 + forest*trees;
    const amplitude = gain * envelope(t, length) * layers;
    view.setInt16(44+i*2, Math.round(32767*Math.max(-1, Math.min(1, amplitude))), true);
  }
  return bytes;
}

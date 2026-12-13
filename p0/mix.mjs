// Short locked-screen experiment. Render timing into PCM before playback.
export const rate = 22050;
export const durations = [30, 120, 300];

export function envelope(t, length) {
  const x = Math.max(0, Math.min(1, t / 2, (length - t) / (length / 2)));
  return x * x * (3 - 2 * x);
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
  let mist = 0, swell = 0, leaves = 0, wind = 0, drop = 0;
  let surf = 0, breeze = 0, phase = 0, freq = 0, next = 0;
  const gain = 0.72 / Math.max(1, rain + ocean + forest);
  for (let i = 0; i < count; i++) {
    const t = i / rate;
    if (i % 128 === 0) {
      surf = 0.58 + 0.32 * Math.sin(0.81*t + 0.5*Math.sin(0.29*t));
      breeze = 0.52 + 0.19*Math.sin(0.47*t) + 0.13*Math.sin(1.14*t);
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
    leaves += 0.16 * (random()*2 - 1 - leaves);
    wind += 0.012 * (leaves - wind);
    const layers = rain*(mist*0.36 + hiss*0.05 + drop*Math.sin(phase))
      + ocean*surf*swell*1.8 + forest*breeze*(leaves*0.55 + wind*2.4);
    const amplitude = gain * envelope(t, length) * layers;
    view.setInt16(44+i*2, Math.round(32767*Math.max(-1, Math.min(1, amplitude))), true);
  }
  return bytes;
}

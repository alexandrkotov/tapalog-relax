// Short locked-screen experiment. Render timing into PCM before playback.
export const rate = 22050;
export const durations = [30, 120, 300];

export function envelope(t, length) {
  const x = Math.max(0, Math.min(1, t / 2, (length - t) / (length / 2)));
  return x * x * (3 - 2 * x);
}

// This asset is authored as a canonical 44-byte PCM header + stereo frames.
export function readForest(buffer) {
  const h = new DataView(buffer);
  if (buffer.byteLength !== 44 + 42*rate*4 ||
      h.getUint32(0) !== 0x52494646 || h.getUint32(8) !== 0x57415645 ||
      h.getUint16(20,true) !== 1 || h.getUint16(22,true) !== 2 ||
      h.getUint32(24,true) !== rate || h.getUint16(34,true) !== 16 ||
      h.getUint32(36) !== 0x64617461 || h.getUint32(40,true) !== buffer.byteLength-44) {
    throw new Error('Invalid Greenfield recording');
  }
  return new Int16Array(buffer,44);
}

export function render(length, levels, random = Math.random, recording = null) {
  if (!durations.includes(length) || levels.length !== 3 ||
      !levels.every(x => Number.isFinite(x) && x >= 0 && x <= 1)) {
    throw new RangeError('Invalid duration or mix');
  }
  const [rain, ocean, forest] = levels;
  if (forest && (!(recording instanceof Int16Array) || recording.length !== 42*rate*2)) {
    throw new Error('Forest not loaded');
  }
  const channels = forest ? 2 : 1;
  const count = rate * length;
  const bytes = new ArrayBuffer(44 + count * channels * 2);
  const view = new DataView(bytes);
  function label(offset, str) {
    for (let i = 0; i < str.length; i++) view.setUint8(offset+i, str.charCodeAt(i));
  }
  label(0, 'RIFF');
  view.setUint32(4, bytes.byteLength - 8, true);
  label(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  label(36, 'data');
  view.setUint32(40, count * channels * 2, true);
  // Leave room for drizzle at the bottom of the slider. Use the same
  // effective gain for headroom so quiet rain doesn't duck the forest.
  const rainGain = rain * rain;
  const bedGain = 0.56 + 0.4 * rain;
  const tapGain = 1 - 0.65 * rain;
  const chance = (12 + 24 * rain) / rate;
  let mist = 0, swell = 0, surf = 0;
  let drop = 0, attack = 0, decay = 0;
  let cursor = 0;
  const gain = 0.72 / Math.max(1, rainGain + ocean + forest);
  for (let i = 0; i < count; i++) {
    const t = i / rate;
    if (i % 128 === 0) {
      surf = 0.58 + 0.32 * Math.sin(0.81*t + 0.5*Math.sin(0.29*t));
    }
    const hiss = random()*2 - 1;
    mist += 0.34 * (hiss - mist);
    swell += 0.047 * (random()*2 - 1 - swell);
    // Short, softly attacked bursts on leaves instead of a steady wash.
    const hit = random();
    if (hit < chance) {
      const weight = hit / chance;
      drop = Math.max(drop, 0.15 + 0.65 * weight * weight);
      decay = 0.992 + 0.005 * weight;
    }
    attack += 0.045 * (drop - attack);
    drop *= decay;
    const rainfall = bedGain * (mist*0.36 + hiss*0.05) + tapGain * attack * (hiss - mist);
    const center = rainGain * rainfall + ocean*surf*swell*1.8;
    const master = gain * envelope(t, length);
    for (let ch = 0; ch < channels; ch++) {
      const trees = forest ? forest * recording[cursor++]/32768 : 0;
      const amplitude = master * (center + trees);
      view.setInt16(44+(i*channels+ch)*2, Math.round(32767*Math.max(-1, Math.min(1, amplitude))), true);
    }
    if (forest && cursor === recording.length) cursor = 0;
  }
  return bytes;
}

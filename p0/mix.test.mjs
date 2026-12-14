import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {durations, rate, envelope, render, readForest} from './mix.mjs';
const file = readFileSync(new URL('./greenfield.wav',import.meta.url));
const loop = readForest(Uint8Array.from(file).buffer);

for (const seconds of durations) test('Timing and PCM layout for '+seconds+'s', () => {
  const data = render(seconds, [0.65,0.4,0.25], Math.random, loop);
  const view = new DataView(data);
  assert.equal(view.getUint32(24,true),rate);
  assert.equal(view.getUint16(22,true),2);
  assert.equal(view.getUint32(40,true),rate*seconds*4);
  assert.equal(data.byteLength, 44+rate*seconds*4);
  assert.equal(view.getInt16(44,true),0);
  assert.equal(view.getInt16(data.byteLength-2,true),0);
  assert.equal(envelope(0, seconds),0);
  assert.equal(envelope(2, seconds),1);
  assert.equal(envelope(seconds/2, seconds),1);
  assert.equal(envelope(seconds, seconds),0);
  for (let i = seconds/2; i < seconds; i+=0.25) {
    assert.ok(envelope(i,seconds) >= envelope(i+0.25,seconds));
  }
});

test('Layers are independently audible, additive and stay quiet at the end', () => {
  function mix(levels) {
    let seed = 1;
    return new Int16Array(render(30, levels, () => (seed = seed*16807%2147483647)/2147483647, loop),44);
  }
  const parts = [[.3,0,0],[0,.3,0],[0,0,.3]].map(mix);
  const combined = mix([.3,.3,.3]);
  for (const part of parts) assert.ok(part.some(n=>Math.abs(n)>100));
  for (let i=0; i<combined.length; i++) {
    assert.ok(Math.abs(combined[i]-parts[0][i>>1]-parts[1][i>>1]-parts[2][i])<=2);
    if (i >= combined.length-2205) assert.ok(Math.abs(combined[i]) < 6);
  }
  assert.ok(mix([0,0,0]).every(n=>n===0));
});
test('Reject unsupported lengths and unsafe levels before allocation', () => {
  for (const time of [-1, 3600, NaN]) assert.throws(()=>render(time,[1,1,1]), RangeError);
  for (const x of [-1,2,NaN]) assert.throws(()=>render(30,[1,1,x]), RangeError);
});

test('Both forest channels repeat without padding, clipping or a silent seam', () => {
  const pcm = new Int16Array(render(120,[0,0,1],Math.random,loop),44);
  assert.ok(loop.some((sample,i)=>i%2===0 && sample !== loop[i+1]));
  for (let i=loop.length-2*rate; i<loop.length+2*rate; i++) {
    assert.equal(pcm[i],Math.round(.72*32767*loop[i%loop.length]/32768) || 0);
  }
  for (let ch=0;ch<2;ch++) {
    assert.ok(Math.abs(loop[loop.length-2+ch]-loop[ch]) < 1000);
    for (let start=0;start<loop.length;start+=rate/5) {
      let sum=0;
      for(let i=start+ch;i<start+rate/5;i+=2) sum+=loop[i]**2;
      assert.ok(sum/(rate/10)>100**2);
    }
  }
  assert.ok(!pcm.some(n=>Math.abs(n)>=32767));
});

test('Missing or damaged audio only blocks mixes that need it', () => {
  assert.throws(()=>readForest(new ArrayBuffer(0)),/Invalid/);
  assert.throws(()=>render(30,[0,0,1]),/not loaded/);
  assert.equal(render(30,[1,0,0]).byteLength,44+rate*60);
});

test('20% rain stays behind 80% forest without reducing the recording', () => {
  function pcm(rain, forest) {
    let seed = 7;
    const random = () => (seed = seed*16807%2147483647)/2147483647;
    return new Int16Array(render(30,[rain,0,forest],random,loop),44);
  }
  const trees = pcm(0,.8), rain = pcm(.2,0), mix = pcm(.2,.8);
  let rainEnergy = 0, treeEnergy = 0;
  for (let i=2*rate*2; i<15*rate*2; i++) {
    const difference = mix[i]-trees[i];
    assert.ok(Math.abs(difference-rain[i>>1]) <= 1);
    rainEnergy += difference**2;
    treeEnergy += trees[i]**2;
  }
  const relativeDb = 10*Math.log10(rainEnergy/treeEnergy);
  assert.ok(relativeDb > -21 && relativeDb < -14, String(relativeDb));
  const full = pcm(1,0);
  assert.ok(!full.some(n => Math.abs(n) >= 32767));
  assert.ok(full.some(n => Math.abs(n) > 5000));
});

test('Waves rise in 4.1-5.5 s and recede in 7.9-10.5 s without a fixed beat', () => {
  // Keep the water noise at a constant level to measure just its envelope.
  let draw = 0, seed = 11;
  const random = () => ++draw % 3 === 2 ? .75 : (seed = seed*16807%2147483647)/2147483647;
  const samples = new Int16Array(render(120,[0,1,0],random),44);
  const peaks = [], troughs = [];
  const step = rate/10;
  for (let i=2*rate+step; i<60*rate-step; i+=step) {
    const y = samples[i];
    if (y > samples[i-step] && y >= samples[i+step]) peaks.push(i/rate);
    if (y < samples[i-step] && y <= samples[i+step]) troughs.push(i/rate);
  }
  assert.ok(peaks.length >= 4 && peaks.length <= 5);
  const intervals = [];
  for (let i=1; i<peaks.length; i++) {
    const retreat = troughs[i-1] - peaks[i-1];
    const rise = peaks[i] - troughs[i-1];
    assert.ok(retreat >= 7.79 && retreat <= 10.61);
    assert.ok(rise >= 3.99 && rise <= 5.61);
    intervals.push(retreat + rise);
  }
  assert.ok(Math.max(...intervals) - Math.min(...intervals) > .2);
});


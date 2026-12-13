import {test} from 'node:test';
import assert from 'node:assert/strict';
import {durations, rate, envelope, render} from './mix.mjs';

for (const seconds of durations) test('Timing and PCM layout for '+seconds+'s', () => {
  const data = render(seconds, [0.65,0.4,0.25]);
  const view = new DataView(data);
  assert.equal(view.getUint32(24,true),rate);
  assert.equal(view.getUint32(40,true),rate*seconds*2);
  assert.equal(data.byteLength, 44+rate*seconds*2);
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
    return new Int16Array(render(30, levels, () => (seed = seed*16807%2147483647)/2147483647),44);
  }
  const parts = [[.3,0,0],[0,.3,0],[0,0,.3]].map(mix);
  const combined = mix([.3,.3,.3]);
  for (const part of parts) assert.ok(part.some(n=>Math.abs(n)>100));
  for (let i=0; i<combined.length; i++) {
    assert.ok(Math.abs(combined[i]-parts[0][i]-parts[1][i]-parts[2][i])<=2);
    if (i >= combined.length-2205) assert.ok(Math.abs(combined[i]) < 6);
  }
  assert.ok(mix([0,0,0]).every(n=>n===0));
});
test('Reject unsupported lengths and unsafe levels before allocation', () => {
  for (const time of [-1, 3600, NaN]) assert.throws(()=>render(time,[1,1,1]), RangeError);
  for (const x of [-1,2,NaN]) assert.throws(()=>render(30,[1,1,x]), RangeError);
});

test('Forest has less sustained hiss than rain, with gusts and quiet gaps', () => {
  function stats(levels) {
    let seed = 1639;
    const pcm = new Int16Array(render(30, levels, () =>
      (seed = seed*16807%2147483647)/2147483647),44);
    // Exclude both fades. First differences emphasize high frequencies.
    let energy = 0, difference = 0;
    const windows = [];
    for (let start = rate*2; start < rate*15; start += rate/10) {
      let sum = 0;
      for (let i = start; i < start+rate/10; i++) {
        sum += pcm[i]**2;
        difference += (pcm[i]-pcm[i-1])**2;
      }
      windows.push(sum);
      energy += sum;
    }
    windows.sort((a,b) => a-b);
    return {brightness:difference/energy, contrast:windows[117]/windows[13]};
  }
  const trees = stats([0,0,1]);
  assert.ok(trees.brightness < stats([1,0,0]).brightness/5);
  assert.ok(trees.contrast > 3);
});

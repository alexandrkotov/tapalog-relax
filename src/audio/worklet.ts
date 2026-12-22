/// <reference types="audioworklet" />
// AudioWorklet processor: thin wrapper around EngineCore.
// Status goes to the main thread every 250 ms of rendered audio; ticks every
// minute of session time carry the audio thread's own wall clock, so the
// journal shows whether audio kept running while the page was throttled.

import { EngineCore } from './core.ts';
import { RATE } from './nature.ts';
import type { FromWorklet, ToWorklet } from './protocol.ts';
import { Resampler } from './resampler.ts';

class RelaxProcessor extends AudioWorkletProcessor {
  private readonly core = new EngineCore();
  private readonly resampler = new Resampler(this.core, sampleRate);
  private sinceStatus = 0;
  private readonly statusEvery = Math.round(sampleRate / 4);

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<ToWorklet>) => this.receive(event.data);
    this.send({ type: 'ready', sampleRate, internalRate: RATE });
  }

  private send(message: FromWorklet): void {
    this.port.postMessage(message);
  }

  private receive(m: ToWorklet): void {
    try {
      switch (m.type) {
        case 'forest': this.core.nature.setRecording(m.pcm); break;
        case 'loop': this.core.setLoop(m.source, m.pcm); break;
        case 'calls': this.core.setCalls(m.source, m.pcm); break;
        case 'own': this.core.setOwn(m.slot, m.id, m.pcm); break;
        case 'gaps': this.core.setGaps(m.gaps); break;
        case 'dynamics': this.core.setDynamics(m.dynamics); break;
        case 'places': this.core.setPlaces(m.places, m.glide); break;
        case 'hold': this.core.hold(m.source, m.at); break;
        case 'phase': this.core.setPhase(m.source, m.phase); break;
        case 'start': this.core.start(m.runId, m.plan, m.mix, m.master, m.speed, m.balance); break;
        case 'mix': this.core.setMix(m.mix, m.glide); break;
        case 'balance': this.core.setBalance(m.on); break;
        case 'master': this.core.setMaster(m.master); break;
        case 'pause': this.core.pause(); break;
        case 'resume': this.core.resume(m.fade); break;
        case 'extend': this.core.extend(); break;
        case 'stop': this.core.stop(m.fade); break;
      }
      this.flush();
      this.send({ type: 'status', status: this.core.status(), wall: Date.now() });
    } catch (error) {
      this.send({ type: 'error', message: String(error) });
    }
  }

  private flush(): void {
    for (const e of this.core.takeEvents()) {
      if (e.type === 'plan') this.send({ ...e, wall: Date.now() });
      else this.send({ type: e.type, status: e.status, wall: Date.now() });
    }
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    const left = out[0];
    const right = out[1] ?? left;
    this.resampler.process(left, right);
    this.flush();
    this.sinceStatus += left.length;
    if (this.sinceStatus >= this.statusEvery) {
      this.sinceStatus = 0;
      const status = this.core.status();
      if (status.state !== 'idle' && status.state !== 'ended') {
        this.send({ type: 'status', status, wall: Date.now() });
      }
    }
    return true;
  }
}

registerProcessor('tapalog-relax', RelaxProcessor);

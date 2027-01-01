/// <reference types="audioworklet" />
import { Engine, type Asset } from '../../../engine/src/index.ts';
import { Tap } from './tap.ts';

class WaveForge extends AudioWorkletProcessor {
  e = new Engine(sampleRate); n = 0; rec: { ch: number; buf: Float32Array; w: number; pos: number; started: boolean } | null = null; zero = new Float32Array(128); tap: Tap | null = null;
  constructor() {
    super();
    this.e.onMissing = key => this.port.postMessage({ t: 'missing', key });
    this.e.onMissingDefinition = id => this.port.postMessage({ t: 'missingDef', id });
    this.port.onmessage = ({ data: m }) => {
      const e = this.e;
      switch (m.t) {
        case 'doc': e.setProject(m.doc); break;
        case 'patch': e.patch(m.ops); break;
        case 'asset': e.addAsset(m.key, m.asset as Asset); break;
        case 'drop': e.dropAsset(m.key); break;
        case 'def': e.setDefinition(m.id, m.def); break;
        case 'play': e.play(m.pos ?? e.pos, m.countIn ?? 0); break;
        case 'stop': e.stop(); this.flush(true); break;
        case 'seek': e.seek(m.pos); break;
        case 'metronome': e.metronome = m.on; break;
        case 'on': e.noteOn(m.track, m.pitch, m.vel); this.port.postMessage({ t: 'note', on: true, track: m.track, pitch: m.pitch, vel: m.vel, pos: e.pos, playing: e.playing && e.countIn <= 0 }); break;
        case 'off': e.noteOff(m.track, m.pitch); this.port.postMessage({ t: 'note', on: false, track: m.track, pitch: m.pitch, vel: 0, pos: e.pos, playing: e.playing && e.countIn <= 0 }); break;
        case 'cc': e.liveCC(m.track, m.cc, m.value); break;
        case 'live': e.setLive(m.track, m.param, m.value); break;
        case 'preview': e.startPreview(m.key, m.start, m.end, m.loop, m.rev, m.gain); break;
        case 'stopPreview': e.stopPreview(); break;
        case 'watch': e.watch = m.on ? ev => this.port.postMessage({ t: 'watch', ev }) : null; break;
        case 'panic': e.panic(); break;
        case 'tap': if (!m.track) this.tap = null; else { this.tap ??= new Tap(sampleRate); this.tap.track = m.track; this.tap.source = m.source; } break;
        case 'rec': this.rec = m.on ? { ch: m.channels, buf: new Float32Array(4096 * m.channels), w: 0, pos: 0, started: false } : (this.flush(true), null); break;
      }
    };
  }
  flush(end = false) {
    const r = this.rec; if (!r) return;
    if (r.w) this.port.postMessage({ t: 'rec', data: r.buf.slice(0, r.w), pos: r.pos }); r.w = 0;
    if (end) { this.port.postMessage({ t: 'recEnd' }); this.rec = null; }
  }
  process(inp: Float32Array[][], out: Float32Array[][]) {
    const e = this.e, L = out[0][0], R = out[0][1] ?? new Float32Array(L.length), iL = inp[0]?.[0], iR = inp[0]?.[1] ?? iL, r = this.rec;
    if (r && e.playing && e.countIn <= 0) { // カウントイン後の先頭から、再生位置と揃えて記録する
      if (!r.started) { r.started = true; this.port.postMessage({ t: 'recStart', pos: e.pos, tick: e.tempo.toTick(e.pos / sampleRate) }); }
      const a = iL ?? this.zero, b = iR ?? this.zero;
      for (let i = 0; i < L.length; i++) { r.buf[r.w++] = a[i]; if (r.ch === 2) r.buf[r.w++] = b[i]; }
      if (r.w >= r.buf.length) this.flush();
    }
    this.tap?.push(e, iL, L.length); // 位置が進む前に読む
    e.process(L, R, L.length, iL, iR);
    if (++this.n % 8 === 0) this.port.postMessage({ t: 'pos', pos: e.pos, playing: e.playing, countIn: e.countIn, time: currentTime + L.length / sampleRate, preview: e.previewPos, meters: e.readMeters(), ...(this.tap ? { tap: this.tap.read(e) } : {}), ...(this.n % 40 === 0 ? { loud: e.loud.read() } : {}) });
    return true;
  }
}
registerProcessor('waveforge', WaveForge);

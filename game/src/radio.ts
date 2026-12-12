// „Радио Лудо“: a few little chiptune loops, synthesised with WebAudio (no music files), plus tyre squeals.
// R / the 📻 button / gamepad Y steps through the stations, then off.

interface Song { name: string; bpm: number; scale: number[]; root: number; lead: number[]; bass: number[]; wave: OscillatorType }
// melodies as scale steps per eighth note (-1 = rest); all original little tunes
const SONGS: Song[] = [
  { name: 'Радио Лудо 1 · „Кон Буњаковец“', bpm: 132, scale: [0, 2, 3, 5, 7, 8, 11], root: 57, wave: 'square',
    lead: [0, 2, 4, 2, 5, 4, 2, -1, 0, 2, 4, 7, 5, 4, 2, 4, 3, 3, 5, 3, 6, 5, 3, -1, 4, 2, 1, 2, 0, -1, 0, -1],
    bass: [0, -1, 0, -1, 0, -1, 4, -1, 0, -1, 0, -1, 0, -1, 4, -1, 3, -1, 3, -1, 3, -1, 5, -1, 4, -1, 4, -1, 0, -1, 4, -1] },
  { name: 'Радио Лудо 2 · „Ноќна смена“', bpm: 96, scale: [0, 2, 3, 5, 7, 9, 10], root: 50, wave: 'triangle',
    lead: [4, -1, -1, 6, 7, -1, 6, -1, 4, -1, 3, -1, 2, -1, -1, -1, 2, -1, -1, 4, 5, -1, 4, -1, 2, -1, 1, -1, 0, -1, -1, -1],
    bass: [0, -1, -1, -1, 4, -1, -1, -1, 5, -1, -1, -1, 3, -1, -1, -1, 2, -1, -1, -1, 5, -1, -1, -1, 4, -1, -1, -1, 0, -1, 4, -1] },
  { name: 'Радио Лудо 3 · „Бурек експрес“', bpm: 154, scale: [0, 2, 4, 5, 7, 9, 11], root: 60, wave: 'sawtooth',
    lead: [0, 0, 4, 4, 5, 5, 4, -1, 3, 3, 2, 2, 1, 1, 0, -1, 4, 4, 3, 3, 2, 2, 1, -1, 4, 4, 3, 3, 2, 2, 1, -1],
    bass: [0, -1, 4, -1, 0, -1, 4, -1, 3, -1, 4, -1, 1, -1, 0, -1, 0, -1, 3, -1, 2, -1, 4, -1, 0, -1, 3, -1, 2, -1, 4, -1] },
];

export interface Radio {
  next(): string;              // switch station; returns the new station's name ('' = off)
  /** A quick run of notes: up when the taxi grows, down when it shrinks back. */
  power(up: boolean): void;
  squeal(level: number): void; // tyre squeal while drifting, 0..1
  readonly on: boolean;
  destroy(): void;
}

export function buildRadio(): Radio {
  let ac: AudioContext | null = null, master: GainNode | null = null, station = -1, timer = 0, step = 0, nextT = 0;
  let sq: { g: GainNode; o: OscillatorNode; f: BiquadFilterNode; n: AudioBufferSourceNode } | null = null;
  const ctx = () => {
    if (!ac) {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      ac = new AC();
      master = ac.createGain(); master.gain.value = 0.16; master.connect(ac.destination);
    }
    if (ac.state === 'suspended') ac.resume();
    return ac;
  };
  const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
  function note(freq: number, t: number, dur: number, type: OscillatorType, vol: number) {
    const a = ac!, o = a.createOscillator(), g = a.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master!); o.start(t); o.stop(t + dur + 0.02);
  }
  function tick() {
    if (station < 0 || !ac) return;
    const s = SONGS[station], eighth = 60 / s.bpm / 2;
    if (nextT < ac.currentTime) nextT = ac.currentTime + 0.05;
    while (nextT < ac.currentTime + 0.25) {
      const i = step % s.lead.length, oct = Math.floor(step / s.lead.length) % 4 === 3 ? 12 : 0;   // every fourth round an octave up
      const L = s.lead[i], B = s.bass[i];
      if (L >= 0) note(hz(s.root + 12 + oct + s.scale[L % 7] + 12 * Math.floor(L / 7)), nextT, eighth * 0.9, s.wave, s.wave === 'square' ? 0.09 : 0.13);
      if (B >= 0) note(hz(s.root - 12 + s.scale[B % 7]), nextT, eighth * 1.4, 'triangle', 0.22);
      if (i % 2 === 0) {                                   // a tiny hi-hat
        const b = ac.createBufferSource(), g = ac.createGain(), h = ac.createBiquadFilter();
        const buf = ac.createBuffer(1, 800, ac.sampleRate), d = buf.getChannelData(0);
        for (let k = 0; k < 800; k++) d[k] = Math.random() * 2 - 1;
        h.type = 'highpass'; h.frequency.value = 7000; b.buffer = buf; g.gain.value = i % 4 === 0 ? 0.05 : 0.025;
        b.connect(h); h.connect(g); g.connect(master!); b.start(nextT);
      }
      nextT += eighth; step++;
    }
  }
  function noiseLoop(a: AudioContext): AudioBufferSourceNode {
    const b = a.createBufferSource(), buf = a.createBuffer(1, a.sampleRate, a.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    b.buffer = buf; b.loop = true; return b;
  }

  return {
    get on() { return station >= 0; },
    next() {
      station = station + 1 >= SONGS.length ? -1 : station + 1;
      if (station >= 0) { ctx(); step = 0; nextT = 0; if (!timer) timer = window.setInterval(tick, 60); tick(); }
      return station >= 0 ? SONGS[station].name : '';
    },
    power(up) {
      const a = ctx(), run = [0, 3, 7, 10, 14, 19];
      (up ? run : run.reverse()).forEach((n, i) => note(hz(62 + n), a.currentTime + i * 0.055, 0.14, 'square', 0.3));
    },
    squeal(level) {
      if (level <= 0.02 && !sq) return;
      const a = ctx();
      if (!sq) {                                          // a resonant noise band with a little vibrato
        const n = noiseLoop(a), f = a.createBiquadFilter(), g = a.createGain(), o = a.createOscillator(), og = a.createGain();
        f.type = 'bandpass'; f.frequency.value = 1500; f.Q.value = 9; g.gain.value = 0;
        o.frequency.value = 9; og.gain.value = 120; o.connect(og); og.connect(f.frequency);
        n.connect(f); f.connect(g); g.connect(a.destination); n.start(); o.start();
        sq = { g, o, f, n };
      }
      sq.g.gain.setTargetAtTime(Math.min(0.16, level * 0.16), a.currentTime, 0.04);
      sq.f.frequency.setTargetAtTime(1200 + level * 700, a.currentTime, 0.05);
    },
    destroy() {
      clearInterval(timer);
      try { sq?.n.stop(); sq?.o.stop(); } catch { /* already stopped */ }
      ac?.close().catch(() => {});
    },
  };
}

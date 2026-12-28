import { describe, expect, it } from 'vitest';
import { buildMachine } from '../mechanism/machine';
import { PRESETS } from '../presets';
import { layoutMachine } from '../scene/layout';
import { DEFAULT_DISTANCE, DistanceProcessor, REFERENCE_DISTANCE_M, sourcePan, type DistanceParams } from './distance';
import { DEFAULT_SYNTH, SirenSynth } from './synth';

const SR = 48000;
const IGA = [8, 9, 10, 12, 15, 10, 9, 8].map((ports, i) => ({ ports, ratio: i < 4 ? 1 : 0.75 }));

const rms = (x: Float32Array): number => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);
const correlation = (a: Float32Array, b: Float32Array): number => a.reduce((s, v, n) => s + v * b[n]!, 0) / a.length / (rms(a) * rms(b));
const maxStep = (x: Float32Array): number => x.reduce((m, v, n) => (n ? Math.max(m, Math.abs(v - x[n - 1]!)) : 0), 0);

function synthWith(open: readonly number[], pans?: readonly number[], gain = DEFAULT_SYNTH.gain): SirenSynth {
  const s = new SirenSynth({ ...DEFAULT_SYNTH, gain, sampleRate: SR, nominalRps: 60, sirens: IGA });
  s.setTarget({ motorRps: 59.2, covers: IGA.map((_, i) => (open.includes(i) ? 0.9 : 0)) });
  if (pans) s.setPans(pans);
  return s;
}

/** 合成 → 距離を、AudioWorklet と同じ 128 サンプルずつ回す。 */
function play(synth: SirenSynth, distance: DistanceProcessor, sec: number): [Float32Array, Float32Array] {
  const l = new Float32Array(Math.floor((SR * sec) / 128) * 128);
  const r = new Float32Array(l.length);
  for (let i = 0; i < l.length; i += 128) {
    synth.render(l.subarray(i, i + 128), r.subarray(i, i + 128));
    distance.process(l.subarray(i, i + 128), r.subarray(i, i + 128));
  }
  return [l, r];
}

/** 左右の広がりと近くの反響を切ったもの。既定値は聴いて決めた量が入っている（0036）。 */
const PLAIN: DistanceParams = { ...DEFAULT_DISTANCE, spread: 0, echoWidth: 0, nearEcho: 0, townEcho: 0 };
const params = (p: Partial<DistanceParams>): DistanceParams => ({ ...PLAIN, wind: 0, ...p });

describe('左右の広がり', () => {
  it('全部が中央で近くの反響が 0 なら、左右とも 1 チャンネルの音とサンプル単位で同じ', () => {
    const mono = new Float32Array(SR);
    const m = synthWith([5, 7]);
    const d = new DistanceProcessor(SR, PLAIN);
    for (let i = 0; i + 128 <= SR; i += 128) {
      m.render(mono.subarray(i, i + 128));
      d.process(mono.subarray(i, i + 128));
    }
    const [l, r] = play(synthWith([5, 7], IGA.map(() => 0)), new DistanceProcessor(SR, PLAIN), 1);
    // 配列どうしの toEqual は、違ったときの差分の表示に時間がかかるので、違うサンプルを数える
    expect(l.filter((v, n) => v !== mono[n])).toHaveLength(0);
    expect(r.filter((v, n) => v !== mono[n])).toHaveLength(0);
  });

  it('左のサイレンは左が、右のサイレンは右が大きく、左右を足すと元の音に戻る', () => {
    const pans = [-0.5, 0, 0, 0, 0, 0, 0, 0.5];
    // 歪み（tanh）を避けて小さい音で比べる
    const at = (index: number) => {
      const l = new Float32Array(SR);
      const r = new Float32Array(SR);
      const mono = new Float32Array(SR);
      synthWith([index], pans, 0.001).render(l, r);
      synthWith([index], undefined, 0.001).render(mono);
      const err = Float32Array.from(mono, (v, n) => (l[n]! + r[n]!) / 2 - v);
      expect(rms(err)).toBeLessThan(rms(mono) * 1e-3);
      return 20 * Math.log10(rms(l) / rms(r));
    };
    expect(at(0)).toBeGreaterThan(6);
    expect(at(7)).toBeLessThan(-6);
  });

  it('位置は正接則で決まり、遠いほど中央に集まり、スピーカーの外には出ない', () => {
    const edge = REFERENCE_DISTANCE_M * Math.tan(Math.PI / 6);
    expect(sourcePan(edge, { distanceM: REFERENCE_DISTANCE_M, spread: 1 })).toBeCloseTo(1, 12);
    expect(sourcePan(-edge, { distanceM: REFERENCE_DISTANCE_M * 2, spread: 1 })).toBeCloseTo(-0.5, 12);
    expect(sourcePan(edge, { distanceM: 5, spread: 0 })).toBe(0);
    expect(sourcePan(100, { distanceM: 5, spread: 1 })).toBe(1);
    // 伊賀機の端の台は、5 m・広がり 1 で片側の半分ほど
    const xs = layoutMachine(buildMachine(PRESETS[0]!)).sirens.map((s) => sourcePan(s.x / 1000, { distanceM: 5, spread: 1 }));
    expect(Math.max(...xs)).toBeGreaterThan(0.4);
    expect(Math.max(...xs)).toBeLessThan(0.75);
  });

  it('鳴らしながら動かしても、段差が出ない', () => {
    const s = synthWith([7]);
    const d = new DistanceProcessor(SR, params({}));
    play(s, d, 1);
    const before = play(s, d, 0.5);
    s.setPans(IGA.map(() => 0.6));
    d.setParams(params({ nearEcho: 0.5, echoWidth: 1 }));
    const after = play(s, d, 0.5);
    for (const x of after) expect(maxStep(x)).toBeLessThan(maxStep(before[0]) * 2.2); // 右は 1.6 倍、反響が最大で半分ほど足される
  });
});

describe('近くの反響', () => {
  const noise = (sec: number): Float32Array => {
    let seed = 7;
    return Float32Array.from({ length: Math.floor((SR * sec) / 128) * 128 }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed / 0x100000000 - 0.5) * 0.2;
    });
  };
  const run = (p: Partial<DistanceParams>, input: Float32Array): [Float32Array, Float32Array] => {
    const d = new DistanceProcessor(SR, params(p));
    const l = Float32Array.from(input);
    const r = Float32Array.from(input);
    for (let i = 0; i < l.length; i += 128) d.process(l.subarray(i, i + 128), r.subarray(i, i + 128));
    return [l, r];
  };
  const minus = (a: Float32Array, b: Float32Array): Float32Array => Float32Array.from(a, (v, n) => v - b[n]!);

  it('近い距離でも量のとおりに足され、残る時間にほぼよらない', () => {
    const input = noise(4);
    const [dry] = run({ echo: 0 }, input);
    for (const nearEchoSec of [0.5, 2]) {
      const [l] = run({ echo: 0, nearEcho: 0.5, nearEchoSec }, input);
      const ratio = rms(minus(l, dry).subarray(SR * 3)) / rms(dry.subarray(SR * 3));
      expect(ratio, `${nearEchoSec}`).toBeGreaterThan(0.15);
      expect(ratio, `${nearEchoSec}`).toBeLessThan(0.6);
    }
  });

  it('広がりを上げると左右の反響が別々になり、大きさは変わらず、左右を足しても消えない', () => {
    const input = noise(4);
    const [dry] = run({ echo: 0 }, input);
    const wet = (echoWidth: number) =>
      run({ echo: 0, nearEcho: 0.5, echoWidth }, input).map((x) => minus(x, dry).subarray(SR * 3)) as [Float32Array, Float32Array];
    const [l0, r0] = wet(0);
    const [l1, r1] = wet(1);
    expect(correlation(l0, r0)).toBeCloseTo(1, 6);
    expect(Math.abs(correlation(l1, r1))).toBeLessThan(0.2);
    for (const x of [l1, r1]) expect(Math.abs(20 * Math.log10(rms(x) / rms(l0)))).toBeLessThan(1.5);
    const sum = Float32Array.from(l1, (v, n) => (v + r1[n]!) / 2);
    expect(20 * Math.log10(rms(sum) / rms(l0))).toBeGreaterThan(-4);
  });

  it('鳴り終わると、残る時間でおよそ 60 dB 減る', () => {
    const input = noise(3);
    input.fill(0, SR / 2);
    const [l] = run({ echo: 0, nearEcho: 0.8, nearEchoSec: 1 }, input);
    const drop = 20 * Math.log10(rms(l.subarray(SR * 1.6, SR * 1.7)) / rms(l.subarray(SR * 0.6, SR * 0.7)));
    expect(drop).toBeLessThan(-50);
    expect(drop).toBeGreaterThan(-90);
  });

  it('全部を最大にしても ±1 を超えない', () => {
    const s = synthWith([0, 1, 5, 7], IGA.map((_, i) => (i < 4 ? 1 : -1)), 0.4);
    const out = play(s, new DistanceProcessor(SR, params({ nearEcho: 1.5, nearEchoSec: 4, echo: 1.5, echoWidth: 1 })), 3);
    for (const x of out) expect(x.every((v) => v >= -1 && v <= 1)).toBe(true);
  });
});

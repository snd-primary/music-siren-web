import { describe, expect, it } from 'vitest';
import { DEFAULT_DISTANCE, DistanceProcessor, REFERENCE_DISTANCE_M, TOWN_REFLECTIONS, townEchoLevel, type DistanceParams } from './distance';

const SR = 48000;
/** 街のこだまだけを見るための設定（約 1 km 先、減りと吸収と他の反響を切る）。 */
const ONLY: DistanceParams = { ...DEFAULT_DISTANCE, distanceM: 1000, spreading: 0, echo: 0, nearEcho: 0, wind: 0, echoWidth: 1, townEcho: 1, townEchoDelaySec: 0.7, townEchoRepeat: 0 };

const energy = (x: Float32Array, fromSec: number, toSec: number): number =>
  Math.sqrt(x.subarray(Math.round(fromSec * SR), Math.round(toSec * SR)).reduce((a, v) => a + v * v, 0) / ((toSec - fromSec) * SR));
const maxStep = (x: Float32Array): number => x.reduce((m, v, n) => (n ? Math.max(m, Math.abs(v - x[n - 1]!)) : 0), 0);
const db = (r: number): number => 20 * Math.log10(r);

/** 0.15 秒の短い音（480 Hz、端はなめらか）を、最初に 1 回だけ鳴らす。 */
function burst(sec: number): Float32Array {
  const n = 0.15 * SR;
  return Float32Array.from({ length: Math.floor((SR * sec) / 128) * 128 }, (_, i) => (i < n ? 0.4 * Math.sin((2 * Math.PI * 480 * i) / SR) * Math.sin((Math.PI * i) / n) ** 2 : 0));
}

function run(p: DistanceProcessor, input: Float32Array): [Float32Array, Float32Array] {
  const l = Float32Array.from(input);
  const r = Float32Array.from(input);
  for (let i = 0; i < l.length; i += 128) p.process(l.subarray(i, i + 128), r.subarray(i, i + 128));
  return [l, r];
}

describe('街のこだま', () => {
  it('近くでは返らず、遠いほど大きくなる', () => {
    expect(townEchoLevel({ distanceM: REFERENCE_DISTANCE_M, townEcho: 1 })).toBe(0);
    expect(townEchoLevel({ distanceM: REFERENCE_DISTANCE_M + 200, townEcho: 1 })).toBeCloseTo(0.5, 12);
  });

  it('間を空けて 1 つずつ返り、あとのものほど小さく、間は静か', () => {
    const [l, r] = run(new DistanceProcessor(SR, ONLY), burst(5));
    const both = Float32Array.from(l, (v, n) => (v + r[n]!) / 2);
    const levels = TOWN_REFLECTIONS.map(({ at }) => energy(both, 0.7 * at, 0.7 * at + 0.2));
    for (let i = 1; i < levels.length; i += 1) expect(levels[i]!).toBeLessThan(levels[i - 1]!);
    expect(db(levels[0]! / energy(both, 0, 0.2))).toBeGreaterThan(-8);
    // こだまとこだまの間
    expect(db(energy(both, 0.3, 0.65) / levels[0]!)).toBeLessThan(-60);
    expect(db(energy(both, 0.95, 1.1) / levels[0]!)).toBeLessThan(-60);
  });

  it('1 つめは左、2 つめは右から返り、広がり 0 なら中央', () => {
    const [l, r] = run(new DistanceProcessor(SR, ONLY), burst(2));
    expect(db(energy(l, 0.7, 0.9) / energy(r, 0.7, 0.9))).toBeGreaterThan(6);
    expect(db(energy(l, 1.13, 1.33) / energy(r, 1.13, 1.33))).toBeLessThan(-6);
    const [cl, cr] = run(new DistanceProcessor(SR, { ...ONLY, echoWidth: 0 }), burst(2));
    expect(cl).toEqual(cr);
  });

  it('繰り返しを最大にしても、だんだん消える', () => {
    const [l] = run(new DistanceProcessor(SR, { ...ONLY, townEcho: 2, townEchoRepeat: 0.8, townEchoDelaySec: 0.2 }), burst(12));
    expect(energy(l, 2, 4)).toBeGreaterThan(0);
    expect(db(energy(l, 9, 11) / energy(l, 1, 3))).toBeLessThan(-20);
    expect(l.every((v) => v >= -1 && v <= 1)).toBe(true);
  });

  it('鳴らしながら量や時間を変えても、段差が出ない', () => {
    const p = new DistanceProcessor(SR, ONLY);
    const tone = Float32Array.from({ length: 128 * 1125 }, (_, i) => 0.05 * Math.sin((2 * Math.PI * 480 * i) / SR) * Math.min(1, i / 4800));
    run(p, tone);
    p.setParams({ ...ONLY, townEcho: 0.5, townEchoDelaySec: 1.1 });
    // 位相をつなげて続きを鳴らす（128 × 1125 = 3 秒ちょうどなので、480 Hz は切れ目なく続く）
    const next = Float32Array.from({ length: 128 * 375 }, (_, i) => 0.05 * Math.sin((2 * Math.PI * 480 * i) / SR));
    const [l, r] = run(p, next);
    // 480 Hz・振幅 0.05 の段差は最大 0.0031。直接音と 5 つのこだまが全部重なっても 5 倍ほど
    for (const x of [l, r]) expect(maxStep(x)).toBeLessThan(0.0031 * 6);
  });
});

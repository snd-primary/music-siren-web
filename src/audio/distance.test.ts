import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DISTANCE,
  DistanceProcessor,
  FIR_TAPS,
  REFERENCE_DISTANCE_M,
  absorptionFir,
  airAbsorptionDbPerM,
  echoLevel,
  spreadingGain,
  windDepthDb,
  type DistanceParams,
} from './distance';

const SR = 48000;
const LATENCY = (FIR_TAPS - 1) / 2;
/** 吸収だけを見るための設定（広がり・反響・近くの反響・風を切る）。 */
const DRY: DistanceParams = { ...DEFAULT_DISTANCE, spreading: 0, echo: 0, nearEcho: 0, townEcho: 0, wind: 0 };

const sine = (hz: number, samples: number, amp = 0.5): Float32Array =>
  Float32Array.from({ length: samples }, (_, n) => amp * Math.sin((2 * Math.PI * hz * n) / SR));

const rms = (x: Float32Array, from = 0, to = x.length): number => {
  let s = 0;
  for (let n = from; n < to; n += 1) s += (x[n] ?? 0) ** 2;
  return Math.sqrt(s / (to - from));
};

const db = (ratio: number): number => 20 * Math.log10(ratio);

function run(params: DistanceParams, input: Float32Array): Float32Array {
  const p = new DistanceProcessor(SR, params);
  const out = Float32Array.from(input);
  // AudioWorklet と同じ 128 サンプルずつ
  for (let i = 0; i < out.length; i += 128) p.process(out.subarray(i, Math.min(out.length, i + 128)));
  return out;
}

describe('空気の吸収（ISO 9613-1）', () => {
  it('20℃・湿度 70% の表の値（dB/km）に合う', () => {
    // ISO 9613-2 の表 2：125 Hz 0.3、250 Hz 1.1、500 Hz 2.8、1 kHz 5.0、2 kHz 9.0、4 kHz 22.9、8 kHz 76.6
    const table: [number, number][] = [
      [125, 0.3],
      [250, 1.1],
      [500, 2.8],
      [1000, 5.0],
      [2000, 9.0],
      [4000, 22.9],
      [8000, 76.6],
    ];
    for (const [hz, dbPerKm] of table) {
      const got = airAbsorptionDbPerM(hz, 20, 70) * 1000;
      expect(Math.abs(got - dbPerKm), `${hz} Hz: ${got.toFixed(2)}`).toBeLessThan(Math.max(0.06, dbPerKm * 0.03));
    }
  });

  it('10℃・湿度 70% の表の値にも合う（気温で変わる）', () => {
    expect(airAbsorptionDbPerM(1000, 10, 70) * 1000).toBeCloseTo(3.7, 0);
    expect(airAbsorptionDbPerM(4000, 10, 70) * 1000).toBeCloseTo(32.8, 0);
  });

  it('高い音ほど大きい', () => {
    let prev = 0;
    for (const hz of [100, 300, 1000, 3000, 10000]) {
      const a = airAbsorptionDbPerM(hz, 20, 60);
      expect(a).toBeGreaterThan(prev);
      prev = a;
    }
  });
});

describe('吸収の FIR', () => {
  it('道のり 0 なら遅れるだけ', () => {
    const taps = absorptionFir(0, 20, 60, SR);
    expect(taps[LATENCY]).toBe(1);
    expect(taps.reduce((a, b) => a + Math.abs(b), 0)).toBe(1);
  });

  it('直流の利得は 1 で、左右対称（直線位相）', () => {
    const taps = absorptionFir(1000, 20, 60, SR);
    expect(taps.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    for (let n = 0; n < LATENCY; n += 1) expect(taps[n]).toBe(taps[FIR_TAPS - 1 - n]);
  });

  it('1 km 先では、純音が ISO の減衰係数どおりに減る', () => {
    for (const hz of [500, 1000, 2000, 4000]) {
      const out = run({ ...DRY, distanceM: REFERENCE_DISTANCE_M + 1000 }, sine(hz, SR / 2));
      const got = db(rms(out, SR / 4) / rms(sine(hz, SR / 2), SR / 4));
      const want = -airAbsorptionDbPerM(hz, DRY.temperatureC, DRY.humidityPct) * 1000;
      expect(Math.abs(got - want), `${hz} Hz: ${got.toFixed(1)} / ${want.toFixed(1)} dB`).toBeLessThan(1.5);
    }
  });
});

describe('DistanceProcessor', () => {
  it('基準の距離で近くの反響が 0 なら、入力がそのまま（FIR の遅れだけずれて）出る', () => {
    const input = sine(480, 4800);
    const out = run({ ...DEFAULT_DISTANCE, distanceM: REFERENCE_DISTANCE_M, nearEcho: 0, townEcho: 0 }, input);
    for (let n = 0; n < LATENCY; n += 1) expect(out[n]).toBe(0);
    for (let n = LATENCY; n < out.length; n += 1) expect(out[n]).toBe(input[n - LATENCY]);
  });

  it('音量は (基準 / 距離)^spreading', () => {
    expect(spreadingGain({ distanceM: REFERENCE_DISTANCE_M, spreading: 1 })).toBe(1);
    expect(spreadingGain({ distanceM: REFERENCE_DISTANCE_M * 10, spreading: 1 })).toBeCloseTo(0.1, 12);
    expect(spreadingGain({ distanceM: REFERENCE_DISTANCE_M * 100, spreading: 0.5 })).toBeCloseTo(0.1, 12);
    expect(spreadingGain({ distanceM: 1, spreading: 1 })).toBe(1); // 基準より近くにはしない
    // 低い音は吸収がほとんど無いので、広がりの分だけ減る
    const input = sine(100, SR / 2);
    const out = run({ ...DRY, spreading: 1, distanceM: REFERENCE_DISTANCE_M * 10 }, input);
    expect(db(rms(out, SR / 4) / rms(input, SR / 4))).toBeCloseTo(-20, 0);
  });

  it('反響は基準の距離で 0、遠いほど増えて echo に近づく', () => {
    expect(echoLevel({ distanceM: REFERENCE_DISTANCE_M, echo: 0.5 })).toBe(0);
    expect(echoLevel({ distanceM: REFERENCE_DISTANCE_M + 200, echo: 0.5 })).toBeCloseTo(0.25, 12);
    expect(echoLevel({ distanceM: 1e6, echo: 0.5 })).toBeCloseTo(0.5, 3);
  });

  it('反響：音が止まったあとも残り、echoSec でおよそ 60 dB 減る', () => {
    const params: DistanceParams = { ...DRY, echo: 0.8, echoSec: 2, distanceM: 2000 };
    // 0.5 秒の雑音のあと無音
    let seed = 1;
    const input = new Float32Array(SR * 4);
    for (let n = 0; n < SR / 2; n += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      input[n] = (seed / 0x100000000 - 0.5) * 0.4;
    }
    const out = run(params, input);
    const early = rms(out, SR * 0.6, SR * 0.9);
    const late = rms(out, SR * 2.6, SR * 2.9); // 2 秒あと
    expect(early).toBeGreaterThan(0);
    const drop = db(late / early);
    // 高域は 1 周ごとのローパスでもっと速く減るので、60 dB より大きめに落ちる
    expect(drop).toBeLessThan(-50);
    expect(drop).toBeGreaterThan(-90);
    // 反響を切ると、止まったあとは何も残らない
    const dry = run({ ...params, echo: 0 }, input);
    expect(rms(dry, SR * 0.6, SR * 0.9)).toBe(0);
  });

  it('反響：定常な雑音での大きさは、直接音に対しておよそ echoLevel（echoSec によらない）', () => {
    let seed = 7;
    const input = new Float32Array(SR * 6);
    for (let n = 0; n < input.length; n += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      input[n] = (seed / 0x100000000 - 0.5) * 0.2;
    }
    // 吸収を外して比べるため、気温・湿度はそのままで広がりだけ切り、直接音は echo 0 の出力から取る
    for (const echoSec of [1, 4]) {
      const params: DistanceParams = { ...DRY, echo: 0.6, echoSec, distanceM: REFERENCE_DISTANCE_M + 200 };
      const direct = run({ ...params, echo: 0 }, input);
      const both = run(params, input);
      const wetOnly = Float32Array.from(both, (v, n) => v - (direct[n] ?? 0));
      const ratio = rms(wetOnly, SR * 5) / rms(direct, SR * 5);
      // ループのローパスで高域が減る分だけ小さくなる
      expect(ratio, `echoSec ${echoSec}`).toBeGreaterThan(echoLevel(params) * 0.4);
      expect(ratio, `echoSec ${echoSec}`).toBeLessThan(echoLevel(params) * 1.3);
    }
  });

  it('風：0 なら揺れず、入れると音量がゆっくり揺れる（高い音のほうが大きく揺れる）', () => {
    expect(windDepthDb({ distanceM: REFERENCE_DISTANCE_M, wind: 1 })).toBe(0);
    expect(windDepthDb({ distanceM: REFERENCE_DISTANCE_M + 1000, wind: 1 })).toBeCloseTo(3, 12);
    const spread = (hz: number, wind: number): number => {
      // 吸収の影響を除くため、気温・湿度は同じにして、0.1 秒ごとの音量の最大と最小の差を見る
      const out = run({ ...DRY, wind, distanceM: REFERENCE_DISTANCE_M + 1000 }, sine(hz, SR * 20));
      let lo = Infinity;
      let hi = 0;
      for (let t = SR; t + SR / 10 <= out.length; t += SR / 10) {
        const r = rms(out, t, t + SR / 10);
        lo = Math.min(lo, r);
        hi = Math.max(hi, r);
      }
      return db(hi / lo);
    };
    expect(spread(200, 0)).toBeLessThan(0.01);
    const low = spread(200, 1);
    const high = spread(2000, 1);
    expect(low).toBeGreaterThan(3);
    expect(low).toBeLessThan(25);
    expect(high).toBeGreaterThan(low * 1.3);
  });

  it('鳴らしながら距離を変えても、飛ばずに移る', () => {
    const p = new DistanceProcessor(SR, { ...DRY, spreading: 1 });
    const buf = sine(480, SR);
    p.process(buf.subarray(0, SR / 2));
    p.setParams({ ...DRY, spreading: 1, distanceM: 300 });
    let maxStep = 0;
    for (let i = SR / 2; i < SR; i += 128) {
      p.process(buf.subarray(i, i + 128));
    }
    for (let n = SR / 2; n < SR; n += 1) maxStep = Math.max(maxStep, Math.abs((buf[n] ?? 0) - (buf[n - 1] ?? 0)));
    // 480 Hz・振幅 0.5 の隣り合うサンプルの差は最大 0.0314
    expect(maxStep).toBeLessThan(0.035);
    // 落ち着いたあとは 1/100
    expect(rms(buf, SR - 4800)).toBeCloseTo((0.5 / Math.SQRT2) * 0.01, 3);
  });

  it('出力は ±1 を超えない', () => {
    const out = run({ ...DEFAULT_DISTANCE, distanceM: 500, spreading: 0, echo: 2, wind: 1 }, sine(480, SR * 2, 1));
    expect(out.every((v) => v >= -1 && v <= 1)).toBe(true);
  });
});

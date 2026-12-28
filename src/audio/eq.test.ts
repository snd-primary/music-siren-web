import { describe, expect, it } from 'vitest';
import { bypassEq, eqCoefficients, eqGainDb, FLAT_EQ, type EqBand } from './eq';
import { DEFAULT_SYNTH, SirenSynth } from './synth';

const SR = 48000;
const band = (type: EqBand['type'], hz: number, gainDb: number, q = 0.7): EqBand => ({ type, hz, gainDb, q });

describe('イコライザー', () => {
  it('初期状態と、効きを切った状態は、何も変えない', () => {
    const used = FLAT_EQ.map((b) => ({ ...b, gainDb: 6, hz: Math.min(b.hz, 5000) }));
    for (const hz of [50, 500, 5000, 15000]) {
      expect(eqGainDb(FLAT_EQ, hz, SR)).toBe(0);
      expect(eqGainDb(bypassEq(used), hz, SR)).toBe(0);
    }
    expect(bypassEq(used)).toHaveLength(used.length);
  });

  it('山は中心で利得どおり、離れると 0 dB', () => {
    const b = [band('peak', 3000, -9, 2)];
    expect(eqGainDb(b, 3000, SR)).toBeCloseTo(-9, 6);
    expect(Math.abs(eqGainDb(b, 200, SR))).toBeLessThan(0.1);
  });

  it('棚形は片側だけを利得どおりに動かし、境目で半分になる', () => {
    const lo = [band('lowshelf', 1000, 8)];
    const hi = [band('highshelf', 1000, -8)];
    expect(eqGainDb(lo, 20, SR)).toBeCloseTo(8, 1);
    expect(eqGainDb(lo, 1000, SR)).toBeCloseTo(4, 6);
    expect(eqGainDb(lo, 20000, SR)).toBeCloseTo(0, 1);
    expect(eqGainDb(hi, 20, SR)).toBeCloseTo(0, 1);
    expect(eqGainDb(hi, 1000, SR)).toBeCloseTo(-4, 6);
    expect(eqGainDb(hi, 20000, SR)).toBeCloseTo(-8, 1);
  });

  it('ハイカットは、上だけを 1 オクターブ約 12 dB で落とす', () => {
    const b = [band('lowpass', 2000, 0, Math.SQRT1_2)];
    expect(eqGainDb(b, 200, SR)).toBeCloseTo(0, 1);
    expect(eqGainDb(b, 2000, SR)).toBeCloseTo(-3, 1);
    expect(eqGainDb(b, 8000, SR)).toBeLessThan(-22);
  });

  it('どの設定でも安定（極が単位円の中）', () => {
    for (const type of ['lowshelf', 'peak', 'highshelf', 'lowpass'] as const)
      for (const hz of [30, 1000, 19000])
        for (const g of [-24, 12])
          for (const q of [0.3, 10])
            for (const sr of [44100, 48000]) {
              const [, , , a1, a2] = eqCoefficients(band(type, hz, g, q), sr);
              expect(Math.abs(a2)).toBeLessThan(1);
              expect(Math.abs(a1)).toBeLessThan(1 + a2);
            }
  });

  it('合成に掛かる：平らなら出力は同じで、高域を下げると高次の倍音だけが減る', () => {
    const run = (eq: readonly EqBand[]): Float32Array => {
      const synth = new SirenSynth({ ...DEFAULT_SYNTH, jet: 0, irregularity: 0, gain: 0.02, eq, sampleRate: SR, nominalRps: 60, sirens: [{ ports: 8, ratio: 1 }] });
      synth.setTarget({ motorRps: 60, covers: [0.9] });
      synth.render(new Float32Array(SR / 2));
      const out = new Float32Array(SR / 2);
      synth.render(out);
      return out;
    };
    const mag = (x: Float32Array, hz: number): number => {
      let c = 0;
      let s = 0;
      x.forEach((v, n) => {
        c += v * Math.cos((2 * Math.PI * hz * n) / SR);
        s += v * Math.sin((2 * Math.PI * hz * n) / SR);
      });
      return Math.hypot(c, s);
    };
    const flat = run(FLAT_EQ);
    expect(run([])).toEqual(flat);
    const eq = [band('highshelf', 3000, -12)];
    const cut = run(eq);
    for (const hz of [480, 3840, 7200]) expect(20 * Math.log10(mag(cut, hz) / mag(flat, hz))).toBeCloseTo(eqGainDb(eq, hz, SR), 1);
  });
});

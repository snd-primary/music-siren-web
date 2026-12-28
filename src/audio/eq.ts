// 仕上げのパラメトリックイコライザー。Web Audio に依存しない純粋な DSP。
// 合成（audio/synth.ts）の最後、音とノイズの和に、RBJ の 2 次フィルタを直列に掛ける。音程によらない、全体の色付け。
// 測定に当てはめるフォルマントとは別に、聴きながら動かすためのもの（docs/adr/0032-parametric-eq.md）。

export type EqBandType = 'lowshelf' | 'peak' | 'highshelf' | 'lowpass';

export interface EqBand {
  readonly type: EqBandType;
  readonly hz: number;
  /** 利得 [dB]。lowpass では使わない。 */
  readonly gainDb: number;
  readonly q: number;
}

/** lowpass はこの周波数以上なら掛けない。 */
export const EQ_LOWPASS_OFF_HZ = 20000;

/** 何も変えない初期状態。 */
export const FLAT_EQ: readonly EqBand[] = [
  { type: 'lowshelf', hz: 250, gainDb: 0, q: 0.7 },
  { type: 'peak', hz: 800, gainDb: 0, q: 1.5 },
  { type: 'peak', hz: 2000, gainDb: 0, q: 1 },
  { type: 'peak', hz: 4000, gainDb: 0, q: 1 },
  { type: 'highshelf', hz: 6000, gainDb: 0, q: 0.7 },
  { type: 'lowpass', hz: EQ_LOWPASS_OFF_HZ, gainDb: 0, q: 0.7 },
];

/** 効きだけを切ったもの。帯域の数を保つので、鳴らしながら切り替えてもフィルタの状態が途切れない。 */
export function bypassEq(bands: readonly EqBand[]): EqBand[] {
  return bands.map((b) => (b.type === 'lowpass' ? { ...b, hz: EQ_LOWPASS_OFF_HZ } : { ...b, gainDb: 0 }));
}

export type Biquad = [b0: number, b1: number, b2: number, a1: number, a2: number];

/** RBJ の係数（a0 で正規化）。 */
export function eqCoefficients(band: EqBand, sampleRate: number): Biquad {
  if (band.type === 'lowpass' ? band.hz >= EQ_LOWPASS_OFF_HZ : band.gainDb === 0) return [1, 0, 0, 0, 0];
  const w0 = (2 * Math.PI * Math.min(band.hz, sampleRate * 0.49)) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * band.q);
  const A = 10 ** (band.gainDb / 40);
  const norm = (b0: number, b1: number, b2: number, a0: number, a1: number, a2: number): Biquad => [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
  if (band.type === 'lowpass') return norm((1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha);
  if (band.type === 'peak') return norm(1 + alpha * A, -2 * cos, 1 - alpha * A, 1 + alpha / A, -2 * cos, 1 - alpha / A);
  // 棚形。high は low の cos の符号を反転した形。
  const s = band.type === 'lowshelf' ? 1 : -1;
  const k = 2 * Math.sqrt(A) * alpha;
  return norm(
    A * (A + 1 - s * (A - 1) * cos + k),
    s * 2 * A * (A - 1 - s * (A + 1) * cos),
    A * (A + 1 - s * (A - 1) * cos - k),
    A + 1 + s * (A - 1) * cos + k,
    -s * 2 * (A - 1 + s * (A + 1) * cos),
    A + 1 + s * (A - 1) * cos - k,
  );
}

/** 周波数 hz での、全帯域を合わせた利得 [dB]。 */
export function eqGainDb(bands: readonly EqBand[], hz: number, sampleRate: number): number {
  const w = (2 * Math.PI * hz) / sampleRate;
  let db = 0;
  for (const band of bands) {
    const [b0, b1, b2, a1, a2] = eqCoefficients(band, sampleRate);
    const power = (c0: number, c1: number, c2: number): number =>
      (c0 + c1 * Math.cos(w) + c2 * Math.cos(2 * w)) ** 2 + (c1 * Math.sin(w) + c2 * Math.sin(2 * w)) ** 2;
    db += 10 * Math.log10(Math.max(1e-12, power(b0, b1, b2)) / power(1, a1, a2));
  }
  return db;
}

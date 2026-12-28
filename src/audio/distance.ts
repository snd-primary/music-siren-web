// 聴く位置までの距離の表現。Web Audio に依存しない純粋な DSP（テストは distance.test.ts）。
// 合成（synth.ts）の出力は「機械のすぐ近く」の音で、その後段に掛ける（docs/adr/0019-listening-distance.md）。
//
//   空気の吸収  高い音ほど、遠いほど減る。ISO 9613-1 の純音の減衰係数 α(f) [dB/m] を、基準の距離から先の
//               道のりに掛けた周波数特性を、直線位相の FIR で作る。
//   広がり      音量は (基準の距離 / 距離)^spreading。1 が点音源の 1/r。
//   反響        まわりの建物や地形からの反射。遅延の長い 4 本の遅延線を回す（FDN）。直接音は距離で減るが
//               反射は減りにくいので、遠いほど直接音に対する割合が増える。
//   風          遠くで聞くと、音量がゆっくり揺れ、高い音ほど大きく揺れる。
//
// 基準の距離（REFERENCE_DISTANCE_M）では、吸収・反響・風のどれも掛からず、入力がそのまま（FIR の遅れだけ
// ずれて）出る。機構には関わらない、聴く側だけの処理。

/** 合成の既定値を当てはめた録音の距離（伊賀の映像は機械のすぐ近くで撮っている）。ここを基準にする。 */
export const REFERENCE_DISTANCE_M = 3;

export interface DistanceParams {
  /** 聴く位置までの距離 [m]。REFERENCE_DISTANCE_M 以上。 */
  readonly distanceM: number;
  /** 距離による音量の減り方。音量 = (基準 / 距離)^spreading。0 で変えない、1 で点音源の 1/r。 */
  readonly spreading: number;
  /** 気温 [℃]。空気の吸収に効く。 */
  readonly temperatureC: number;
  /** 相対湿度 [%]。空気の吸収に効く。 */
  readonly humidityPct: number;
  /** 反響の量。十分遠いときの、直接音に対する反響の大きさ（定常な音での比）。 */
  readonly echo: number;
  /** 反響が 60 dB 減るまでの時間 [s]。 */
  readonly echoSec: number;
  /** 風による揺れの量。1 で、1 km 先の音量の揺れが標準偏差 約 3 dB（高い音はその 2 倍）。 */
  readonly wind: number;
}

/** 既定の距離は聴いて決めた値（docs/adr/0034-formants-by-ear.md）。反響と風の量は測定が無く、聴いて決める仮の値。 */
export const DEFAULT_DISTANCE: DistanceParams = {
  distanceM: 5,
  spreading: 0.5,
  temperatureC: 20,
  humidityPct: 60,
  echo: 0.5,
  echoSec: 2.5,
  wind: 0.3,
};

/**
 * 空気の吸収による純音の減衰係数 [dB/m]（ISO 9613-1、1 気圧）。
 * 酸素と窒素の分子の緩和が効くので、気温と湿度で変わる。
 */
export function airAbsorptionDbPerM(hz: number, temperatureC: number, humidityPct: number): number {
  const T = temperatureC + 273.15;
  const T0 = 293.15;
  const T01 = 273.16; // 水の三重点
  const psat = 10 ** (-6.8346 * (T01 / T) ** 1.261 + 4.6151); // 飽和水蒸気圧 / 基準の気圧
  const h = humidityPct * psat; // 水蒸気のモル濃度 [%]
  const frO = 24 + (4.04e4 * h * (0.02 + h)) / (0.391 + h); // 酸素の緩和周波数 [Hz]
  const frN = (T / T0) ** -0.5 * (9 + 280 * h * Math.exp(-4.17 * ((T / T0) ** (-1 / 3) - 1))); // 窒素
  const f2 = hz * hz;
  return (
    8.686 *
    f2 *
    (1.84e-11 * (T / T0) ** 0.5 +
      (T / T0) ** -2.5 * ((0.01275 * Math.exp(-2239.1 / T)) / (frO + f2 / frO) + (0.1068 * Math.exp(-3352 / T)) / (frN + f2 / frN)))
  );
}

/** FIR のタップ数（奇数）。遅れは (FIR_TAPS − 1) / 2 サンプル。 */
export const FIR_TAPS = 129;
const FIR_GRID = 256;

/**
 * 道のり pathM [m] ぶんの空気の吸収を掛ける直線位相の FIR。目標の振幅特性を逆変換して Hann 窓を掛ける。
 * 直流の利得は 1。pathM が 0 なら、中央のタップだけが 1（遅れるだけ）。
 */
export function absorptionFir(pathM: number, temperatureC: number, humidityPct: number, sampleRate: number): Float64Array {
  const taps = new Float64Array(FIR_TAPS);
  const centre = (FIR_TAPS - 1) / 2;
  if (pathM <= 0) {
    taps[centre] = 1;
    return taps;
  }
  const mag = new Float64Array(FIR_GRID);
  for (let k = 0; k < FIR_GRID; k += 1) {
    const hz = ((k + 0.5) / FIR_GRID) * (sampleRate / 2);
    mag[k] = 10 ** ((-airAbsorptionDbPerM(hz, temperatureC, humidityPct) * pathM) / 20);
  }
  let sum = 0;
  for (let n = 0; n <= centre; n += 1) {
    let v = 0;
    for (let k = 0; k < FIR_GRID; k += 1) v += (mag[k] as number) * Math.cos((Math.PI * (k + 0.5) * n) / FIR_GRID);
    v *= 0.5 + 0.5 * Math.cos((Math.PI * n) / (centre + 1)); // Hann 窓（中央が 1）
    taps[centre + n] = v;
    taps[centre - n] = v;
    sum += n === 0 ? v : 2 * v;
  }
  for (let n = 0; n < FIR_TAPS; n += 1) taps[n] = (taps[n] as number) / sum;
  return taps;
}

/** 距離による音量の倍率。 */
export function spreadingGain(p: Pick<DistanceParams, 'distanceM' | 'spreading'>): number {
  return (REFERENCE_DISTANCE_M / Math.max(REFERENCE_DISTANCE_M, p.distanceM)) ** p.spreading;
}

/** 反響の割合が、十分遠いときの半分になる道のり [m]。 */
const ECHO_HALF_PATH_M = 200;

/** 直接音に対する反響の大きさ。基準の距離で 0、遠いほど echo に近づく。 */
export function echoLevel(p: Pick<DistanceParams, 'distanceM' | 'echo'>): number {
  const path = Math.max(0, p.distanceM - REFERENCE_DISTANCE_M);
  return (p.echo * path) / (path + ECHO_HALF_PATH_M);
}

/** 風による音量の揺れの標準偏差 [dB]（低い音）。道のりの平方根で増える。 */
export function windDepthDb(p: Pick<DistanceParams, 'distanceM' | 'wind'>): number {
  const path = Math.max(0, p.distanceM - REFERENCE_DISTANCE_M);
  return Math.min(6, 3 * p.wind * Math.sqrt(path / 1000));
}

/** 反響の遅延線の長さ [s]。互いに割り切れない長さにして、こだまが重ならないようにする。 */
const ECHO_DELAYS_SEC = [0.1531, 0.2113, 0.2687, 0.3491] as const;
/** 反響の高域の減り（遅延線を回るたびに掛かる 1 次ローパス）[Hz]。 */
const ECHO_DAMPING_HZ = 2500;
/** 風の揺れを分ける境目 [Hz]。これより上は 2 倍揺れる。 */
const WIND_SPLIT_HZ = 700;
/** パラメータを変えたときに、利得とタップをならす時定数 [s]。 */
const SMOOTH_SEC = 0.05;

const HISTORY = 256; // FIR_TAPS 以上の 2 のべき

/** ゆっくりした乱数（標準偏差ほぼ 1）。period 秒ごとの乱数の点を、なめらかに補間する。 */
class SlowNoise {
  private a = 0;
  private b = 0;
  private x = 1;
  private readonly step: number;
  constructor(
    periodSec: number,
    sampleRate: number,
    private seed: number,
  ) {
    this.step = 1 / (periodSec * sampleRate);
    this.b = this.gauss();
  }
  private uniform(): number {
    let s = this.seed;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.seed = s >>> 0;
    return (this.seed / 0x100000000) * 2 - 1;
  }
  private gauss(): number {
    // 一様乱数 3 つの和（標準偏差 1）。補間で減る分を 1.27 倍して補う。
    return (this.uniform() + this.uniform() + this.uniform()) * 1.27;
  }
  next(): number {
    this.x += this.step;
    if (this.x >= 1) {
      this.x -= 1;
      this.a = this.b;
      this.b = this.gauss();
    }
    const s = this.x * this.x * (3 - 2 * this.x);
    return this.a + (this.b - this.a) * s;
  }
}

export class DistanceProcessor {
  private params: DistanceParams;
  private readonly history = new Float32Array(HISTORY);
  private pos = 0;
  private taps: Float64Array;
  private tapsTarget: Float64Array;
  private tapsSettled = true;
  private gain: number;
  private gainTarget: number;
  private wet: number;
  private wetTarget: number;
  private depth: number;
  private depthTarget: number;
  private readonly smooth: number;
  // 反響
  private readonly lines: Float32Array[];
  private readonly linePos: number[];
  private readonly lineDamp: number[];
  private lineGain: number[] = [];
  private wetNorm = 0;
  private readonly damping: number;
  // 風
  private readonly windSlow: SlowNoise;
  private readonly windFast: SlowNoise;
  private readonly windHigh: SlowNoise;
  private readonly split: number;
  private splitState = 0;

  constructor(
    private readonly sampleRate: number,
    params: DistanceParams = DEFAULT_DISTANCE,
  ) {
    this.params = params;
    this.smooth = 1 - Math.exp(-1 / (SMOOTH_SEC * sampleRate));
    this.damping = 1 - Math.exp((-2 * Math.PI * ECHO_DAMPING_HZ) / sampleRate);
    this.split = 1 - Math.exp((-2 * Math.PI * WIND_SPLIT_HZ) / sampleRate);
    this.lines = ECHO_DELAYS_SEC.map((sec) => new Float32Array(Math.round(sec * sampleRate)));
    this.linePos = this.lines.map(() => 0);
    this.lineDamp = this.lines.map(() => 0);
    this.windSlow = new SlowNoise(1.9, sampleRate, 0x1234567);
    this.windFast = new SlowNoise(0.43, sampleRate, 0x89abcde);
    this.windHigh = new SlowNoise(0.61, sampleRate, 0x3c6ef37);
    this.tapsTarget = this.designTaps();
    this.taps = Float64Array.from(this.tapsTarget);
    this.gain = this.gainTarget = spreadingGain(params);
    this.wet = this.wetTarget = echoLevel(params);
    this.depth = this.depthTarget = windDepthDb(params);
    this.updateEcho();
  }

  private designTaps(): Float64Array {
    const p = this.params;
    return absorptionFir(Math.max(0, p.distanceM - REFERENCE_DISTANCE_M), p.temperatureC, p.humidityPct, this.sampleRate);
  }

  private updateEcho(): void {
    // 1 周で 10^(−3·遅延/echoSec) 倍。定常な音での反響の大きさが echoSec によらないように、√(1 − g²) で割り戻す。
    const sec = Math.max(0.05, this.params.echoSec);
    this.lineGain = ECHO_DELAYS_SEC.map((d) => 10 ** ((-3 * d) / sec));
    const meanSquare = this.lineGain.reduce((a, g) => a + g * g, 0) / this.lineGain.length;
    this.wetNorm = Math.sqrt(1 - meanSquare);
  }

  /** パラメータを差し替える。利得とタップは少しずつ移るので、鳴らしながら変えられる。 */
  setParams(params: DistanceParams): void {
    const prev = this.params;
    this.params = params;
    if (params.distanceM !== prev.distanceM || params.temperatureC !== prev.temperatureC || params.humidityPct !== prev.humidityPct) {
      this.tapsTarget = this.designTaps();
      this.tapsSettled = false;
    }
    this.gainTarget = spreadingGain(params);
    this.wetTarget = echoLevel(params);
    this.depthTarget = windDepthDb(params);
    this.updateEcho();
  }

  /** buf をその場で書き換える。 */
  process(buf: Float32Array): void {
    if (!this.tapsSettled) {
      // タップはブロックごとに目標へ寄せる。
      const a = 1 - Math.exp(-buf.length / (SMOOTH_SEC * this.sampleRate));
      let far = 0;
      for (let i = 0; i < FIR_TAPS; i += 1) {
        const d = (this.tapsTarget[i] as number) - (this.taps[i] as number);
        this.taps[i] = (this.taps[i] as number) + d * a;
        far = Math.max(far, Math.abs(d));
      }
      if (far < 1e-7) {
        this.taps.set(this.tapsTarget);
        this.tapsSettled = true;
      }
    }
    const { history, taps, lines, linePos, lineDamp, lineGain } = this;
    const mask = HISTORY - 1;
    const dbToLog = Math.LN10 / 20;
    for (let n = 0; n < buf.length; n += 1) {
      this.gain += (this.gainTarget - this.gain) * this.smooth;
      this.wet += (this.wetTarget - this.wet) * this.smooth;
      this.depth += (this.depthTarget - this.depth) * this.smooth;

      // 空気の吸収
      this.pos = (this.pos + 1) & mask;
      history[this.pos] = buf[n] as number;
      let y = 0;
      for (let k = 0; k < FIR_TAPS; k += 1) y += (taps[k] as number) * (history[(this.pos - k) & mask] as number);
      y *= this.gain;

      // 風：低い音と高い音に分けて、別々に揺らす
      if (this.depth > 1e-6) {
        const slow = 0.8 * this.windSlow.next() + 0.6 * this.windFast.next();
        const high = 0.6 * slow + 0.8 * this.windHigh.next();
        this.splitState += (y - this.splitState) * this.split;
        const low = this.splitState;
        y = low * Math.exp(this.depth * slow * dbToLog) + (y - low) * Math.exp(2 * this.depth * high * dbToLog);
      }

      // 反響：4 本の遅延線を、アダマール行列（直交）で混ぜて戻す
      let out = y;
      if (this.wet > 1e-6 || this.echoRinging) {
        let s0 = lines[0]![linePos[0]!] as number;
        let s1 = lines[1]![linePos[1]!] as number;
        let s2 = lines[2]![linePos[2]!] as number;
        let s3 = lines[3]![linePos[3]!] as number;
        out += (s0 + s1 + s2 + s3) * 0.5 * this.wetNorm;
        s0 = lineDamp[0] = lineDamp[0]! + (s0 * lineGain[0]! - lineDamp[0]!) * this.damping;
        s1 = lineDamp[1] = lineDamp[1]! + (s1 * lineGain[1]! - lineDamp[1]!) * this.damping;
        s2 = lineDamp[2] = lineDamp[2]! + (s2 * lineGain[2]! - lineDamp[2]!) * this.damping;
        s3 = lineDamp[3] = lineDamp[3]! + (s3 * lineGain[3]! - lineDamp[3]!) * this.damping;
        const x = y * this.wet;
        lines[0]![linePos[0]!] = x + (s0 + s1 + s2 + s3) * 0.5;
        lines[1]![linePos[1]!] = x + (s0 - s1 + s2 - s3) * 0.5;
        lines[2]![linePos[2]!] = x + (s0 + s1 - s2 - s3) * 0.5;
        lines[3]![linePos[3]!] = x + (s0 - s1 - s2 + s3) * 0.5;
        for (let i = 0; i < 4; i += 1) linePos[i] = linePos[i]! + 1 === lines[i]!.length ? 0 : linePos[i]! + 1;
        this.echoRinging = true;
      }
      buf[n] = out > 1 ? 1 : out < -1 ? -1 : out;
    }
  }

  /** 一度でも反響を回したら、量を 0 に戻しても残りが消えるまで回し続ける。 */
  private echoRinging = false;
}

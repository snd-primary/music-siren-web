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
  /** 8 台の左右の広がり。1 で、この距離から見た実際の位置どおり。0 で全部が中央。 */
  readonly spread: number;
  /** 反響の左右の違い。0 で左右同じ、1 で左右が別々の反響になる。 */
  readonly echoWidth: number;
  /** 近くの反響（まわりの建物や地面の短い反射）の量。直接音に対する大きさで、距離によらない。 */
  readonly nearEcho: number;
  /** 近くの反響が 60 dB 減るまでの時間 [s]。 */
  readonly nearEchoSec: number;
  /** 街のこだま（離れた建物や山からの、間を空けた反射）の量。十分遠いときの、直接音に対する 1 つめのこだまの大きさ。 */
  readonly townEcho: number;
  /** 1 つめのこだまが返るまでの時間 [s]。あとのこだまも同じ割合で遅れる。 */
  readonly townEchoDelaySec: number;
  /** こだまがもう一度こだまする割合（0〜0.8）。 */
  readonly townEchoRepeat: number;
}

/** 距離、左右の広がり、近くの反響は聴いて決めた値（docs/adr/0036-stereo-defaults-by-ear.md）。減り方と反響は、遠くでも聴けるように決めた（0037）。どれも測定は無い。風の量は仮の値。 */
export const DEFAULT_DISTANCE: DistanceParams = {
  distanceM: 3,
  spreading: 0.2,
  temperatureC: 20,
  humidityPct: 60,
  echo: 1.5,
  echoSec: 6,
  wind: 0.3,
  spread: 0.2,
  echoWidth: 0.55,
  nearEcho: 0.4,
  nearEchoSec: 1,
  // 街のこだまは、量を聴いて決めるまで 0（docs/adr/0038-town-echo.md）。
  townEcho: 0,
  townEchoDelaySec: 0.7,
  townEchoRepeat: 0.3,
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

/** 街のこだまの大きさ。基準の距離で 0、遠いほど townEcho に近づく（遠くの反響と同じ増え方）。 */
export function townEchoLevel(p: Pick<DistanceParams, 'distanceM' | 'townEcho'>): number {
  return echoLevel({ distanceM: p.distanceM, echo: p.townEcho });
}

/** 左右のスピーカーを置く角度（正面から片側 30°）の正接。 */
const SPEAKER_TAN = Math.tan(Math.PI / 6);

/**
 * 音源の左右の位置 x [m]（聴く人から見て右が正）を、距離 distanceM から見た −1（左）〜 1（右）の位置にする。
 * 正接則：スピーカーの方向（30°）で ±1。遠いほど中央に集まる。
 */
export function sourcePan(x: number, p: Pick<DistanceParams, 'distanceM' | 'spread'>): number {
  const pan = (p.spread * x) / Math.max(REFERENCE_DISTANCE_M, p.distanceM) / SPEAKER_TAN;
  return pan < -1 ? -1 : pan > 1 ? 1 : pan;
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
/** 近くの反響の遅延線の長さ [s]。8〜28 m の道のりにあたる。数を増やして、鳴り続ける音に癖がつくのを抑える。 */
const NEAR_DELAYS_SEC = [0.0233, 0.0297, 0.0371, 0.0437, 0.0529, 0.0613, 0.0719, 0.0827] as const;
const NEAR_DAMPING_HZ = 5000;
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

/**
 * 反響。長さの違う遅延線（2 のべきの本数）の出力を、アダマール行列（直交）で混ぜて戻す。
 * 1 サンプルごとに step を呼ぶと、mid（左右共通）と side（左右の差）に出力が入る。side は遅延線の符号を互い違いに
 * 足したもので、mid とほぼ無相関になる。
 */
class Echo {
  mid = 0;
  side = 0;
  private readonly lines: Float32Array[];
  private readonly pos: Int32Array;
  private readonly damp: Float64Array;
  private readonly tap: Float64Array;
  private readonly gains: Float64Array;
  private readonly damping: number;
  /** 直交行列と出力の和の正規化（1/√本数）。 */
  private readonly scale: number;
  private norm = 0;
  private ringing = false;

  constructor(
    private readonly delays: readonly number[],
    dampingHz: number,
    sampleRate: number,
  ) {
    this.lines = delays.map((sec) => new Float32Array(Math.round(sec * sampleRate)));
    this.pos = new Int32Array(delays.length);
    this.damp = new Float64Array(delays.length);
    this.tap = new Float64Array(delays.length);
    this.gains = new Float64Array(delays.length);
    this.damping = 1 - Math.exp((-2 * Math.PI * dampingHz) / sampleRate);
    this.scale = 1 / Math.sqrt(delays.length);
  }

  /** 60 dB 減るまでの時間 [s]。1 周で 10^(−3·遅延/sec) 倍。定常な音での大きさが時間によらないように、√(1 − g²) で割り戻す。 */
  setDecay(sec: number): void {
    let meanSquare = 0;
    this.delays.forEach((d, i) => {
      const g = 10 ** ((-3 * d) / Math.max(0.05, sec));
      this.gains[i] = g;
      meanSquare += (g * g) / this.delays.length;
    });
    this.norm = Math.sqrt(1 - meanSquare);
  }

  /** 入力 x を量 wet で入れる。一度でも鳴らしたら、量を 0 に戻しても残りが消えるまで回し続ける。 */
  step(x: number, wet: number): void {
    if (wet <= 1e-6 && !this.ringing) return;
    this.ringing = true;
    const { lines, pos, damp, tap, gains } = this;
    const size = lines.length;
    let mid = 0;
    let side = 0;
    for (let i = 0; i < size; i += 1) {
      const s = lines[i]![pos[i]!] as number;
      mid += s;
      side += i % 2 === 0 ? s : -s;
      tap[i] = damp[i] = damp[i]! + (s * gains[i]! - damp[i]!) * this.damping;
    }
    this.mid = mid * this.scale * this.norm;
    this.side = side * this.scale * this.norm;
    // 高速アダマール変換
    for (let h = 1; h < size; h *= 2) {
      for (let i = 0; i < size; i += h * 2) {
        for (let j = i; j < i + h; j += 1) {
          const a = tap[j]!;
          const b = tap[j + h]!;
          tap[j] = a + b;
          tap[j + h] = a - b;
        }
      }
    }
    const input = x * wet;
    for (let i = 0; i < size; i += 1) {
      const line = lines[i]!;
      line[pos[i]!] = input + tap[i]! * this.scale;
      pos[i] = pos[i]! + 1 === line.length ? 0 : pos[i]! + 1;
    }
  }
}

/** 街のこだま 1 つ。at は 1 つめを 1 とした遅れ、pan は左右（−1 左〜1 右）。あとのものほど弱く、高い音が減る。 */
export const TOWN_REFLECTIONS = [
  { at: 1, gain: 1, pan: -0.8, cutoffHz: 4000 },
  { at: 1.62, gain: 0.75, pan: 0.75, cutoffHz: 3200 },
  { at: 2.35, gain: 0.6, pan: -0.3, cutoffHz: 2600 },
  { at: 3.3, gain: 0.42, pan: 0.95, cutoffHz: 2100 },
  { at: 4.4, gain: 0.3, pan: -0.65, cutoffHz: 1700 },
] as const;
/** 建物の壁はでこぼこなので、1 つのこだまを少しずつずれた 3 つの反射にする [s, 大きさ]。2 乗の和は 1。 */
const FACADE = [
  [0, 0.725],
  [0.017, 0.54],
  [0.041, 0.427],
] as const;
/** もう一度こだまする音を取り出す反射。 */
const REPEAT_FROM = 2;
export const TOWN_MAX_DELAY_SEC = 1.5;
const TOWN_FADE_SEC = 0.08;

/**
 * 街のこだま。反響（Echo）と違って混ぜずに、間を空けた反射を 1 つずつ別の方向から返す。
 * 遅れを変えたときは、前の遅れと新しい遅れの音を重ねて入れ替える（読む位置を滑らせると音程が動くため）。
 */
class TownEcho {
  mid = 0;
  side = 0;
  private readonly line: Float32Array;
  private pos = 0;
  private readonly offsets: Int32Array;
  private readonly damp = new Float64Array(TOWN_REFLECTIONS.length);
  private readonly damping: number[];
  private delay: number;
  private nextDelay: number;
  private pending: number;
  private fade = 1;
  /** 入力が無くなってからの残り。遅延線が空になるまで回す。 */
  private ringing = false;

  constructor(
    private readonly sampleRate: number,
    delaySec: number,
  ) {
    const last = TOWN_REFLECTIONS.at(-1)!.at * TOWN_MAX_DELAY_SEC + FACADE.at(-1)![0];
    this.line = new Float32Array(Math.ceil(last * sampleRate) + 2);
    this.offsets = Int32Array.from(FACADE, ([sec]) => Math.round(sec * sampleRate));
    this.damping = TOWN_REFLECTIONS.map((r) => 1 - Math.exp((-2 * Math.PI * r.cutoffHz) / sampleRate));
    this.delay = this.nextDelay = this.pending = this.clampDelay(delaySec);
  }

  private clampDelay(sec: number): number {
    return Math.min(TOWN_MAX_DELAY_SEC, Math.max(0.05, sec)) * this.sampleRate;
  }

  setDelay(sec: number): void {
    this.pending = this.clampDelay(sec);
  }

  private read(delay: number, at: number): number {
    const { line, offsets } = this;
    const base = Math.round(delay * at);
    let sum = 0;
    for (let k = 0; k < FACADE.length; k += 1) {
      let i = this.pos - base - offsets[k]!;
      if (i < 0) i += line.length;
      sum += line[i]! * FACADE[k]![1];
    }
    return sum;
  }

  /** 入力 x を量 wet で入れて 1 サンプル進める。 */
  step(x: number, wet: number, repeat: number): void {
    if (wet <= 1e-6 && !this.ringing) return;
    this.ringing = true;
    if (this.fade >= 1 && this.pending !== this.nextDelay) {
      this.nextDelay = this.pending;
      this.fade = 0;
    }
    if (this.fade < 1) {
      this.fade = Math.min(1, this.fade + 1 / (TOWN_FADE_SEC * this.sampleRate));
      if (this.fade >= 1) this.delay = this.nextDelay;
    }
    const fading = this.fade < 1;
    let mid = 0;
    let side = 0;
    let again = 0;
    for (let i = 0; i < TOWN_REFLECTIONS.length; i += 1) {
      const r = TOWN_REFLECTIONS[i]!;
      let s = this.read(this.delay, r.at);
      if (fading) s += (this.read(this.nextDelay, r.at) - s) * this.fade;
      s = this.damp[i] = this.damp[i]! + (s - this.damp[i]!) * this.damping[i]!;
      if (i === REPEAT_FROM) again = s;
      mid += s * r.gain;
      side -= s * r.gain * r.pan;
    }
    this.mid = mid;
    this.side = side;
    // 壁の 3 つの反射が重なっても 1 周の利得が 1 を超えないように、和で割る。
    this.line[this.pos] = x * wet + again * Math.min(0.8, repeat) * REPEAT_SCALE;
    this.pos = this.pos + 1 === this.line.length ? 0 : this.pos + 1;
  }
}
const REPEAT_SCALE = 1 / FACADE.reduce((a, [, g]) => a + g, 0);

export class DistanceProcessor {
  private params: DistanceParams;
  private readonly history = new Float32Array(HISTORY);
  private readonly historyRight = new Float32Array(HISTORY);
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
  private readonly far: Echo;
  private readonly near: Echo;
  private nearWet: number;
  private readonly town: TownEcho;
  private townWet: number;
  private townWetTarget: number;
  private nearWetTarget: number;
  private echoWidth: number;
  private echoWidthTarget: number;
  // 風
  private readonly windSlow: SlowNoise;
  private readonly windFast: SlowNoise;
  private readonly windHigh: SlowNoise;
  private readonly split: number;
  private splitState = 0;
  private splitStateRight = 0;

  constructor(
    private readonly sampleRate: number,
    params: DistanceParams = DEFAULT_DISTANCE,
  ) {
    this.params = params;
    this.smooth = 1 - Math.exp(-1 / (SMOOTH_SEC * sampleRate));
    this.split = 1 - Math.exp((-2 * Math.PI * WIND_SPLIT_HZ) / sampleRate);
    this.far = new Echo(ECHO_DELAYS_SEC, ECHO_DAMPING_HZ, sampleRate);
    this.near = new Echo(NEAR_DELAYS_SEC, NEAR_DAMPING_HZ, sampleRate);
    this.town = new TownEcho(sampleRate, params.townEchoDelaySec);
    this.townWet = this.townWetTarget = townEchoLevel(params);
    this.windSlow = new SlowNoise(1.9, sampleRate, 0x1234567);
    this.windFast = new SlowNoise(0.43, sampleRate, 0x89abcde);
    this.windHigh = new SlowNoise(0.61, sampleRate, 0x3c6ef37);
    this.tapsTarget = this.designTaps();
    this.taps = Float64Array.from(this.tapsTarget);
    this.gain = this.gainTarget = spreadingGain(params);
    this.wet = this.wetTarget = echoLevel(params);
    this.nearWet = this.nearWetTarget = params.nearEcho;
    this.echoWidth = this.echoWidthTarget = params.echoWidth;
    this.depth = this.depthTarget = windDepthDb(params);
    this.updateEcho();
  }

  private designTaps(): Float64Array {
    const p = this.params;
    return absorptionFir(Math.max(0, p.distanceM - REFERENCE_DISTANCE_M), p.temperatureC, p.humidityPct, this.sampleRate);
  }

  private updateEcho(): void {
    this.far.setDecay(this.params.echoSec);
    this.near.setDecay(this.params.nearEchoSec);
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
    this.nearWetTarget = params.nearEcho;
    this.townWetTarget = townEchoLevel(params);
    this.town.setDelay(params.townEchoDelaySec);
    this.echoWidthTarget = params.echoWidth;
    this.depthTarget = windDepthDb(params);
    this.updateEcho();
  }

  /** その場で書き換える。right を渡さなければ 1 チャンネル（左右の違いは出ない）。 */
  process(buf: Float32Array, right?: Float32Array): void {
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
    const { history, historyRight, taps, far, near, town } = this;
    const repeat = this.params.townEchoRepeat;
    const mask = HISTORY - 1;
    const dbToLog = Math.LN10 / 20;
    for (let n = 0; n < buf.length; n += 1) {
      this.gain += (this.gainTarget - this.gain) * this.smooth;
      this.wet += (this.wetTarget - this.wet) * this.smooth;
      this.nearWet += (this.nearWetTarget - this.nearWet) * this.smooth;
      this.townWet += (this.townWetTarget - this.townWet) * this.smooth;
      this.echoWidth += (this.echoWidthTarget - this.echoWidth) * this.smooth;
      this.depth += (this.depthTarget - this.depth) * this.smooth;

      // 空気の吸収
      this.pos = (this.pos + 1) & mask;
      history[this.pos] = buf[n] as number;
      let y = 0;
      for (let k = 0; k < FIR_TAPS; k += 1) y += (taps[k] as number) * (history[(this.pos - k) & mask] as number);
      y *= this.gain;
      let z = y;
      if (right) {
        historyRight[this.pos] = right[n] as number;
        z = 0;
        for (let k = 0; k < FIR_TAPS; k += 1) z += (taps[k] as number) * (historyRight[(this.pos - k) & mask] as number);
        z *= this.gain;
      }

      // 風：低い音と高い音に分けて、別々に揺らす（左右は同じ揺れ）
      if (this.depth > 1e-6) {
        const slow = 0.8 * this.windSlow.next() + 0.6 * this.windFast.next();
        const high = 0.6 * slow + 0.8 * this.windHigh.next();
        const lowGain = Math.exp(this.depth * slow * dbToLog);
        const highGain = Math.exp(2 * this.depth * high * dbToLog);
        this.splitState += (y - this.splitState) * this.split;
        y = this.splitState * lowGain + (y - this.splitState) * highGain;
        this.splitStateRight += (z - this.splitStateRight) * this.split;
        z = this.splitStateRight * lowGain + (z - this.splitStateRight) * highGain;
      }

      // 反響：中央の音から作り、左右の違いは反響の側で付ける。広げても左右それぞれの大きさは変えない
      const x = right ? (y + z) * 0.5 : y;
      far.step(x, this.wet);
      near.step(x, this.nearWet);
      town.step(x, this.townWet, repeat);
      const width = right ? this.echoWidth : 0;
      const level = 1 / Math.sqrt(1 + width * width);
      // こだまは方向のある反射なので、反響とは別に、広がりの分だけ左右に振る
      const mid = (far.mid + near.mid) * level + town.mid;
      const side = (far.side + near.side) * level * width + town.side * width;
      const l = y + mid + side;
      buf[n] = l > 1 ? 1 : l < -1 ? -1 : l;
      if (right) {
        const rr = z + mid - side;
        right[n] = rr > 1 ? 1 : rr < -1 ? -1 : rr;
      }
    }
  }
}

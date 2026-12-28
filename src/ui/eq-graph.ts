// イコライザーのグラフ。横が周波数（対数）、縦が利得。後ろに、鳴っている音のスペクトルを薄く描く。
// 値は持たない。動かした結果は actions で呼び出し側（ui/tuning.ts）に渡し、setBands で受け取り直す。
import { eqGainDb, type EqBand } from '../audio/eq';

export interface EqGraphActions {
  set(band: number, key: 'hz' | 'gainDb' | 'q', value: number): void;
  reset(band: number): void;
}

export interface EqGraph {
  readonly canvas: HTMLCanvasElement;
  setBands(bands: readonly EqBand[], bypass: boolean): void;
  setAnalyser(analyser: AnalyserNode): void;
  /** 画面の更新ごとに呼ぶ。見えていないときは何もしない。 */
  draw(): void;
}

const MIN_HZ = 30;
const MAX_HZ = 20000;
const MAX_DB = 15;
const MIN_DB = -27;
/** スペクトルを描く範囲 [dBFS]。 */
const SPECTRUM_TOP = -10;
const SPECTRUM_BOTTOM = -110;
const RADIUS = 11;

const xOf = (hz: number, w: number): number => (Math.log(hz / MIN_HZ) / Math.log(MAX_HZ / MIN_HZ)) * w;
const hzOf = (x: number, w: number): number => MIN_HZ * (MAX_HZ / MIN_HZ) ** (x / w);
const yOf = (db: number, h: number): number => ((MAX_DB - db) / (MAX_DB - MIN_DB)) * h;
const dbOf = (y: number, h: number): number => MAX_DB - (y / h) * (MAX_DB - MIN_DB);

export function createEqGraph(actions: EqGraphActions): EqGraph {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  let bands: readonly EqBand[] = [];
  let bypass = false;
  let analyser: AnalyserNode | null = null;
  let spectrum = new Float32Array(0);
  let active = -1;
  let dragging = false;
  let dirty = true;

  const point = (b: EqBand): [number, number] => [
    Math.min(canvas.clientWidth - RADIUS, Math.max(RADIUS, xOf(b.hz, canvas.clientWidth))),
    yOf(b.type === 'lowpass' ? 0 : b.gainDb, canvas.clientHeight),
  ];
  const nearest = (e: MouseEvent): number => {
    let best = -1;
    let bestDist = 28;
    bands.forEach((b, i) => {
      const [x, y] = point(b);
      const d = Math.hypot(x - e.offsetX, y - e.offsetY);
      if (d < bestDist) [best, bestDist] = [i, d];
    });
    return best;
  };

  canvas.addEventListener('pointerdown', (e) => {
    active = nearest(e);
    dirty = true;
    if (active < 0) return;
    dragging = true;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) {
      const i = nearest(e);
      if (i !== active) [active, dirty] = [i, true];
      return;
    }
    const { clientWidth: w, clientHeight: h } = canvas;
    const x = Math.min(w, Math.max(0, e.offsetX));
    // 右端の点は少し内側に描くので、端まで寄せたら最大の周波数にする。
    actions.set(active, 'hz', x >= w - RADIUS ? MAX_HZ : hzOf(x, w));
    if (bands[active]?.type !== 'lowpass') actions.set(active, 'gainDb', dbOf(e.offsetY, h));
  });
  const end = (): void => {
    dragging = false;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('dblclick', (e) => {
    const i = nearest(e);
    if (i >= 0) actions.reset(i);
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      const i = dragging ? active : nearest(e);
      const band = bands[i];
      if (!band) return; // 点の上でなければ、ページのスクロールに任せる
      e.preventDefault();
      const next = band.q * Math.exp(-e.deltaY * 0.002);
      // 刻み（0.1）に丸められて動かなくなるのを防ぐ。
      actions.set(i, 'q', Math.abs(next - band.q) < 0.1 ? band.q - Math.sign(e.deltaY) * 0.1 : next);
    },
    { passive: false },
  );

  const drawSpectrum = (g: CanvasRenderingContext2D, w: number, h: number): void => {
    if (!analyser) return;
    analyser.getFloatFrequencyData(spectrum);
    const binHz = analyser.context.sampleRate / analyser.fftSize;
    g.beginPath();
    g.moveTo(0, h);
    for (let x = 0; x <= w; x += 1) {
      // 1 画素に入る範囲の最大を取る（高い周波数で線を落とさない）。
      const from = Math.floor(hzOf(x, w) / binHz);
      const to = Math.max(from, Math.floor(hzOf(x + 1, w) / binHz));
      let db = SPECTRUM_BOTTOM;
      for (let k = from; k <= to && k < spectrum.length; k += 1) db = Math.max(db, spectrum[k] as number);
      g.lineTo(x, ((SPECTRUM_TOP - db) / (SPECTRUM_TOP - SPECTRUM_BOTTOM)) * h);
    }
    g.lineTo(w, h);
    g.fillStyle = '#5fa8c84d';
    g.fill();
  };

  const draw = (): void => {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!ctx || w === 0 || (!dirty && !analyser)) return;
    dirty = false;
    const scale = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
    }
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, w, h);
    drawSpectrum(ctx, w, h);

    ctx.font = '11px system-ui, sans-serif';
    ctx.lineWidth = 1;
    ctx.fillStyle = '#9aa7b0';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    for (const hz of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
      const x = xOf(hz, w);
      ctx.strokeStyle = '#ffffff14';
      ctx.strokeRect(x, -1, 0, h + 2);
      ctx.fillText(hz >= 1000 ? `${hz / 1000}k` : String(hz), x + 3, h - 3);
    }
    for (const db of [12, 6, 0, -6, -12, -18, -24]) {
      const y = yOf(db, h);
      ctx.strokeStyle = db === 0 ? '#ffffff55' : '#ffffff14';
      ctx.strokeRect(-1, y, w + 2, 0);
      ctx.fillText(`${db > 0 ? '+' : ''}${db}`, 4, y - 1);
    }

    ctx.beginPath();
    for (let x = 0; x <= w; x += 2) ctx.lineTo(x, yOf(eqGainDb(bands, Math.min(hzOf(x, w), 19999), 48000), h));
    ctx.strokeStyle = bypass ? '#8a8f94' : '#f0b429';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    bands.forEach((b, i) => {
      const [x, y] = point(b);
      ctx.beginPath();
      ctx.arc(x, y, RADIUS, 0, Math.PI * 2);
      ctx.fillStyle = bypass ? '#8a8f94' : i === active ? '#ffd76a' : '#f0b429';
      ctx.fill();
      ctx.fillStyle = '#14181c';
      ctx.fillText(String(i + 1), x, y + 0.5);
    });
    const b = bands[active];
    if (b) {
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#e6ebee';
      ctx.fillText(`${active + 1}：${Math.round(b.hz)} Hz${b.type === 'lowpass' ? '' : `  ${b.gainDb.toFixed(1)} dB`}  Q ${b.q.toFixed(1)}`, w - 8, 8);
    }
  };

  return {
    canvas,
    setBands: (next, off) => {
      [bands, bypass, dirty] = [next, off, true];
    },
    setAnalyser: (next) => {
      analyser = next;
      spectrum = new Float32Array(next.frequencyBinCount);
    },
    draw,
  };
}

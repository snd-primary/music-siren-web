// 商店街の材質。外部の画像は使わず、ノイズと線から canvas に描く。
// どれも明るめの灰色で描き、色は頂点カラーで掛ける（同じ壁の模様を、違う色の店に使い回す）。
import * as THREE from 'three';
import { rng } from '../town/plan';

const N = 512;

/** 継ぎ目なく並ぶ値ノイズ（0〜1）を、粗いものから細かいものまで重ねた 1 枚。 */
function noiseField(cells: number, seed: number, octaves = 5): Float32Array {
  const out = new Float32Array(N * N);
  const r = rng(seed);
  let amp = 0.5;
  let c = cells;
  for (let o = 0; o < octaves; o += 1) {
    const g = Float32Array.from({ length: c * c }, r);
    for (let y = 0; y < N; y += 1) {
      const v = (y / N) * c;
      const y0 = Math.floor(v);
      const fy = v - y0;
      const sy = fy * fy * (3 - 2 * fy);
      const ra = y0 * c;
      const rb = ((y0 + 1) % c) * c;
      for (let x = 0; x < N; x += 1) {
        const u = (x / N) * c;
        const x0 = Math.floor(u);
        const fx = u - x0;
        const sx = fx * fx * (3 - 2 * fx);
        const x1 = (x0 + 1) % c;
        const a = g[ra + x0]! + (g[ra + x1]! - g[ra + x0]!) * sx;
        const b = g[rb + x0]! + (g[rb + x1]! - g[rb + x0]!) * sx;
        out[y * N + x]! += amp * (a + (b - a) * sy);
      }
    }
    amp *= 0.5;
    c *= 2;
  }
  return out;
}

const smooth = (lo: number, hi: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

type Ctx = CanvasRenderingContext2D;
function canvas(w = N, h = N): Ctx {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c.getContext('2d') as Ctx;
}

function pixels(f: (x: number, y: number, i: number) => readonly [number, number, number]): Ctx {
  const ctx = canvas();
  const img = ctx.createImageData(N, N);
  for (let y = 0; y < N; y += 1) {
    for (let x = 0; x < N; x += 1) {
      const i = y * N + x;
      const c = f(x, y, i);
      img.data[i * 4] = c[0];
      img.data[i * 4 + 1] = c[1];
      img.data[i * 4 + 2] = c[2];
      img.data[i * 4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return ctx;
}

/** 雨だれ。上から下へ薄れる、細い縦の汚れ。 */
function streaks(ctx: Ctx, count: number, color: string, alpha: number, seed: number): void {
  const r = rng(seed);
  for (let k = 0; k < count; k += 1) {
    const x = r() * N;
    const y = r() * N * 0.7;
    const h = 40 + r() * 260;
    const w = 1 + r() * 7;
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, `rgba(${color},${alpha * (0.4 + 0.6 * r())})`);
    g.addColorStop(1, `rgba(${color},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
  }
}

/** ひび。折れ線を枝分かれさせながら伸ばす。 */
function cracks(ctx: Ctx, count: number, color: string, seed: number, width = 1.3): void {
  const r = rng(seed);
  ctx.strokeStyle = color;
  const grow = (x0: number, y0: number, a0: number, n: number, w: number): void => {
    let x = x0;
    let y = y0;
    let a = a0;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x, y);
    const forks: [number, number, number][] = [];
    for (let i = 0; i < n; i += 1) {
      a += (r() - 0.5) * 1.1;
      x += Math.cos(a) * 9;
      y += Math.sin(a) * 9;
      ctx.lineTo(x, y);
      if (r() < 0.09) forks.push([x, y, a + (r() < 0.5 ? 1 : -1)]);
    }
    ctx.stroke();
    if (w > 0.6) for (const [fx, fy, fa] of forks) grow(fx, fy, fa, n / 2, w * 0.65);
  };
  for (let k = 0; k < count; k += 1) grow(r() * N, r() * N, r() * 6.3, 16 + r() * 26, width);
}

function finish(ctx: Ctx, metres: number, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(ctx.canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.setScalar(1 / metres);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const grey = (v: number): [number, number, number] => [v, v, v];

export interface StreetMaterials {
  readonly plaster: THREE.MeshStandardMaterial;
  readonly tin: THREE.MeshStandardMaterial;
  readonly wood: THREE.MeshStandardMaterial;
  readonly shutter: THREE.MeshStandardMaterial;
  readonly tile: THREE.MeshStandardMaterial;
  readonly asphalt: THREE.MeshStandardMaterial;
  readonly plain: THREE.MeshStandardMaterial;
  readonly earth: THREE.MeshStandardMaterial;
  readonly paint: THREE.MeshStandardMaterial;
  readonly bark: THREE.MeshStandardMaterial;
}

export function createStreetMaterials(): StreetMaterials {
  const big = noiseField(4, 11);
  const fine = noiseField(16, 23, 5);
  const rustField = noiseField(6, 31, 6);

  const make = (map: THREE.CanvasTexture, roughness: number, bump: number): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({ map, bumpMap: map, bumpScale: bump, roughness, metalness: 0, vertexColors: true });

  // しっくい・モルタル（4 m）
  const plaster = pixels((_x, _y, i) => grey(150 + 75 * big[i]! + 34 * (fine[i]! - 0.5)));
  streaks(plaster, 90, '40,38,34', 0.32, 3);
  cracks(plaster, 5, 'rgba(38,34,30,.6)', 7);

  // 波板トタン（4 m に 53 山）と錆
  const tin = pixels((x, _y, i) => {
    const wave = 0.5 + 0.5 * Math.sin((x / N) * Math.PI * 2 * 53);
    const v = 136 + 48 * wave + 30 * (big[i]! - 0.5);
    const rust = smooth(0.5, 0.66, rustField[i]! + 0.1 * (fine[i]! - 0.5));
    const k = 0.62 + 0.5 * wave;
    return [v + (126 * k - v) * rust, v + (70 * k - v) * rust, v + (42 * k - v) * rust];
  });
  streaks(tin, 70, '88,48,28', 0.4, 5);

  // 下見板（4 m に 18 枚）
  const wood = pixels((x, y, i) => {
    const row = (y / N) * 18;
    const f = row - Math.floor(row);
    const board = 0.86 + 0.24 * (((Math.floor(row) * 7919) % 13) / 13);
    const grain = fine[((y * 9) % N) * N + (x >> 3)]!;
    const v = (105 + 85 * big[i]! + 46 * (grain - 0.5)) * board * (0.35 + 0.65 * smooth(0, 0.16, f));
    return [v, v * 0.95, v * 0.89];
  });
  streaks(wood, 50, '30,26,22', 0.3, 8);

  // シャッター（4 m に 44 段）と、下からの錆
  const shutter = pixels((_x, y, i) => {
    const slat = 0.5 + 0.5 * Math.sin((y / N) * Math.PI * 2 * 44);
    const v = 132 + 62 * slat + 34 * (big[i]! - 0.5);
    const rust = smooth(0.54, 0.7, rustField[i]! + 0.13 * smooth(0.55, 1, y / N));
    return [v + (118 - v) * rust, v + (68 - v) * rust, v + (44 - v) * rust];
  });
  streaks(shutter, 46, '70,50,38', 0.3, 13);

  // 瓦（4 m に 14 列 × 16 段）
  const tile = pixels((x, y, i) => {
    const row = (y / N) * 16;
    const fy = row - Math.floor(row);
    const u = (x / N) * 14;
    const fx = u - Math.floor(u);
    const curve = Math.sin(fx * Math.PI);
    const odd = ((Math.floor(row) * 31 + Math.floor(u) * 17) % 11) / 11;
    const v = (72 + 92 * curve) * (0.42 + 0.58 * smooth(0, 0.22, fy)) * (0.84 + 0.26 * odd) + 40 * (big[i]! - 0.4);
    return [v, v * 1.01, v * 1.04];
  });

  // 舗装（6 m）。つぎはぎ、ひび、砂ぼこり
  const asphalt = pixels((_x, _y, i) => {
    const speck = fine[(i * 7) % (N * N)]!;
    const v = 74 + 46 * big[i]! + 60 * (speck - 0.5);
    return [v, v * 0.985, v * 0.96];
  });
  asphalt.fillStyle = 'rgba(34,33,34,.5)';
  asphalt.fillRect(300, 40, 110, 210);
  asphalt.fillRect(60, 330, 190, 74);
  cracks(asphalt, 15, 'rgba(14,13,13,.85)', 17, 2);

  const plain = pixels((_x, _y, i) => grey(196 + 46 * big[i]! + 24 * (fine[i]! - 0.5)));

  // 公園の土（5 m）。砂粒と小石
  const earth = pixels((_x, _y, i) => {
    const v = 128 + 70 * (big[i]! - 0.5) + 74 * (fine[(i * 5) % (N * N)]! - 0.5);
    return [v * 1.03, v * 0.96, v * 0.86];
  });
  {
    const r = rng(29);
    for (let k = 0; k < 520; k += 1) {
      const v = 70 + r() * 130;
      earth.fillStyle = `rgba(${v},${v * 0.96},${v * 0.9},.8)`;
      const s = 0.8 + r() * r() * 4;
      earth.fillRect(r() * N, r() * N, s, s * 0.8);
    }
  }

  // 遊具の塗装（1.4 m）。はげて錆が出る
  const paint = pixels((_x, _y, i) => {
    const v = 176 + 60 * big[i]!;
    const chip = smooth(0.53, 0.57, rustField[i]! + 0.16 * (fine[i]! - 0.5));
    const k = 0.6 + 0.7 * fine[i]!;
    return [v + (128 * k - v) * chip, v + (78 * k - v) * chip, v + (52 * k - v) * chip];
  });

  // 樹皮（1.6 m）。縦に裂ける
  const bark = pixels((x, y, i) => {
    const fold = y < N / 2 ? y : N - 1 - y; // 上下の端をつなぐ
    const crack = 0.6 * fine[(fold >> 2) * N + ((x * 2) % N)]! + 0.4 * fine[i]!;
    const v = 78 + 80 * smooth(0.36, 0.62, crack) + 60 * (big[i]! - 0.5);
    return [v, v * 0.94, v * 0.87];
  });

  return {
    earth: make(finish(earth, 5), 0.97, 0.7),
    paint: make(finish(paint, 1.4), 0.55, 0.5),
    bark: make(finish(bark, 1.6), 0.96, 1.6),
    plaster: make(finish(plaster, 4), 0.95, 0.6),
    tin: make(finish(tin, 4), 0.8, 0.8),
    wood: make(finish(wood, 4), 0.94, 1.6),
    shutter: make(finish(shutter, 4), 0.75, 0.8),
    tile: make(finish(tile, 4), 0.62, 2.4),
    asphalt: make(finish(asphalt, 6), 0.9, 1.2),
    plain: make(finish(plain, 3), 0.8, 0.2),
  };
}

/** 色あせた看板。文字はかすれさせる。 */
export function signTexture(text: string, bg: string, ink: string, vertical: boolean, seed: number): THREE.CanvasTexture {
  const w = vertical ? 128 : 512;
  const h = vertical ? 512 : 112;
  const ctx = canvas(w, h);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const chars = [...text];
  const step = (vertical ? h : w) / (chars.length + 0.6);
  ctx.font = `700 ${Math.min(vertical ? 92 : 80, step * 0.86)}px "Shippori Mincho B1", "Hiragino Mincho ProN", serif`;
  chars.forEach((c, i) => {
    const p = step * (i + 0.8);
    ctx.fillText(c, vertical ? w / 2 : p, vertical ? p : h / 2 + 3);
  });
  const r = rng(seed);
  for (let k = 0; k < 900; k += 1) {
    ctx.globalAlpha = 0.12 + 0.4 * r();
    ctx.fillStyle = r() < 0.72 ? bg : '#5b3a28';
    const s = r() * r() * 11;
    ctx.fillRect(r() * w, r() * h, s, s * (0.5 + r()));
  }
  ctx.globalAlpha = 1;
  for (let k = 0; k < 16; k += 1) {
    const x = r() * w;
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, `rgba(74,44,28,${0.45 * r()})`);
    g.addColorStop(1, 'rgba(74,44,28,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, 2 + r() * 9, h);
  }
  const t = new THREE.CanvasTexture(ctx.canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** 自動販売機の正面（光る面）。 */
export function vendingTexture(): THREE.CanvasTexture {
  const ctx = canvas(256, 448);
  ctx.fillStyle = '#e9eef0';
  ctx.fillRect(0, 0, 256, 448);
  ctx.fillStyle = '#c9dbe2';
  ctx.fillRect(14, 16, 228, 256);
  const r = rng(4);
  const colors = ['#b5452f', '#2f5f8f', '#d9b24a', '#4d7a4a', '#e8e4da', '#6a4a35'];
  for (let row = 0; row < 3; row += 1) {
    for (let k = 0; k < 8; k += 1) {
      const x = 22 + k * 27;
      const y = 28 + row * 82;
      if (r() < 0.16) continue; // 売り切れて空いた所
      ctx.fillStyle = colors[Math.floor(r() * colors.length)] as string;
      ctx.fillRect(x, y + 12, 18, 40);
      ctx.fillRect(x + 5, y, 8, 14);
      ctx.fillStyle = 'rgba(255,255,255,.5)';
      ctx.fillRect(x + 3, y + 14, 3, 34);
    }
    ctx.fillStyle = '#7d8b92';
    ctx.fillRect(14, 28 + row * 82 + 58, 228, 7);
  }
  ctx.fillStyle = '#9aa6ab';
  ctx.fillRect(186, 292, 44, 62);
  ctx.fillStyle = '#23292d';
  ctx.fillRect(30, 384, 140, 40);
  const t = new THREE.CanvasTexture(ctx.canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 草むら 1 株。 */
export function grassTexture(): THREE.CanvasTexture {
  const ctx = canvas(256, 256);
  const r = rng(9);
  for (let k = 0; k < 74; k += 1) {
    const x = 34 + r() * 188;
    const h = 60 + r() * 185;
    const lean = (r() - 0.5) * 110;
    const v = 95 + r() * 120;
    ctx.strokeStyle = `rgb(${v},${v * 0.95},${v * 0.66})`;
    ctx.lineWidth = 1.4 + r() * 2.2;
    ctx.beginPath();
    ctx.moveTo(x, 256);
    ctx.quadraticCurveTo(x + lean * 0.2, 256 - h * 0.6, x + lean, 256 - h);
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(ctx.canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function glowTexture(): THREE.CanvasTexture {
  const ctx = canvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,.95)');
  g.addColorStop(0.08, 'rgba(255,255,255,.5)');
  g.addColorStop(0.3, 'rgba(255,255,255,.12)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(ctx.canvas);
}

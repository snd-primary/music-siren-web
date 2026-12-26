// 街並みの配置。DOM にも Three.js にも依存しない純粋関数。
// 盆地の城下町を思わせる架空の街で、実在の街（伊賀など）の再現ではない。
// 座標は m。原点はサイレンのある建物の中心で、x は機械の軸の向き、+z が城のある側。

export const TOWN = {
  /** サイレンを載せた建物の、地面から屋上までの高さ。 */
  hallHeight: 13,
  hallX: 30,
  hallZ: 15,
  radius: 430,
  blockX: 54,
  blockZ: 36,
  street: 6,
  avenue: 13,
  castle: { x: -165, z: 330, r: 105, h: 30 },
} as const;

export interface House {
  readonly x: number;
  readonly z: number;
  /** 桁行（棟の向き）、梁間、軒の高さ、屋根の高さ。 */
  readonly w: number;
  readonly d: number;
  readonly h: number;
  readonly roof: number;
  readonly yaw: number;
  /** 陸屋根（コンクリートの建物）。 */
  readonly flat: boolean;
  /** 0〜1 の乱数。色や窓あかりを決める。 */
  readonly seed: number;
}

export interface Spot {
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly s: number;
}

export interface TownPlan {
  readonly houses: readonly House[];
  readonly trees: readonly Spot[];
  readonly poles: readonly Spot[];
  readonly lamps: readonly Spot[];
}

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}

const smooth = (lo: number, hi: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

/** 川の中心の z（x の関数）。街の手前を横切る。 */
export function riverZ(x: number): number {
  return -188 + 34 * Math.sin(x / 150) + 0.05 * x;
}
export const RIVER_HALF_WIDTH = 15;

function hash(ix: number, iz: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 0x100000000;
}
function noise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const u = smooth(0, 1, x - ix);
  const v = smooth(0, 1, z - iz);
  const a = hash(ix, iz) * (1 - u) + hash(ix + 1, iz) * u;
  const b = hash(ix, iz + 1) * (1 - u) + hash(ix + 1, iz + 1) * u;
  return a * (1 - v) + b * v;
}

/** 地面の高さ（街の平地が 0）。盆地を山が囲み、城の丘がある。 */
export function groundHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  let y = 0;
  const rise = smooth(760, 2050, r);
  if (rise > 0) {
    const ridge = 0.45 * noise(x / 420 + 7, z / 420 + 3) + 0.3 * noise(x / 190, z / 190) + 0.25 * noise(x / 90, z / 90);
    y += rise * (20 + 300 * ridge * (0.7 + 0.3 * smooth(-900, 900, z)));
  }
  const c = TOWN.castle;
  const rc = Math.hypot(x - c.x, z - c.z);
  y += c.h * (1 - smooth(c.r * 0.38, c.r, rc));
  return y;
}

export function planTown(seed = 18): TownPlan {
  const r = rng(seed);
  const houses: House[] = [];
  const trees: Spot[] = [];
  const poles: Spot[] = [];
  const lamps: Spot[] = [];
  const c = TOWN.castle;
  const onRiver = (x: number, z: number, m: number): boolean => Math.abs(z - riverZ(x)) < RIVER_HALF_WIDTH + m;
  const onHill = (x: number, z: number, m: number): boolean => Math.hypot(x - c.x, z - c.z) < c.r + m;
  const free = (x: number, z: number, m: number): boolean =>
    !onRiver(x, z, m) && !onHill(x, z, m) && !(Math.abs(x) < TOWN.hallX / 2 + 9 + m && Math.abs(z) < TOWN.hallZ / 2 + 7 + m) && Math.abs(x) > 0 && Math.hypot(x, z) < TOWN.radius * (0.9 + 0.2 * noise(x / 90, z / 90));

  const pitchX = TOWN.blockX + TOWN.street;
  const pitchZ = TOWN.blockZ + TOWN.street;
  const n = Math.ceil(TOWN.radius / Math.min(pitchX, pitchZ)) + 1;
  for (let i = -n; i <= n; i += 1) {
    for (let j = -n; j <= n; j += 1) {
      // 街区は、建物の前の大通り（x = 0 の列の両脇）を避けて並べる。
      const x0 = i * pitchX + (i >= 0 ? TOWN.avenue / 2 : TOWN.street - TOWN.avenue / 2);
      const z0 = j * pitchZ - TOWN.blockZ / 2;
      for (const row of [0, 1]) {
        let x = x0;
        while (x < x0 + TOWN.blockX - 6) {
          const w = 7 + 6 * r();
          const lot = w + 0.8 + 1.8 * r();
          if (x + w > x0 + TOWN.blockX + 1) break;
          const d = 8.5 + 4.5 * r();
          const cx = x + w / 2;
          const cz = row === 0 ? z0 + d / 2 + 0.8 * r() : z0 + TOWN.blockZ - d / 2 - 0.8 * r();
          const near = Math.hypot(cx, cz) / TOWN.radius;
          const roll = r();
          x += lot;
          if (!free(cx, cz, 6)) continue;
          if (roll < 0.05 + 0.18 * near) {
            // 空き地・畑には木を植える
            if (r() < 0.7) trees.push({ x: cx, z: cz, y: 0, s: 3 + 3 * r() });
            continue;
          }
          const flat = roll > 0.965 - 0.05 * (1 - near);
          const two = r() < 0.72;
          houses.push({
            x: cx,
            z: cz,
            w: flat ? w + 1 : w,
            d,
            h: flat ? 7 + 4.5 * r() : two ? 5.3 + 0.7 * r() : 3 + 0.5 * r(),
            roof: flat ? 0 : 1.9 + 0.9 * r(),
            yaw: (r() - 0.5) * 0.05 + (!flat && r() < 0.2 ? Math.PI / 2 : 0),
            flat,
            seed: r(),
          });
        }
        // 街区の裏庭の木
        if (r() < 0.5) {
          const tx = x0 + r() * TOWN.blockX;
          const tz = z0 + TOWN.blockZ / 2 + (r() - 0.5) * 6;
          if (free(tx, tz, 2)) trees.push({ x: tx, z: tz, y: 0, s: 2 + 2.2 * r() });
        }
      }
      for (let k = 0; k < 2; k += 1) {
        const px = x0 + 4 + k * 27;
        const pz = z0 - 0.9;
        if (free(px, pz, 1)) poles.push({ x: px, z: pz, y: 0, s: 1 });
      }
    }
  }
  // 大通りの街路樹と街灯
  for (let z = -170; z < 215; z += 13) {
    for (const s of [-1, 1]) {
      if (Math.abs(z) < 24 || onRiver(0, z, 5)) continue;
      if (Math.round(z / 13) % 2 === 0) lamps.push({ x: s * 5.6, z, y: 0, s: 1 });
      else trees.push({ x: s * 5.6, z, y: 0, s: 2.1 + 0.8 * r() });
    }
  }
  // 城の丘と、川の土手、山の木
  for (let k = 0; k < 420; k += 1) {
    const a = r() * Math.PI * 2;
    const q = c.r * (0.42 + 0.62 * Math.sqrt(r()));
    const x = c.x + q * Math.cos(a);
    const z = c.z + q * Math.sin(a);
    trees.push({ x, z, y: groundHeight(x, z), s: 4 + 4.5 * r() });
  }
  for (let x = -420; x < 420; x += 11 + 16 * r()) {
    if (Math.abs(x) < 16) continue;
    trees.push({ x, z: riverZ(x) + (RIVER_HALF_WIDTH + 4) * (r() < 0.5 ? -1 : 1), y: 0, s: 2.4 + 2 * r() });
  }
  // 田畑の中の屋敷林
  for (let k = 0; k < 26; k += 1) {
    const a = r() * Math.PI * 2;
    const q = 500 + 260 * r();
    for (let m = 0; m < 9; m += 1) {
      const x = q * Math.cos(a) + (r() - 0.5) * 34;
      const z = q * Math.sin(a) + (r() - 0.5) * 16;
      if (!onRiver(x, z, 3)) trees.push({ x, z, y: groundHeight(x, z), s: 4 + 4 * r() });
    }
  }
  return { houses, trees, poles, lamps };
}

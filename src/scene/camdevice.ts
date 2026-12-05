// 音曲カム装置（説明書の第3図）。長さは mm。
//
// 装置の座標：x が右（カムドラムの軸）、y が上、z が手前。原点は取付板（木の板）の表面で、鉄のプレートの中心。
// 寸法は第3図（縮尺 1/2、12 音用）の比率から拾った：プレート 約 276 × 212、カムドラムの径 約 100、
// カムのピッチ 約 9、軸はプレートの中心より 約 51 上で、板から 約 62 手前。ブラッシはドラムの手前下に当たる。
// 図面はトレースしていない。銘板は作らない。
//
// 動きは mechanism/cam-drum.ts（純粋関数）だけを読む：ドラムの回転位置 → ドラム・歯車、
// カムの山 → ブラッシの傾き。実物は機械の横ではなく制御盤（伊賀機では別の部屋の箱）の中にある。
// 3D では、見えるように機械の手前に板を立てて置く（docs/adr/0021-cam-device-3d.md）。
import * as THREE from 'three';
import type { CamDrum } from '../mechanism/cam-drum';
import { Builder, arcBox, boxAt, cylX, gearGeometry, latheX, xf } from './geom';
import type { Materials } from './materials';

const TAU = Math.PI * 2;

export const CAM_DIM = {
  plate: { x: 276, y: 212, t: 4 },
  board: { x: 400, y: 300, t: 20 },
  /** カムドラムの軸（プレートの中心から上、板から手前）。 */
  axis: { y: 51, z: 62 },
  /** カムの山の半径と、山の無い所の半径。 */
  lobeRadius: 50,
  baseRadius: 46,
  coreRadius: 40,
  discPitch: 9,
  discWidth: 7,
  /** ブラッシがドラムに当たる向き（軸から見て。+y から +z へ測った角度）。手前の下。 */
  brushAngle: Math.atan2(34, -37),
  /** ブラッシの根元（スイッチ体の手前の上）。 */
  brushPivot: { y: -30, z: 103 },
  /** 第3図の回転方向の矢印：手前の面が上へ動く。 */
  direction: -1,
  /** 歯車（ワーレン・モーターの軸端と、カム軸端）。歯数は仮定。 */
  gear: { module: 0.5, pinion: 12, wheel: 44 },
  /** オートストッパー用のカムの切欠きの幅の半分（回転の割合）。 */
  stopNotch: 0.006,
} as const;

export interface CamDeviceParts {
  readonly group: THREE.Group;
  /** カムドラム（カムと軸とカム軸端歯車）。軸のまわりに回す。 */
  readonly drum: THREE.Object3D;
  /** ワーレン・モーターの軸端歯車。 */
  readonly pinion: THREE.Object3D;
  /** ブラッシ。先頭がオートストッパー用、あとは drum.discs と同じ順。原点は根元。 */
  readonly brushes: readonly THREE.Object3D[];
  /** ブラッシの今の持ち上がり（0 = 山の無い所、1 = 山の上）。 */
  readonly lifts: number[];
  readonly cam: CamDrum | null;
}

/** ブラッシの傾き。山の無い所（lift 0）と山の上（lift 1）で、先がドラムの面に乗るように決める。 */
export function brushTilt(lift: number): number {
  const { axis, baseRadius, lobeRadius, brushAngle, brushPivot } = CAM_DIM;
  const r = baseRadius + (lobeRadius - baseRadius) * lift;
  const y = axis.y + r * Math.cos(brushAngle);
  const z = axis.z + r * Math.sin(brushAngle);
  return Math.atan2(z - brushPivot.z, y - brushPivot.y);
}

/** カム 1 枚ぶんの山を、ドラムに固定した角度の範囲に直す。 */
function lobeAngles(a: number, b: number): [number, number] {
  const { brushAngle, direction } = CAM_DIM;
  const a0 = brushAngle - direction * TAU * a;
  const a1 = brushAngle - direction * TAU * b;
  return a0 < a1 ? [a0, a1] : [a1, a0];
}

/**
 * 音曲カム装置を作る。cam が null（この機種で鳴らせない曲）のときは、山の無いカムを sirenCount 枚並べる。
 * standHeight は、床からプレートの中心までの高さ。
 */
export function buildCamDevice(m: Materials, cam: CamDrum | null, sirenCount: number, standHeight: number): CamDeviceParts {
  const D = CAM_DIM;
  const b = new Builder();
  const n = (cam?.discs.length ?? sirenCount) + 1; // オートストッパー用のカムを含む
  const x0 = 5 - (n * D.discPitch) / 2; // カムの列の左端
  const discX = (k: number): number => x0 + (k + 0.5) * D.discPitch;

  // 取付板（木）と脚
  const bd = D.board;
  b.add(m.wood, boxAt(-bd.x / 2, bd.x / 2, -bd.y / 2, bd.y / 2, -bd.t, 0));
  for (const s of [-1, 1]) {
    b.add(m.wood, boxAt(s * (bd.x / 2 - 50), s * (bd.x / 2 - 10), -standHeight, -bd.y / 2, -bd.t - 40, -bd.t));
    b.add(m.wood, boxAt(s * (bd.x / 2 - 55), s * (bd.x / 2 - 5), -standHeight, -standHeight + 30, -bd.t - 190, 150));
  }
  // プレートと四隅の木ねじ
  const pl = D.plate;
  b.add(m.plate, boxAt(-pl.x / 2, pl.x / 2, -pl.y / 2, pl.y / 2, 0, pl.t));
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) b.add(m.steel, cylX(5, 0, 2.5, 16), xf(sx * (pl.x / 2 - 12), sy * (pl.y / 2 - 12), pl.t, 0, -Math.PI / 2, 0));
  }

  // ワーレン・モーター（同期モーター）と、歯車をはさむ 2 枚の板
  const gz = D.gear;
  const wheelR = (gz.module * gz.wheel) / 2;
  const pinionR = (gz.module * gz.pinion) / 2;
  const motorY = D.axis.y - (wheelR + pinionR);
  const gx0 = x0 - 46;
  const gx1 = x0 - 24;
  for (const x of [gx0, gx1]) {
    b.add(m.plate, boxAt(x, x + 3, D.axis.y - 44, D.axis.y + 44, pl.t, D.axis.z + 22));
    b.add(m.plate, boxAt(x - 8, x + 11, D.axis.y - 44, D.axis.y + 44, pl.t, pl.t + 4));
  }
  b.add(m.motor, cylX(30, gx0 - 34, gx0, 40), xf(0, motorY, D.axis.z));
  b.add(m.motor, cylX(31.5, gx0 - 30, gx0 - 26, 40), xf(0, motorY, D.axis.z));
  b.add(m.coil, cylX(22, gx0 - 37, gx0 - 34, 32), xf(0, motorY, D.axis.z));
  b.add(m.steel, cylX(2, gx0, gx0 + 16, 10), xf(0, motorY, D.axis.z));

  // 右の軸承とデッドセンター（先のとがった軸で、ドラムの軸の端を受ける）
  const xr = x0 + n * D.discPitch + 10; // ドラムの軸の右端
  b.add(m.plate, boxAt(xr + 7, xr + 33, D.axis.y - 28, D.axis.y + 28, pl.t, pl.t + 8));
  b.add(m.plate, boxAt(xr + 10, xr + 30, D.axis.y - 12, D.axis.y + 12, pl.t, D.axis.z + 12));
  b.add(m.steel, latheX([[0, 0.2], [8, 5], [44, 5], [44, 0.2]], 20), xf(xr, D.axis.y, D.axis.z));
  b.add(m.steel, cylX(8, xr + 32, xr + 37, 6), xf(0, D.axis.y, D.axis.z));
  for (const sy of [-1, 1]) b.add(m.steel, cylX(5, 0, 3, 6), xf(xr + 20, D.axis.y + sy * 20, pl.t + 8, 0, -Math.PI / 2, 0));

  // スイッチ体（ブラッシを並べる絶縁の台）。下に蝶番、横に掛金。
  const sw = { x0: x0 - 16, x1: x0 + n * D.discPitch + 16, y0: -56, y1: -12, z1: 100 };
  b.add(m.bakelite, boxAt(sw.x0, sw.x1, sw.y0, sw.y1, pl.t, sw.z1));
  b.add(m.steel, cylX(3, sw.x0 + 6, sw.x1 - 6, 10), xf(0, sw.y0 - 2, sw.z1 - 30));
  for (const s of [-1, 1]) {
    const x = s < 0 ? sw.x0 : sw.x1;
    b.add(m.plate, boxAt(x - 2, x + 2, sw.y0, sw.y1 + 16, pl.t, 40));
    b.add(m.steel, cylX(3, x - 4, x + 4, 10), xf(0, sw.y1 + 6, 30));
  }

  // ブラッシ（板ばね）と、その手前の固定接点。ブラッシがカムの山で押し出されると、接点に触れる。
  const pivot = D.brushPivot;
  const brushes: THREE.Object3D[] = [];
  for (let k = 0; k < n; k += 1) {
    const x = discX(k);
    const br = new Builder();
    br.add(m.brass, boxAt(-2.6, 2.6, -22, 50, -0.5, 0.5));
    br.add(m.brass, boxAt(-2.6, 2.6, 44, 50, -2.2, 0.5)); // 先の当たり
    br.add(m.steel, cylX(1.6, 0, 2.4, 8), xf(0, 20, 0.5, 0, -Math.PI / 2, 0)); // 接点
    const brush = br.build();
    brush.position.set(x, pivot.y, pivot.z);
    brushes.push(brush);
    // 根元の止めねじと、固定接点の板
    b.add(m.steel, cylX(2.4, 0, 2, 8), xf(x, pivot.y - 16, sw.z1, 0, -Math.PI / 2, 0));
    b.add(m.brass, boxAt(x - 2.6, x + 2.6, pivot.y + 12, pivot.y + 30, pivot.z - 0.4, pivot.z + 0.4));
  }
  // ブラッシの根元を押さえる板と、固定接点を支える横桿
  b.add(m.bakelite, boxAt(sw.x0, sw.x1, pivot.y - 26, pivot.y - 8, sw.z1, pivot.z + 8));
  b.add(m.bakelite, boxAt(sw.x0, sw.x1, pivot.y + 22, pivot.y + 30, pivot.z + 0.4, pivot.z + 8));
  for (const x of [sw.x0, sw.x1 - 5]) b.add(m.bakelite, boxAt(x, x + 5, pivot.y - 8, pivot.y + 22, pivot.z + 2, pivot.z + 8));

  // 端子板（オートストッパー用を含めて、ブラッシの数より多い。第3図は 12 音用で 19 個）
  const terms = n + 6;
  const tw = terms * 10.5 + 10;
  b.add(m.bakelite, boxAt(8 - tw / 2, 8 + tw / 2, -97, -76, pl.t, pl.t + 10));
  for (let i = 0; i < terms; i += 1) {
    const x = 8 - tw / 2 + 10 + i * 10.5;
    for (const y of [-91, -82]) b.add(m.brass, cylX(2.6, 0, 2.5, 10), xf(x, y, pl.t + 10, 0, -Math.PI / 2, 0));
    b.add(m.brass, boxAt(x - 1.6, x + 1.6, -91, -82, pl.t + 10, pl.t + 11));
  }

  // カムドラム（軸のまわりに回る）。座標はドラムの軸が原点。
  const d = new Builder();
  const span: [number, number] = [x0 - 4, x0 + n * D.discPitch + 4];
  d.add(m.steel, cylX(6, gx1 - 2, xr, 20));
  d.add(m.drum, cylX(D.coreRadius, span[0], span[1], 64));
  for (const x of span) d.add(m.drum, cylX(D.lobeRadius, x - 2, x + 2, 64));
  for (let k = 0; k < n; k += 1) {
    const xa = discX(k) - D.discWidth / 2;
    const xb = discX(k) + D.discWidth / 2;
    d.add(m.drum, arcBox(D.coreRadius, D.baseRadius, xa, xb));
    // 先頭はオートストッパー用：始めの位置の切欠きを除いて、ぐるりと山
    const lobes = k === 0 ? [[D.stopNotch, 1 - D.stopNotch] as const] : (cam?.discs[k - 1]?.lobes ?? []);
    for (const [a, c] of lobes) {
      const [a0, a1] = lobeAngles(a, c);
      d.add(k === 0 ? m.steel : m.brass, arcBox(D.baseRadius, D.lobeRadius, xa, xb, a0, a1));
    }
  }
  // カム軸端歯車と、始めの位置の印（ドラムの端のフランジの刻み。始めの位置でブラッシの所に来る）
  d.add(m.gear, gearGeometry(gz.wheel, gz.module, 5, 6), xf((gx0 + gx1) / 2 + 2, 0, 0));
  const [mk0, mk1] = lobeAngles(-0.004, 0.004);
  d.add(m.coil, arcBox(D.lobeRadius, D.lobeRadius + 0.6, span[1] - 2, span[1] + 2, mk0, mk1));
  const drum = d.build();
  drum.position.set(0, D.axis.y, D.axis.z);

  const pinion = new THREE.Mesh(gearGeometry(gz.pinion, gz.module, 6, 2), m.gear);
  pinion.castShadow = true;
  pinion.position.set((gx0 + gx1) / 2 + 2, motorY, D.axis.z);

  const group = b.build();
  group.add(drum, pinion, ...brushes);
  const parts: CamDeviceParts = { group, drum, pinion, brushes, lifts: brushes.map(() => 0), cam };
  poseCamDevice(parts, 0, 0);
  return parts;
}

/**
 * ドラムの回転位置（0〜1）から、ドラム・歯車・ブラッシの姿勢を決める。
 * dt はブラッシの動きをならすための経過時間 [s]（0 ならすぐ目標の位置に置く）。
 */
export function poseCamDevice(p: CamDeviceParts, turns: number, dt: number): void {
  const D = CAM_DIM;
  const angle = D.direction * TAU * turns;
  p.drum.rotation.x = angle;
  // かみ合った歯車は逆に回る。歯数が偶数どうしなので、半歯ずらしてかみ合わせる。
  p.pinion.rotation.x = -angle * (D.gear.wheel / D.gear.pinion) + Math.PI / D.gear.pinion;
  const onStop = turns >= D.stopNotch && turns < 1 - D.stopNotch;
  p.brushes.forEach((brush, k) => {
    const on = k === 0 ? onStop : (p.cam?.discs[k - 1]?.lobes.some(([a, b]) => turns >= a && turns < b) ?? false);
    const target = on ? 1 : 0;
    const prev = p.lifts[k] ?? 0;
    // ブラッシは山の角に沿って 0.03 秒ほどで上がり下がりする
    const lift = dt > 0 ? prev + (target - prev) * Math.min(1, dt / 0.03) : target;
    p.lifts[k] = lift;
    brush.rotation.x = brushTilt(lift);
  });
}

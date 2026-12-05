// 電線管の経路（3D 用）。DOM にも Three.js にも依存しない純粋関数。長さは mm、座標は layout.ts と同じ
// （原点は中央ベースの中心の床、x が軸、y が上、+z がマグネットカバーの側）。
//
// 確定していること（説明書の配線図）：サイレン本体の側には、サイレンごとのマグネット、駆動電動機（三相）、
// 電磁制動装置のマグネットへの配線がある。
// 仮定（docs/adr/0022-conduits.md）：経路と太さ。伊賀機の映像は正面（−z）から撮っていて、電線管は写っていない。
//   ここでは、機械の裏（+z）の床に幹線を 1 本通し、対ごとのマグネットカバー、電動機の端子箱、ブレーキカバーへ
//   枝を立ち上げ、中央のプルボックスから床の下へ抜ける形にした。

import { DIM, type MachineLayout } from './layout';

export type Point = readonly [x: number, y: number, z: number];

export interface ConduitRoute {
  readonly kind: 'trunk' | 'magnet' | 'motor' | 'brake' | 'feed';
  readonly radius: number;
  /** 折れ線。角は曲げ（半径 bend）でつなぐ。 */
  readonly points: readonly Point[];
}

export const CONDUIT = {
  /** 幹線の位置（床の上、ベースの裏）。 */
  trunkZ: 520,
  trunkY: 40,
  trunkRadius: 14,
  branchRadius: 9,
  feedRadius: 18,
  /** プルボックス（幹線の途中の箱）。x は中央ベースの中心からの位置（ブレーキと電動機の間）。 */
  pullBox: { x: -170, sx: 220, sy: 130, sz: 150 },
  /** マグネットカバーへの枝が立ち上がる位置と、箱に入る高さ（ベース上面から）。 */
  riserZ: 365,
  magnetEntry: 50,
} as const;

export interface ConduitPlan {
  readonly routes: readonly ConduitRoute[];
  /** プルボックスの中心。 */
  readonly pullBox: Point;
  /** 幹線の受け金具（サドル）の x。 */
  readonly saddles: readonly number[];
  /** 枝が幹線につながる所の x（継手の箱）。 */
  readonly tees: readonly number[];
}

export function planConduits(layout: MachineLayout): ConduitPlan {
  const C = CONDUIT;
  const k = layout.centerLength / DIM.centerBase8;
  const top = DIM.baseHeight;
  const y = C.trunkY;
  const z = C.trunkZ;
  const routes: ConduitRoute[] = [];
  const tees: number[] = [];

  const boxX = C.pullBox.x * k;
  const xs = layout.pairs.map((p) => p.x);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  // 幹線：左の端の対から右の端の対まで。プルボックスで切れる。
  routes.push({ kind: 'trunk', radius: C.trunkRadius, points: [[x0, y, z], [boxX - C.pullBox.sx / 2, y, z]] });
  routes.push({ kind: 'trunk', radius: C.trunkRadius, points: [[boxX + C.pullBox.sx / 2, y, z], [x1, y, z]] });

  // マグネットカバーへの枝：幹線から手前へ、ベースの横で立ち上がり、箱の裏の壁に入る
  const entryY = top + C.magnetEntry;
  for (const px of xs) {
    routes.push({
      kind: 'magnet',
      radius: C.branchRadius,
      points: [[px, y, z], [px, y, C.riserZ], [px, entryY, C.riserZ], [px, entryY, DIM.magnetBox.zFar]],
    });
    if (px !== x0 && px !== x1) tees.push(px);
  }

  // 電動機の端子箱（+z 側の下面）へ：ベースの上を越えて、縁の外で床へ下りる
  const edge = DIM.centerBaseWidth / 2 + 46;
  const mx = DIM.center.motor * k;
  const termZ = DIM.motor.radius + 52;
  const termY = top + DIM.axisHeight - 48;
  routes.push({
    kind: 'motor',
    radius: 11,
    points: [[mx, y, z], [mx, y, edge], [mx, top + 24, edge], [mx, top + 24, termZ], [mx, termY, termZ]],
  });
  tees.push(mx);

  // ブレーキカバーの裏の壁へ
  const bx = DIM.center.brake * k;
  routes.push({
    kind: 'brake',
    radius: C.branchRadius,
    points: [[bx, y, z], [bx, y, edge], [bx, top + 70, edge], [bx, top + 70, DIM.brake.z / 2]],
  });
  tees.push(bx);

  // プルボックスから床の下へ（制御盤と電源へ行く 2 本）
  const feedY = y + 10;
  for (const dx of [-45, 45]) {
    routes.push({
      kind: 'feed',
      radius: C.feedRadius,
      points: [[boxX + dx, feedY, z + C.pullBox.sz / 2], [boxX + dx, feedY, z + 190], [boxX + dx, 0, z + 190]],
    });
  }

  // サドル：幹線の 600 mm ほどおき（プルボックスと継手の所は除く）
  const saddles: number[] = [];
  const n = Math.max(1, Math.round((x1 - x0) / 600));
  for (let i = 0; i <= n; i += 1) {
    const x = x0 + 60 + ((x1 - x0 - 120) * i) / n;
    const nearBox = Math.abs(x - boxX) < C.pullBox.sx / 2 + 40;
    const nearTee = [...tees, x0, x1].some((t) => Math.abs(x - t) < 50);
    if (!nearBox && !nearTee) saddles.push(x);
  }

  return { routes, pullBox: [boxX, C.pullBox.sy / 2, z], saddles, tees };
}

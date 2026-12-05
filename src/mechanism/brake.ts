// 電磁制動装置（電磁ブレーキ）のシューの動き。純粋関数。
//
// 確定していること（説明書）：電磁ブレーキは電源断で効く（スプリングでシューをドラムに押し付け、通電すると
// マグネットがゆるめる）。ターン・バックの調整桿でシューの当たりを調節する。
// 仮定：腕の形、マグネットが腕を開く仕組み、シューの隙間、動く速さ（docs/adr/0020-brake-motion.md）。
//   ここでは、ドラムをはさむ 2 本の腕が下の支点で回り、上の調整桿のスプリングが腕を閉じる。腕の上端と
//   アマチュア（上の横桿）を斜めのリンクでつなぎ、マグネットがアマチュアを引き下げるとリンクが腕を押し開く形にした。
//
// 状態はシューの押し付け e（0 = ゆるんでいる、1 = ドラムに当たっている）1 つ。simulation.ts の MachineState が持ち、
// 3D はそこから brakePose で腕の角度・アマチュアの隙間・スプリングの長さを読む。
// ブレーキのトルクそのものは drive.ts（MachineInput.brake）が受け持ち、ここは動きだけを扱う。
//
// 座標：軸を x として、軸に垂直な面の (y, z)。y は上で、支点の高さを 0 とする。長さは mm、角度は rad。

export interface BrakeParams {
  /** 通電してからシューが離れきるまでの時間 [s]。 */
  readonly releaseSec: number;
  /** 電源断からシューが当たるまでの時間 [s]。 */
  readonly applySec: number;
}

/** 動く速さは資料が無い。小さな電磁石とスプリングの行程として、0.1 秒前後に置いた。 */
export const DEFAULT_BRAKE_PARAMS: BrakeParams = { releaseSec: 0.08, applySec: 0.12 };

/** dt 秒進める。通電している間はゆるむ方へ、切れている間は当たる方へ、一定の速さで動く。 */
export function stepBrakeShoe(engage: number, power: boolean, p: BrakeParams, dt: number): number {
  const next = power ? engage - dt / p.releaseSec : engage + dt / p.applySec;
  return Math.min(1, Math.max(0, next));
}

export interface BrakeGeometry {
  /** 支点から、シューの中心（軸の高さ）まで。 */
  readonly shoeHeight: number;
  /** 支点から、調整桿まで。 */
  readonly rodHeight: number;
  /** 支点から、リンクの下のピン（腕の上端）まで。 */
  readonly linkPinHeight: number;
  /** ゆるめたときの、シューとドラムの隙間。 */
  readonly shoeClearance: number;
  /** リンクの下のピンから上のピンまでの、内向きの水平距離（シューが当たっているとき）。 */
  readonly linkReach: number;
  /** 同じく、上向きの距離（シューが当たっているとき）。 */
  readonly linkRise: number;
  /** ゆるめたとき（アマチュアが吸い着いたとき）の、アマチュアと鉄心の隙間。 */
  readonly seatGap: number;
  /** シューが当たっているときの、スプリングの長さ。 */
  readonly springLength: number;
}

export const DEFAULT_BRAKE_GEOMETRY: BrakeGeometry = {
  shoeHeight: 196,
  rodHeight: 373,
  linkPinHeight: 392,
  shoeClearance: 2,
  linkReach: 46,
  linkRise: 44,
  seatGap: 0.5,
  springLength: 60,
};

export interface BrakePose {
  /** 腕の角度（外へ開く向きが正）。当たっているとき 0。 */
  readonly armAngle: number;
  /** シューとドラムの隙間。 */
  readonly shoeGap: number;
  /** 調整桿の高さでの、腕 1 本の外への動き。 */
  readonly rodSpread: number;
  /** リンクの下のピン（腕の上端）。y は支点から、z は腕の中心線から外向き。 */
  readonly linkPin: { readonly y: number; readonly z: number };
  /** リンクの角度（まっすぐ上 = 0、内へ倒れると正）。 */
  readonly linkAngle: number;
  /** リンクの上のピン（アマチュア）の高さ（支点から）。 */
  readonly armatureY: number;
  /** アマチュアと鉄心の隙間。ゆるむほど狭い。 */
  readonly armatureGap: number;
  /** スプリングの長さ。腕が開くほど縮む。 */
  readonly springLength: number;
}

/** リンクの長さ（ピンの間）。 */
export function brakeLinkLength(g: BrakeGeometry): number {
  return Math.hypot(g.linkReach, g.linkRise);
}

function armatureYAt(g: BrakeGeometry, armAngle: number): { pin: { y: number; z: number }; y: number; reach: number } {
  // 腕は支点のまわりに回る。上端のピンは外へ（+z）動き、わずかに下がる。
  const pin = { y: g.linkPinHeight * Math.cos(armAngle), z: g.linkPinHeight * Math.sin(armAngle) };
  // 上のピンは、腕の中心線から linkReach だけ内側の鉛直線の上を動く（アマチュアは上下にだけ動く）。
  const reach = g.linkReach + pin.z;
  const L = brakeLinkLength(g);
  return { pin, y: pin.y + Math.sqrt(Math.max(0, L * L - reach * reach)), reach };
}

/** ゆるめきったときの腕の角度。 */
export function brakeReleaseAngle(g: BrakeGeometry): number {
  return g.shoeClearance / g.shoeHeight;
}

export function brakePose(g: BrakeGeometry, engage: number): BrakePose {
  const e = Math.min(1, Math.max(0, engage));
  const armAngle = brakeReleaseAngle(g) * (1 - e);
  const { pin, y, reach } = armatureYAt(g, armAngle);
  const seated = armatureYAt(g, brakeReleaseAngle(g)).y;
  const rodSpread = g.rodHeight * Math.sin(armAngle);
  return {
    armAngle,
    shoeGap: g.shoeHeight * Math.sin(armAngle),
    rodSpread,
    linkPin: pin,
    linkAngle: Math.asin(Math.min(1, reach / brakeLinkLength(g))),
    armatureY: y,
    armatureGap: g.seatGap + (y - seated),
    springLength: g.springLength - 2 * rodSpread,
  };
}

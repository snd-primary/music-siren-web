// 窓（ポート）の寸法。音（audio/synth.ts）と 3D（scene/siren.ts）は、窓の幅をここから読む。純粋な値と関数。
//
// 幅はどれも窓の間隔（1 ピッチ）に対する比。窓の数は、羽根車・固定カバー・開閉カバーのどれもポート数に等しい。
// 実寸と、音に効く幅は一致しない（docs/adr/0025-window-width-from-video.md）。
//   実寸     ：伊賀の映像で、開閉カバーの窓の縁を測った値。3D の形に使う。
//   音に効く幅：伊賀の 4 音の倍音への当てはめ（ADR 0016）。合成のパルスの幅に使う。
// 実寸をそのまま合成に入れると、フォルマントを当てはめ直しても倍音が合わない。差の原因は分かっていない。

/** 固定カバーと開閉カバーの窓の実寸の幅。伊賀の映像の 2 台で 0.37 と 0.41。 */
export const WINDOW_WIDTH = 0.39;

/** 合成が使う、音に効く窓孔の幅（窓が重なりきったとき）。 */
export const ACOUSTIC_WINDOW_WIDTH = 0.196;

/** 閉から θ = 1（窓が重なりきる位置）までに開閉カバーが回る量。窓の間隔に対する比。 */
export const COVER_TRAVEL = 0.5;

/**
 * 開閉カバーの角度 θ（0 = 閉、1 = 重なりきる）で、2 つの窓が実際に重なっている幅（間隔に対する比）。
 * 窓が間隔の半分より狭いので、閉から少し回るまでは板が窓孔をふさいだままになる。
 */
export function windowOverlap(coverAngle: number): number {
  const offset = Math.abs(1 - coverAngle) * COVER_TRAVEL;
  return Math.max(0, WINDOW_WIDTH - offset);
}

// 街の形をためて、材質ごとに 1 つのメッシュへまとめる道具。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { StreetMaterials } from './textures';

type MatName = keyof StreetMaterials;

/** 材質ごとに形をためて、最後に 1 つにまとめる。UV は m、頂点カラーに色と隅の暗がりを入れる。 */
export class Heap {
  private readonly bins = new Map<MatName, THREE.BufferGeometry[]>();
  private readonly color = new THREE.Color();
  /** これから足す形を、まとめて動かす変換。 */
  readonly place = new THREE.Matrix4();

  constructor(private readonly groundY: number) {}

  add(mat: MatName, g0: THREE.BufferGeometry, m: THREE.Matrix4, tint: number, shade: (y: number) => number = () => 1): void {
    const g = g0.index ? g0.toNonIndexed() : g0;
    g.applyMatrix4(m).applyMatrix4(this.place);
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    const uv = new Float32Array(pos.count * 2);
    const col = new Float32Array(pos.count * 3);
    this.color.setHex(tint);
    for (let i = 0; i < pos.count; i += 1) {
      const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
      const [ax, ay, az] = [Math.abs(nor.getX(i)), Math.abs(nor.getY(i)), Math.abs(nor.getZ(i))];
      // 面の向きに合わせて、m 単位でそのまま貼る（屋根は流れの向きに沿わせる）
      if (ay > 0.9) uv.set([x, z], i * 2);
      else if (ax > az) uv.set([z, y / Math.max(0.35, Math.sqrt(1 - ay * ay))], i * 2);
      else uv.set([x, y / Math.max(0.35, Math.sqrt(1 - ay * ay))], i * 2);
      const s = shade(y - this.groundY);
      col.set([this.color.r * s, this.color.g * s, this.color.b * s], i * 3);
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const list = this.bins.get(mat) ?? [];
    list.push(g);
    this.bins.set(mat, list);
  }

  box(mat: MatName, x: number, y: number, z: number, w: number, h: number, d: number, tint: number, shade?: (y: number) => number): void {
    this.add(mat, new THREE.BoxGeometry(w, h, d, 1, Math.max(1, Math.min(8, Math.ceil(h / 0.8))), 1), new THREE.Matrix4().makeTranslation(x, this.groundY + y + h / 2, z), tint, shade);
  }

  /** 2 点を結ぶ管。座標は地面からの高さ。 */
  pipe(mat: MatName, a: readonly [number, number, number], b: readonly [number, number, number], radius: number, tint: number, shade: (y: number) => number = (y) => 0.6 + 0.4 * ss(0, 0.5, y)): void {
    const from = new THREE.Vector3(a[0], this.groundY + a[1], a[2]);
    const dir = new THREE.Vector3(b[0], this.groundY + b[1], b[2]).sub(from);
    const len = dir.length();
    const g = new THREE.CylinderGeometry(radius, radius, len, 8, Math.max(1, Math.min(6, Math.ceil(len / 0.5)))).translate(0, len / 2, 0);
    this.add(mat, g, new THREE.Matrix4().compose(from, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()), new THREE.Vector3(1, 1, 1)), tint, shade);
  }

  build(materials: StreetMaterials): THREE.Group {
    const group = new THREE.Group();
    for (const [name, list] of this.bins) group.add(new THREE.Mesh(mergeGeometries(list), materials[name]));
    return group;
  }
}

export const ss = (lo: number, hi: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};
/** 壁の足もとと軒下を暗くする。 */
export const wallShade =
  (top: number) =>
  (y: number): number =>
    (0.42 + 0.58 * ss(0, 1.5, y)) * (1 - 0.5 * ss(top - 1.1, top, y));

/** たるんだ線を、線分の列として out に足す。 */
export function sag(out: number[], a: readonly [number, number, number], b: readonly [number, number, number], depth: number): void {
  const n = 14;
  const p = (u: number): [number, number, number] => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u - depth * 4 * u * (1 - u), a[2] + (b[2] - a[2]) * u];
  for (let k = 0; k < n; k += 1) out.push(...p(k / n), ...p((k + 1) / n));
}


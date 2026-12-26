// 街中の公園。左手前に木、右の少し奥にブランコと滑り台、正面は広場で、その奥に街がかすむ。
// 画面の左が +x。寸法は国内の公園でよく見る遊具のおよその大きさで、特定の公園の再現ではない。
import * as THREE from 'three';
import { rng } from '../town/plan';
import { ss, type Heap } from './heap';
import type { StreetMaterials } from './textures';

const SWING = { x: -6.4, z: -78.5, yaw: 0.22, half: 1.75, h: 2.35, seats: [-0.8, 0.8] } as const;
const SLIDE = { x: -7.4, z: -67, h: 2.05 } as const;
const swingAt = (local: number, forward = 0): [number, number] => [SWING.x + local * Math.cos(SWING.yaw) + forward * Math.sin(SWING.yaw), SWING.z - local * Math.sin(SWING.yaw) + forward * Math.cos(SWING.yaw)];

/** half は公園の半幅、far は道に面した端、near は背中側の端。hollows は足でえぐれて水がたまる所。 */
export const PARK = {
  half: 25,
  far: -56,
  near: -118,
  hollows: [...SWING.seats.map((s) => swingAt(s)), [SLIDE.x + 5.1, SLIDE.z]] as readonly (readonly [number, number])[],
} as const;
const TREE = { x: 3.2, z: -90.4 } as const;
const LAMP = { x: -4.4, z: -74, h: 4.1 } as const;

const C = { blue: 0x5f8296, yellow: 0xb99b4e, red: 0x9c5546, green: 0x55735f, bare: 0x8d8f8d } as const;

export class Park {
  /** 草の株 [x, z, 大きさ]。 */
  readonly weeds: [number, number, number][] = [];
  private readonly swings: THREE.Group[] = [];
  private readonly falling: THREE.InstancedMesh;
  private readonly lampLight = new THREE.PointLight(0xffd9a0, 0, 26, 1.6);
  private readonly lampGlow: THREE.Sprite;
  private readonly globe = new THREE.MeshBasicMaterial({ color: 0x8b8a84 });

  constructor(
    private readonly root: THREE.Group,
    private readonly heap: Heap,
    private readonly mats: StreetMaterials,
    private readonly groundY: number,
    private readonly r: () => number,
    glow: THREE.Texture,
  ) {
    this.ground();
    this.swing();
    this.slide();
    this.others();
    this.fence();
    const leaf = new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.DoubleSide, roughness: 0.9 });
    this.trees(leaf);

    // 灯が 1 本だけ立つ
    const { x, z, h } = LAMP;
    this.heap.pipe('paint', [x, 0, z], [x, h, z], 0.055, C.green);
    this.heap.box('plaster', x, 0, z, 0.36, 0.16, 0.36, 0x8a867e);
    this.heap.add('paint', new THREE.ConeGeometry(0.3, 0.16, 16), new THREE.Matrix4().makeTranslation(x, groundY + h + 0.36, z), C.green);
    const globe = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 12), this.globe);
    globe.position.set(x, groundY + h + 0.14, z);
    this.lampLight.position.set(x, groundY + h, z);
    this.lampGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffcf95, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    this.lampGlow.position.copy(globe.position);
    this.lampGlow.scale.setScalar(3.4);
    root.add(globe, this.lampLight, this.lampGlow);

    // 接地の暗がり
    const blob = new THREE.MeshBasicMaterial({ map: glow, color: 0x000000, transparent: true, opacity: 0.55, depthWrite: false, fog: false });
    for (const [bx, bz, w, d] of [[TREE.x, TREE.z, 5.4, 4.4], [SWING.x, SWING.z, 5.6, 3.4], [SLIDE.x + 2, SLIDE.z, 8, 2.6], [7.4, -82.5, 3, 1.6], [-14.5, -63.5, 5, 5]] as const) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), blob);
      m.position.set(bx, groundY + 0.014, bz);
      root.add(m);
    }

    this.falling = new THREE.InstancedMesh(LEAF, leaf, 2);
    for (let k = 0; k < 2; k += 1) this.falling.setColorAt(k, new THREE.Color(0x5f7042));
    this.falling.frustumCulled = false;
    root.add(this.falling);
  }

  private ground(): void {
    const { half, far, near } = PARK;
    const g = new THREE.PlaneGeometry(half * 2, far - near, 90, 100).rotateX(-Math.PI / 2).translate(0, this.groundY + 0.006, (far + near) / 2);
    const p = g.getAttribute('position');
    const uv = new Float32Array(p.count * 2);
    const col = new Float32Array(p.count * 3);
    const c = new THREE.Color();
    const moss = new THREE.Color(0x59603f);
    for (let i = 0; i < p.count; i += 1) {
      const [x, z] = [p.getX(i), p.getZ(i)];
      const n = 0.5 + 0.22 * Math.sin(x * 0.41 + 1.7 * Math.sin(z * 0.19)) + 0.18 * Math.sin(z * 0.53 + 2.1 * Math.sin(x * 0.23)) + 0.1 * Math.sin(x * 1.7 + z * 1.3);
      // 人の歩く真ん中は踏み固められ、端と木の根もとは苔と草になる
      const edge = Math.max(ss(half - 13, half - 3, Math.abs(x)), ss(far - 5, far - 1, z), 0.8 * (1 - ss(0.8, 3.2, Math.hypot(x - TREE.x, z - TREE.z))));
      c.setHex(0x9a8a74).multiplyScalar(0.74 + 0.4 * n).lerp(moss, Math.min(1, edge * (0.45 + 0.8 * n)));
      col.set([c.r, c.g, c.b], i * 3);
      uv.set([x, z], i * 2);
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.root.add(new THREE.Mesh(g, this.mats.earth));

    const { r, weeds } = this;
    for (let k = 0; k < 900; k += 1) {
      const x = (r() * 2 - 1) * half;
      const z = near + (far - near) * r();
      const edge = Math.max(ss(half - 12, half - 1, Math.abs(x)), ss(far - 5, far, z));
      if (r() < edge) weeds.push([x, z, 0.2 + 0.55 * r() * edge]);
    }
    const tuft = (x: number, z: number, n: number, spread: number, size: number): void => {
      for (let k = 0; k < n; k += 1) {
        const a = r() * 6.3;
        weeds.push([x + Math.cos(a) * spread * r(), z + Math.sin(a) * spread * r(), size * (0.5 + r())]);
      }
    };
    tuft(TREE.x, TREE.z, 26, 0.85, 0.2);
    tuft(LAMP.x, LAMP.z, 9, 0.4, 0.26);
    for (const s of [-1, 1]) for (const f of [-0.75, 0.75]) tuft(...swingAt(s * (SWING.half + 0.1), f), 6, 0.25, 0.2);
    tuft(SLIDE.x - 0.4, SLIDE.z, 18, 0.8, 0.3);
    tuft(7.4, -82.3, 16, 1, 0.24);
  }

  private swing(): void {
    const { heap } = this;
    const { half, h } = SWING;
    const at = (l: number, y: number, f: number): [number, number, number] => {
      const [x, z] = swingAt(l, f);
      return [x, y, z];
    };
    for (const s of [-1, 1]) {
      for (const f of [-0.8, 0.8]) heap.pipe('paint', at(s * (half + 0.12), 0, f), at(s * half, h, 0), 0.038, C.blue);
      heap.pipe('paint', at(s * (half + 0.05), 1.15, -0.4), at(s * (half + 0.05), 1.15, 0.4), 0.024, C.blue);
    }
    heap.pipe('paint', at(-half - 0.12, h, 0), at(half + 0.12, h, 0), 0.042, C.blue);
    // 手前と奥の、低い柵
    for (const f of [-2.1, 2.1]) {
      heap.pipe('paint', at(-1.7, 0.6, f), at(1.7, 0.6, f), 0.026, C.yellow);
      for (const l of [-1.7, 0, 1.7]) heap.pipe('paint', at(l, 0, f), at(l, 0.6, f), 0.026, C.yellow);
    }
    const chain = new THREE.MeshStandardMaterial({ color: 0x8a8782, roughness: 0.6 });
    const wood = new THREE.MeshStandardMaterial({ color: 0xa88a66, roughness: 0.85 });
    SWING.seats.forEach((l, i) => {
      const g = new THREE.Group();
      const [x, z] = swingAt(l);
      g.position.set(x, this.groundY + h - 0.03, z);
      g.rotation.order = 'YXZ';
      g.rotation.y = SWING.yaw;
      // 片方は鎖が 1 段絡まって、少し傾いている
      const drop = 1.86;
      for (const s of [-0.22, 0.22]) {
        const len = drop - (i === 1 && s > 0 ? 0.07 : 0);
        const c = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, len, 5).translate(0, -len / 2, 0), chain);
        c.position.x = s;
        g.add(c);
      }
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.05, 0.24), wood);
      seat.position.y = -drop + (i === 1 ? 0.035 : 0);
      seat.rotation.z = i === 1 ? 0.15 : 0;
      g.add(seat);
      this.swings.push(g);
      this.root.add(g);
    });
  }

  private slide(): void {
    const { heap } = this;
    const { x, z, h } = SLIDE;
    const w = 0.28;
    // はしご
    for (const s of [-w, w]) {
      heap.pipe('paint', [x - 1.35, 0, z + s], [x - 0.3, h, z + s], 0.028, C.red);
      heap.pipe('paint', [x - 1.0, 1.25, z + s], [x - 0.28, h + 0.72, z + s], 0.02, C.red);
      heap.pipe('paint', [x - 0.28, h + 0.72, z + s], [x + 0.5, h + 0.72, z + s], 0.02, C.red);
      heap.pipe('paint', [x + 0.5, h + 0.72, z + s], [x + 0.85, h - 0.1, z + s], 0.02, C.red);
      heap.pipe('paint', [x - 0.28, 0, z + s], [x - 0.28, h + 0.72, z + s], 0.028, C.red);
      heap.pipe('paint', [x + 0.45, 0, z + s], [x + 0.45, h, z + s], 0.028, C.red);
      heap.pipe('paint', [x + 2.9, 0, z + s * 0.8], [x + 2.9, 0.92, z + s * 0.8], 0.024, C.red);
    }
    for (let k = 1; k < 7; k += 1) heap.pipe('paint', [x - 1.35 + 1.05 * (k / 7), h * (k / 7), z - w], [x - 1.35 + 1.05 * (k / 7), h * (k / 7), z + w], 0.02, C.bare);
    heap.box('paint', x + 0.1, h - 0.05, z, 0.85, 0.05, 0.6, C.red);
    // 滑り面。すり減って、鈍く光る
    const path: [number, number][] = [[0.5, h], [0.9, h - 0.14], [1.6, h - 0.62], [2.6, h - 1.28], [3.5, 0.36], [3.95, 0.24], [4.5, 0.21]];
    for (let k = 0; k + 1 < path.length; k += 1) {
      const [a, b] = [path[k]!, path[k + 1]!];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) + 0.02;
      const m = new THREE.Matrix4().makeTranslation(x + (a[0] + b[0]) / 2, this.groundY + (a[1] + b[1]) / 2, z).multiply(new THREE.Matrix4().makeRotationZ(Math.atan2(b[1] - a[1], b[0] - a[0])));
      heap.add('plain', new THREE.BoxGeometry(len, 0.03, 0.46), m, 0xb4b9bb);
      for (const s of [-1, 1]) heap.add('paint', new THREE.BoxGeometry(len, 0.16, 0.03), m.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.06, s * 0.25)), C.yellow);
    }
  }

  private others(): void {
    const { heap } = this;
    // ジャングルジム
    const [jx, jz] = [-14.5, -63.5];
    const n = 4;
    const g = 0.52;
    for (let a = 0; a <= n; a += 1) {
      for (let b = 0; b <= n; b += 1) {
        const [p, q] = [(a - n / 2) * g, (b - n / 2) * g];
        const top = a > 0 && a < n && b > 0 && b < n ? 2.4 : 1.86;
        heap.pipe('paint', [jx + p, 0, jz + q], [jx + p, top, jz + q], 0.018, C.yellow);
        if (b === 0) for (const y of [0.5, 1, 1.5, 1.86]) heap.pipe('paint', [jx + p, y, jz - g * 2], [jx + p, y, jz + g * 2], 0.018, C.yellow), heap.pipe('paint', [jx - g * 2, y, jz + p], [jx + g * 2, y, jz + p], 0.018, C.yellow);
      }
    }
    // 鉄棒（3 段）。左の奥
    [0.95, 1.2, 1.5, 1.5].forEach((h, i) => {
      const x = 13.4 - i * 1.7;
      heap.pipe('paint', [x, 0, -68], [x, h + 0.05, -68], 0.04, C.blue);
      if (i > 0) heap.pipe('plain', [x, [0.95, 1.2, 1.5][i - 1]!, -68], [x + 1.7, [0.95, 1.2, 1.5][i - 1]!, -68], 0.017, C.bare);
    });
    // ベンチ。木の向こうの、左寄り
    const [bx, bz] = [7.4, -82.5];
    for (const s of [-0.62, 0.62]) {
      heap.box('plaster', bx + s, 0, bz, 0.12, 0.4, 0.42, 0x8a867e);
      heap.pipe('paint', [bx + s, 0.4, bz + 0.2], [bx + s, 0.86, bz + 0.3], 0.022, C.green);
    }
    for (const [dz, y] of [[-0.16, 0.4], [0, 0.4], [0.16, 0.4]] as const) heap.box('wood', bx, y, bz + dz, 1.65, 0.035, 0.13, 0x9a8468);
    heap.box('wood', bx, 0.68, bz + 0.27, 1.65, 0.13, 0.035, 0x9a8468);
    // 砂場の縁
    for (const [dx, dz, w, d] of [[0, -1.5, 4, 0.16], [0, 1.5, 4, 0.16], [-2, 0, 0.16, 3], [2, 0, 0.16, 3]] as const) heap.box('plaster', -3.4 + dx, 0, -63.6 + dz, w, 0.15, d, 0x938d82);
    // 時計の柱。6 時を指している
    const [cx, cz] = [6.4, -61];
    heap.pipe('paint', [cx, 0, cz], [cx, 3.4, cz], 0.06, C.green);
    const face = new THREE.Mesh(new THREE.CircleGeometry(0.36, 28), new THREE.MeshStandardMaterial({ map: clockTexture(), roughness: 0.6 }));
    face.position.set(cx, this.groundY + 3.68, cz - 0.07);
    face.rotation.y = Math.PI;
    this.root.add(face);
    heap.add('paint', new THREE.CylinderGeometry(0.41, 0.41, 0.12, 28).rotateX(Math.PI / 2), new THREE.Matrix4().makeTranslation(cx, this.groundY + 3.68, cz), C.green);
  }

  private fence(): void {
    const { heap, r } = this;
    const { half, far, near } = PARK;
    const z = far - 0.25;
    for (const side of [-1, 1]) {
      heap.box('plaster', side * (half / 2 + 1.5), 0, z, half - 3, 0.16, 0.18, 0x8f8a80);
      for (let x = 3; x < half; x += 1.9) {
        if (r() < 0.06) continue; // 抜けた 1 本
        heap.pipe('paint', [side * x, 0.1, z], [side * x, 0.95, z], 0.026, C.green);
      }
      for (const y of [0.5, 0.95]) heap.pipe('paint', [side * 3, y, z], [side * half, y, z], 0.022, C.green);
      // 両脇のブロック塀
      heap.box('plaster', side * half, 0, (far + near) / 2, 0.16, 1.5, far - near, 0x8d8a84, (y) => 0.45 + 0.55 * ss(0, 1.2, y));
    }
    // 入口の車止め
    for (const x of [-1.6, 0, 1.6]) {
      for (const s of [-0.4, 0.4]) heap.pipe('paint', [x + s, 0, z], [x + s, 0.75, z], 0.03, C.bare);
      heap.pipe('paint', [x - 0.42, 0.75, z], [x + 0.42, 0.75, z], 0.03, C.bare);
    }
  }

  private trees(leaf: THREE.Material): void {
    const r = rng(77);
    const { geometry, tips } = growTree(rng(12));
    const wood = new THREE.InstancedMesh(geometry, this.mats.bark, 1 + BACK_TREES.length);
    const place = [[TREE.x, TREE.z, 1, 0] as const, ...BACK_TREES].map(([x, z, s, yaw]) => new THREE.Matrix4().compose(new THREE.Vector3(x, this.groundY - 0.05, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), new THREE.Vector3(s, s, s)));
    place.forEach((m, i) => wood.setMatrixAt(i, m));
    wood.frustumCulled = false;
    this.root.add(wood);

    // 茂った葉と、雨で落ちた葉
    // 縦長の画面では、下がった立ち位置からサイレンへの見通しを葉がふさぐので、そこだけ葉を抜く
    const sight = new THREE.Line3(new THREE.Vector3(0.2, this.groundY + 1.55, -108), new THREE.Vector3(0, 1.3, -2));
    const q = new THREE.Vector3();
    const at: THREE.Matrix4[] = [];
    const spin = (): THREE.Quaternion => new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 6, r() * 6, r() * 6));
    place.forEach((m, i) => {
      for (const t of tips) {
        const n = i === 0 ? 15 : 2;
        for (let k = 0; k < n; k += 1) {
          if (r() < 0.25) continue;
          const p = t.clone().add(new THREE.Vector3(r() - 0.5, r() - 0.6, r() - 0.5).multiplyScalar(0.7)).applyMatrix4(m);
          if (i === 0 && sight.closestPointToPoint(p, true, q).distanceTo(p) < 0.62) continue;
          at.push(new THREE.Matrix4().compose(p, spin(), new THREE.Vector3().setScalar(i === 0 ? 0.85 + 0.55 * r() : 2.9)));
        }
      }
    });
    for (let k = 0; k < 230; k += 1) {
      const near = k < 170;
      const a = r() * 6.3;
      const d = near ? 0.3 + 4 * Math.sqrt(r()) * r() ** 0.3 : 0;
      const x = near ? TREE.x + Math.cos(a) * d : (r() * 2 - 1) * (PARK.half - 1);
      const z = near ? TREE.z + Math.sin(a) * d : PARK.near + 10 + (PARK.far - PARK.near - 11) * r();
      at.push(new THREE.Matrix4().compose(new THREE.Vector3(x, this.groundY + 0.028, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2 + 0.3 * (r() - 0.5), 0, r() * 6)), new THREE.Vector3().setScalar(0.8 + 0.5 * r())));
    }
    const mesh = new THREE.InstancedMesh(LEAF, leaf, at.length);
    const c = new THREE.Color();
    at.forEach((m, i) => {
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, c.setHSL(0.24 + 0.07 * r(), 0.3 + 0.1 * r(), 0.11 + 0.14 * r()));
    });
    mesh.frustumCulled = false;
    this.root.add(mesh);
  }

  update(t: number, _dt: number, u: number): void {
    // 風で、空のブランコが少しだけ揺れる。揺れは強まったり止みかけたりする
    this.swings.forEach((g, i) => {
      const gust = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 0.17 + i * 2.2));
      g.rotation.x = (i === 0 ? 0.11 : 0.035) * gust * Math.sin(t * 2.24 + i * 1.3);
    });
    const m = new THREE.Matrix4();
    for (let k = 0; k < this.falling.count; k += 1) {
      const f = (t * 0.045 + k * 0.391) % 1;
      const s = k * 1.7;
      const p = new THREE.Vector3(TREE.x - 0.4 - 3.4 * ((k * 0.618) % 1) - 2.2 * f + 0.4 * Math.sin(t * 1.3 + s), this.groundY + 0.05 + 4.6 * (1 - f), TREE.z + 1.5 * Math.sin(s * 3) + 0.4 * Math.cos(t * 1.1 + s));
      m.compose(p, new THREE.Quaternion().setFromEuler(new THREE.Euler(t * 1.4 + s, t * 0.9, Math.sin(t * 1.7 + s))), new THREE.Vector3(1, 1, 1));
      this.falling.setMatrixAt(k, m);
    }
    this.falling.instanceMatrix.needsUpdate = true;

    const on = ss(0.16, 0.18, u);
    this.lampLight.intensity = on * 34 * (0.45 + 0.55 * u);
    (this.lampGlow.material as THREE.SpriteMaterial).opacity = on * (0.4 + 0.35 * u);
    this.globe.color.setHex(0x77757a).lerp(new THREE.Color(0xffe9c4), on);
  }
}

const LEAF = ((): THREE.BufferGeometry => {
  const s = new THREE.Shape();
  s.moveTo(0, -0.058);
  s.quadraticCurveTo(0.048, -0.01, 0, 0.062);
  s.quadraticCurveTo(-0.048, -0.01, 0, -0.058);
  return new THREE.ShapeGeometry(s, 3);
})();
/** 公園のふちの木 [x, z, 大きさ, 向き]。 */
const BACK_TREES: readonly (readonly [number, number, number, number])[] = [
  [21, -61, 0.95, 1.1],
  [14.5, -58.5, 0.72, 2.6],
  [-20.5, -59.5, 0.85, 4],
  [-22, -72, 1, 0.4],
  [22, -76, 1.05, 5.1],
];

/** 幹の太い大木。幹は画面の幅の 1 割ほどを占め、枝は広場のほう（−x）へ張り出して、画面の上を覆う。 */
function growTree(r: () => number): { geometry: THREE.BufferGeometry; tips: THREE.Vector3[] } {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const index: number[] = [];
  const tips: THREE.Vector3[] = [];
  const up = new THREE.Vector3(0, 1, 0);

  const limb = (start: THREE.Vector3, dir0: THREE.Vector3, len: number, r0: number, depth: number): void => {
    const steps = depth === 0 ? 18 : depth < 3 ? 6 : 4;
    const sides = depth === 0 ? 40 : depth < 3 ? 8 : 5;
    const r1 = r0 * (depth === 0 ? 0.74 : 0.42);
    const p = start.clone();
    const d = dir0.clone();
    const base = pos.length / 3;
    const nodes: { p: THREE.Vector3; d: THREE.Vector3; rad: number }[] = [];
    let s = new THREE.Vector3(1, 0, 0);
    for (let k = 0; k <= steps; k += 1) {
      const f = k / steps;
      let rad = r0 + (r1 - r0) * f;
      if (depth === 0) rad *= 1 + 0.5 * Math.exp(-f * len * 4); // 根もとの張り
      s = s.sub(d.clone().multiplyScalar(s.dot(d))).normalize();
      const q = new THREE.Vector3().crossVectors(d, s);
      for (let a = 0; a <= sides; a += 1) {
        const t = (a / sides) * Math.PI * 2;
        const lump = depth === 0 ? 1 + 0.09 * Math.sin(t * 3 + f * 2.4) + 0.05 * Math.sin(t * 5 - f * 5) + 0.03 * Math.sin(t * 9 + f * 3) : 1;
        const n = s.clone().multiplyScalar(Math.cos(t)).addScaledVector(q, Math.sin(t));
        pos.push(p.x + n.x * rad * lump, p.y + n.y * rad * lump, p.z + n.z * rad * lump);
        nor.push(n.x, n.y, n.z);
        uv.push((a / sides) * Math.max(0.4, Math.round(r0 * 8) * 0.8), f * len);
        const v = depth === 0 ? 0.5 + 0.35 * ss(0, 1.2, p.y) : 0.72;
        col.push(v, v * 0.97, v * 0.93);
        if (k < steps && a < sides) {
          const i = base + k * (sides + 1) + a;
          index.push(i, i + 1, i + sides + 1, i + 1, i + sides + 2, i + sides + 1);
        }
      }
      nodes.push({ p: p.clone(), d: d.clone(), rad });
      const wob = depth === 0 ? 0.13 : 0.34;
      d.add(new THREE.Vector3(r() - 0.5, (r() - 0.5) * 0.7, r() - 0.5).multiplyScalar(wob));
      if (depth > 0) d.addScaledVector(up, depth < 3 ? 0.07 : -0.03);
      d.normalize();
      p.addScaledVector(d, len / steps);
    }
    if (depth >= 5) {
      tips.push(nodes[steps]!.p, nodes[steps - 2]!.p);
      return;
    }
    const kids = depth === 0 ? 7 : depth === 1 ? 6 : depth === 2 ? 5 : 3;
    for (let k = 0; k < kids; k += 1) {
      const f = depth === 0 ? 0.5 + 0.5 * (k / (kids - 1)) : 0.3 + 0.7 * ((k + 0.6 * r()) / kids);
      const n = nodes[Math.min(steps, Math.round(f * steps))]!;
      const a = k * 2.4 + r() * 0.9 + (depth === 0 ? 2.6 : 0);
      const side = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const spread = depth === 0 ? 1.25 - 0.55 * f : 0.95;
      const dir = n.d.clone().addScaledVector(side, spread * (0.8 + 0.5 * r()));
      if (depth === 0) dir.x -= 0.22;
      limb(n.p, dir.normalize(), depth === 0 ? 2.9 + 0.8 * r() : len * (0.56 + 0.16 * r()), Math.max(0.006, n.rad * (depth === 0 ? 0.52 : 0.62)), depth + 1);
    }
  };
  limb(new THREE.Vector3(0, 0, 0), new THREE.Vector3(-0.1, 1, 0.03).normalize(), 4.4, 0.43, 0);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geometry.setIndex(index);
  return { geometry, tips };
}

function clockTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  g.fillStyle = '#d6d0c0';
  g.fillRect(0, 0, 128, 128);
  g.translate(64, 64);
  g.strokeStyle = '#2c2a28';
  for (let k = 0; k < 12; k += 1) {
    g.lineWidth = k % 3 ? 3 : 6;
    g.beginPath();
    g.moveTo(0, -56);
    g.lineTo(0, -45);
    g.stroke();
    g.rotate(Math.PI / 6);
  }
  g.lineWidth = 6;
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(0, 30);
  g.stroke();
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(0, 6);
  g.lineTo(0, -45);
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

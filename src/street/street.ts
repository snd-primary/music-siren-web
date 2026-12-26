// さびれた街。公園（park.ts）の奥に商店街が開き、その突き当たりの建物の屋上に、サイレンがある。
// 街は架空で、実在の街の再現ではない。形も材質も手続き生成で、外部のモデルも画像も使わない。
//
// 座標は m。原点は屋上の機械の真下の床で、通りは −z へまっすぐ伸びる。地面は y = −HALL.h。
// 時刻は setTime(u) で、0（日没直後）から 1（夜）まで連続に動かす。
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SirenScene } from '../scene/scene';
import { rng } from '../town/plan';
import { Heap, sag, ss, wallShade } from './heap';
import { Park, PARK } from './park';
import { createStreetMaterials, glowTexture, grassTexture, signTexture, vendingTexture } from './textures';

/** 突き当たりの建物。屋上の床は機械の台の 1.7 m 下で、機械は通り寄りに載る。 */
const PLINTH = 1.7;
export const HALL = { h: 11.3, x: 24, z: 15, cz: 3.4 } as const;
const GROUND = -HALL.h - PLINTH;
/** 通りの半幅（店の正面まで）と、手前の端。 */
const HALF = 4.3;
const FAR_END = HALL.cz - HALL.z / 2 - 8;
const NEAR_END = -50;
/** 銭湯の煙突。突き当たりの建物の奥に、頭だけ見える。 */
const CHIMNEY = { x: -9, z: 60, h: 29 } as const;
/** 立って見ている人の目の高さと位置。 */
export const STAND = { x: 0.2, y: GROUND + 1.55, z: -98 } as const;

interface Hour {
  readonly u: number;
  readonly zenith: number;
  readonly mid: number;
  readonly horizon: number;
  readonly glow: number;
  readonly glowAmount: number;
  readonly cloud: number;
  readonly stars: number;
  readonly fog: number;
  readonly sky: number;
  readonly env: number;
  readonly back: number;
  readonly backPower: number;
  readonly exposure: number;
}

/** 日没直後 → 青い時間 → 夜。 */
const HOURS: readonly Hour[] = [
  { u: 0, zenith: 0x46587a, mid: 0x8d8c9c, horizon: 0xd9a582, glow: 0xf3b67c, glowAmount: 0.85, cloud: 0xa8727a, stars: 0, fog: 0x9c8d8f, sky: 1.05, env: 0.95, back: 0xffb98a, backPower: 0.9, exposure: 1.0 },
  { u: 0.45, zenith: 0x263858, mid: 0x566684, horizon: 0xa98488, glow: 0xc98d78, glowAmount: 0.6, cloud: 0x4d4b66, stars: 0.1, fog: 0x636a80, sky: 0.8, env: 0.72, back: 0xc99aa0, backPower: 0.45, exposure: 1.0 },
  { u: 1, zenith: 0x0a1222, mid: 0x18243b, horizon: 0x3c4a66, glow: 0x5a5f78, glowAmount: 0.45, cloud: 0x121a2b, stars: 0.75, fog: 0x1f293c, sky: 1.15, env: 0.8, back: 0x5f76a4, backPower: 0.2, exposure: 1.2 },
];

const SHOPS = ['たばこ', '洋品 まるや', '時計・眼鏡', '写真館', '金物', '理容', '履物', '喫茶 みどり', '菓子舗', '文具', '電器', '寝具'] as const;
const SIGN_BG = ['#b9ad92', '#8fa3a0', '#a98f7c', '#c2bcae', '#7f8c78', '#9c6f5e'] as const;
const SIGN_INK = ['#3f3a36', '#5c3029', '#28404c'] as const;

interface Pane {
  readonly m: THREE.Matrix4;
  /** 灯がともる時刻。Infinity ならともらない。 */
  readonly at: number;
  readonly color: number;
}

export class Street {
  private readonly root = new THREE.Group();
  private readonly sky: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly skyScene = new THREE.Scene();
  private readonly pmrem: THREE.PMREMGenerator;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private envAt = -1;
  private readonly back = new THREE.DirectionalLight(0xffffff, 1);
  private readonly place = new THREE.Matrix4();
  private readonly park: Park;
  private readonly panes: Pane[] = [];
  private paneMesh!: THREE.InstancedMesh;
  private readonly bulbs: { sprite: THREE.Sprite; light: THREE.PointLight | null; globe: THREE.MeshBasicMaterial | null; at: number; power: number; flicker: boolean }[] = [];
  private readonly smoke: THREE.Sprite[] = [];
  private readonly hills: THREE.MeshBasicMaterial[] = [];
  private readonly puddle: Reflector;
  private u = -1;
  private indoors = false;
  /** 小屋の灯。機械が動いているあいだだけともる（0〜1）。 */
  lamp = 0;
  private lampNow = 0;
  private readonly lampSprite: THREE.Sprite;
  private readonly lampLight = new THREE.PointLight(0xffb36b, 0, 14, 1.6);
  private clock = 0;

  constructor(private readonly view: SirenScene) {
    const { scene, renderer, camera, ground, sun } = view;
    const r = rng(41);
    const mats = createStreetMaterials();
    const heap = new Heap(GROUND);
    const glow = glowTexture();
    const wires: number[] = [];

    ground.visible = false;
    heap.place.makeTranslation(0, 0, HALL.cz);
    this.buildHall(heap, r);
    heap.place.identity();
    this.buildShops(heap, r, wires);
    this.buildFrontage(heap, r);
    this.buildCorners(heap, r);
    this.buildPoles(heap, r, wires, glow);
    this.buildBackdrop(heap, r);

    // 舗装。商店街と、公園の前の道
    const len = FAR_END - NEAR_END;
    const mid = (FAR_END + NEAR_END) / 2;
    heap.add('asphalt', new THREE.PlaneGeometry(HALF * 2, len + 2).rotateX(-Math.PI / 2), new THREE.Matrix4().makeTranslation(0, GROUND, mid), 0xb9b6b4);
    heap.add('asphalt', new THREE.PlaneGeometry(60, 9).rotateX(-Math.PI / 2), new THREE.Matrix4().makeTranslation(0, GROUND - 0.004, FAR_END + 1), 0xa9a6a4);
    heap.add('asphalt', new THREE.PlaneGeometry(190, NEAR_END - PARK.far).rotateX(-Math.PI / 2), new THREE.Matrix4().makeTranslation(0, GROUND + 0.003, (NEAR_END + PARK.far) / 2), 0xa9a6a4);
    for (const s of [-1, 1]) heap.box('plaster', s * (HALF - 0.32), 0, mid, 0.5, 0.05, len, 0x8f8b86);
    this.park = new Park(this.root, heap, mats, GROUND, r, glow);
    this.root.add(heap.build(mats));

    this.addPanes();
    this.root.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(wires, 3)), new THREE.LineBasicMaterial({ color: 0x14151b })));
    this.addGrass(r);
    this.addVending(glow);

    // 水たまり。路面のくぼみだけが、空と灯を映す
    this.puddle = new Reflector(new THREE.PlaneGeometry(PARK.half * 2, NEAR_END - PARK.near), { textureWidth: 1024, textureHeight: 1024, clipBias: 0.002, multisample: 0, shader: PUDDLE });
    this.puddle.rotation.x = -Math.PI / 2;
    this.puddle.position.set(0, GROUND + 0.02, (NEAR_END + PARK.near) / 2);
    const pm = this.puddle.material as THREE.ShaderMaterial;
    pm.transparent = true;
    pm.depthWrite = false;
    this.root.add(this.puddle);

    this.lampSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffa85c, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    this.lampSprite.position.set(0, 1.3, -2.1);
    this.lampSprite.scale.setScalar(5);
    this.lampLight.position.set(0, 2.6, -2.4);
    this.root.add(this.lampSprite, this.lampLight);

    // 銭湯の煙突の煙
    for (let k = 0; k < 7; k += 1) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0x8b8894, transparent: true, opacity: 0, depthWrite: false }));
      this.smoke.push(s);
      this.root.add(s);
    }

    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1500, 32, 24), skyMaterial());
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;
    scene.add(this.sky);
    this.skyScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 24), this.sky.material));
    this.pmrem = new THREE.PMREMGenerator(renderer);

    // 沈んだ日の側（建物の後ろ）からの弱い光
    this.back.position.set(-30, 16, 80);
    this.back.target.position.set(0, 0, -40);
    scene.add(this.back, this.back.target, this.root);
    scene.background = null;
    camera.far = 4000;
    camera.near = 0.06;
    camera.updateProjectionMatrix();
    this.setTime(0);
  }

  // ---- 形 ----

  private pane(x: number, y: number, z: number, w: number, h: number, yaw: number, at = Infinity, color = 0xffc47a): void {
    this.panes.push({ m: this.place.clone().multiply(new THREE.Matrix4().compose(new THREE.Vector3(x, GROUND + y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), new THREE.Vector3(w, h, 1))), at, color });
  }

  private buildHall(heap: Heap, r: () => number): void {
    const { h, x, z } = HALL;
    const shade = wallShade(h + 3);
    heap.box('plaster', 0, 0, 0, x, h - 0.12, z, 0xb3aca0, shade);
    heap.box('plaster', 0, h - 0.13, 0, x, 0.13, z, 0x8b867e);
    // 機械の台
    heap.box('plaster', 0, h - 0.01, -HALL.cz, 5, PLINTH + 0.005, 3, 0x9a958c);
    // 低い立ち上がりと手すり
    for (const s of [-1, 1]) {
      heap.box('plaster', 0, h - 0.1, s * (z / 2), x + 0.3, 0.32, 0.26, 0xa59e92);
      heap.box('plaster', s * (x / 2), h - 0.1, 0, 0.26, 0.32, z, 0xa59e92);
      for (const y of [0.55, 0.9]) heap.box('plain', 0, h + y, s * (z / 2), x, 0.035, 0.035, 0x6b5a4c);
      for (let k = -8; k <= 8; k += 1) heap.box('plain', (k * x) / 16, h + 0.2, s * (z / 2), 0.035, 0.75, 0.035, 0x6b5a4c);
    }
    const f = -z / 2;
    for (let k = 0; k < 3; k += 1) heap.box('plaster', 0, 4.15 * (k + 1) - 0.4, f - 0.12, x, 0.26, 0.4, 0x9b9488);
    for (let row = 0; row < 3; row += 1) {
      for (let c = 0; c < 8; c += 1) {
        const px = (c - 3.5) * 2.75;
        const py = 2.15 + row * 4.1;
        if (row === 0 && (c === 3 || c === 4)) continue;
        this.pane(px, py, f + HALL.cz - 0.02, 2, 1.7, Math.PI, row === 2 && c === 5 ? 0.02 : row === 1 && c === 2 ? 0.3 : Infinity, 0xe8c88e);
        heap.box('plain', px, py - 0.85, f - 0.05, 0.06, 1.7, 0.06, 0x8b8d8c);
        heap.box('plaster', px, py - 1, f - 0.08, 2.2, 0.12, 0.2, 0x958e83);
      }
    }
    heap.box('plaster', 0, 3.1, f - 1.2, 6, 0.3, 2.6, 0x9d968a);
    for (const s of [-1, 1]) heap.box('plaster', s * 2.6, 0, f - 2.1, 0.35, 3.1, 0.35, 0x9d968a);
    // 塔屋と水槽、さびた架台
    heap.box('plaster', 8.6, h, 3.6, 4.2, 2.6, 4.2, 0xaaa397, (y) => 0.6 + 0.4 * ss(h, h + 1, y));
    heap.box('tin', 8.6, h + 3.3, 3.8, 2.2, 1.7, 2.2, 0xb5b9b8);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) heap.box('plain', 8.6 + sx, h + 2.6, 3.8 + sz, 0.1, 0.7, 0.1, 0x5f4030);
    for (let k = 0; k < 4; k += 1) heap.box('plain', 6.7 + 0.3 * k, h + 2.6, 4.6 - r(), 0.03, 1.8 + 1.4 * r(), 0.03, 0x55565a);
  }

  private buildShops(heap: Heap, r: () => number, wires: number[]): void {
    const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)] as T;
    let shop = 0;
    for (const side of [-1, 1]) {
      let z = FAR_END - 3.5;
      while (z > NEAR_END) {
        // 公園に出る角で、ちょうど終わらせる
        const left = z - NEAR_END;
        const w = left < 9.5 ? left : 5.2 + 2.8 * r();
        const cz = z - w / 2;
        z -= w + (r() < 0.3 ? 0.5 : 0.06);
        this.shop(heap, side, cz, w, pick(['plaster', 'plaster', 'tin', 'wood'] as const), shop, r);
        shop += 1;
      }
    }
    // 通りに渡した、飾りの外れたワイヤー
    for (const wz of [-24, -39]) sag(wires, [-HALF, GROUND + 6.1, wz], [HALF, GROUND + 5.9, wz + 1.5], 0.55);
  }

  /** 商店街の角の 2 軒の、公園に向いた側面。 */
  private buildCorners(heap: Heap, r: () => number): void {
    const z = NEAR_END - 0.02;
    for (const side of [-1, 1]) {
      const x0 = side * HALF;
      const at = (d: number): number => x0 + side * d;
      for (const [d, y, w, h] of side > 0 ? ([[2.2, 4.3, 1.5, 1.1], [6.6, 4.3, 1.5, 1.1], [7.3, 1.5, 0.9, 0.9]] as const) : ([[3, 4.6, 1.6, 1.2], [5.2, 4.6, 1.6, 1.2], [2.1, 1.6, 1.1, 0.9]] as const)) {
        this.pane(at(d), y, z - 0.03, w, h, Math.PI, side < 0 && d === 5.2 ? 0.3 : Infinity, 0xffa95c);
        heap.box('plain', at(d), y - h / 2, z - 0.05, 0.05, h, 0.05, 0x6d675f);
        heap.box('plain', at(d), y - h / 2 - 0.09, z - 0.09, w + 0.2, 0.08, 0.2, 0x6f675d);
        heap.box('tin', at(d), y + h / 2 + 0.08, z - 0.22, w + 0.3, 0.05, 0.46, 0x7f7a74, () => 0.8);
      }
      // 勝手口、樋、室外機、メーター
      heap.box('wood', at(4.6), 0, z - 0.04, 0.95, 2.05, 0.08, 0x6b5a4a);
      heap.box('tin', at(4.6), 2.2, z - 0.4, 1.7, 0.05, 0.8, 0x857f76, () => 0.8);
      heap.box('plain', at(8.7), 0, z - 0.09, 0.09, 5.2, 0.09, 0x6d6460);
      heap.box('plain', at(6), 0.1, z - 0.3, 0.85, 0.6, 0.34, 0x9c988c, (y) => 0.55 + 0.45 * ss(0, 0.7, y));
      heap.box('plain', at(3.6), 1.4, z - 0.09, 0.34, 0.5, 0.16, 0x9a958a);
      // 壁に残った、色あせた看板
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(side > 0 ? 3.1 : 2.7, 0.72), new THREE.MeshStandardMaterial({ map: signTexture(side > 0 ? 'たばこ' : '写真現像', SIGN_BG[side > 0 ? 5 : 1]!, SIGN_INK[side > 0 ? 0 : 2]!, false, 140 + side), roughness: 0.85 }));
      sign.position.set(at(side > 0 ? 2 : 5.9), GROUND + 3.05, z - 0.06);
      sign.rotation.set(0, Math.PI, 0.012 * (r() - 0.5));
      this.root.add(sign);
    }
  }

  /** 公園に面した道沿いの店。通りの店を 90° 回して並べる。 */
  private buildFrontage(heap: Heap, r: () => number): void {
    const place = new THREE.Matrix4().makeRotationY(-Math.PI / 2).setPosition(0, 0, NEAR_END - HALF + 0.4);
    heap.place.copy(place);
    this.place.copy(place);
    let n = 5;
    for (const side of [-1, 1]) {
      let x = HALF + 9.6;
      while (x < 74) {
        const w = 5.4 + 3 * r();
        this.shop(heap, 1, side * (x + w / 2), w, (['plaster', 'tin', 'wood'] as const)[Math.floor(r() * 3)]!, n, r);
        x += w + (r() < 0.3 ? 1.2 : 0.1);
        n += 1;
      }
    }
    heap.place.identity();
    this.place.identity();
  }

  /** 部品を、いまの置き場所の変換つきで足す。 */
  private put(o: THREE.Object3D): void {
    o.updateMatrix();
    o.applyMatrix4(this.place);
    this.root.add(o);
  }

  private shop(heap: Heap, side: number, cz: number, w: number, mat: 'plaster' | 'tin' | 'wood', n: number, r: () => number): void {
    const tints: Record<typeof mat, readonly number[]> = {
      plaster: [0xb8ab97, 0xa39d92, 0x9fa39a, 0xb39c88, 0x8f9596],
      tin: [0x7f9190, 0x8c8a84, 0x8a7f74, 0x6f8088],
      wood: [0x8a7664, 0x6f6155, 0x7d7468],
    };
    const tint = tints[mat][Math.floor(r() * tints[mat].length)] as number;
    const depth = 9;
    const kanban = r() < 0.5;
    const h = kanban ? 6.4 + 1.1 * r() : 5.3 + 0.6 * r();
    const fx = side * HALF; // 正面
    const cx = side * (HALF + depth / 2);
    const out = (d: number): number => fx - side * d; // 正面から通りへ d だけ出た所
    const yaw = side > 0 ? -Math.PI / 2 : Math.PI / 2;
    const shade = wallShade(h);
    // 2 階は正面の材、奥と横はトタン
    heap.box(mat, cx, 2.75, cz, depth, h - 2.75, w, tint, shade);
    heap.box('tin', side * (HALF + depth / 2 + 0.25), 0, cz, depth - 0.5, 2.8, w - 0.02, 0x6d706d, shade);

    // 屋根
    if (kanban) {
      heap.box('tin', out(0.03), h, cz, 0.2, 0.55, w, tint, () => 0.9);
      heap.box('plain', out(0.1), h + 0.5, cz, 0.34, 0.1, w + 0.1, 0x6e6a66);
    } else {
      const slope = 2;
      const run = depth / 2 + 0.6;
      const len = Math.hypot(run, slope);
      for (const s of [-1, 1]) {
        const g = new THREE.BoxGeometry(len, 0.12, w + 0.3, 1, 1, 1);
        const m = new THREE.Matrix4().makeTranslation(cx + (s * run) / 2, GROUND + h + slope / 2 - 0.05, cz).multiply(new THREE.Matrix4().makeRotationZ(-s * Math.atan2(slope, run)));
        heap.add('tile', g, m, 0x8b9098);
      }
      heap.box('tile', cx, h + slope - 0.1, cz, 0.4, 0.28, w + 0.35, 0x777c84);
      const tri = new THREE.Shape([new THREE.Vector2(-depth / 2, 0), new THREE.Vector2(depth / 2, 0), new THREE.Vector2(0, slope * 0.93)]);
      for (const s of [-1, 1]) heap.add('plaster', new THREE.ShapeGeometry(tri), new THREE.Matrix4().makeTranslation(cx, GROUND + h, cz + (s * w) / 2).multiply(new THREE.Matrix4().makeRotationY(s < 0 ? Math.PI : 0)), 0x7f7a72);
      heap.box('plain', out(0.62), h - 0.12, cz, 0.12, 0.12, w + 0.2, 0x6c4a38); // 雨どい
    }
    heap.box('plain', out(0.09), 0, cz + w / 2 - 0.12, 0.08, h - 0.1, 0.08, 0x6d6460); // たて樋

    // 1 階：柱、シャッターかガラス戸
    for (const s of [-1, 1]) heap.box('plaster', out(-0.12), 0, cz + s * (w / 2 - 0.17), 0.26, 2.8, 0.34, 0x8f887c, shade);
    const inner = w - 0.7;
    const kind = r();
    if (kind < 0.72) {
      const two = inner > 5.4;
      const colors = [0x9fa8a6, 0x7d9490, 0x8f8d86, 0x7a8a99, 0x99907c];
      const c = colors[Math.floor(r() * colors.length)] as number;
      for (const s of two ? [-1, 1] : [0]) heap.box('shutter', out(-0.2), 0, cz + (s * inner) / 4, 0.08, 2.35, two ? inner / 2 - 0.05 : inner, c, (y) => 0.5 + 0.5 * ss(0, 0.9, y) - 0.35 * ss(1.9, 2.35, y));
      if (two) heap.box('plain', out(-0.13), 0, cz, 0.08, 2.35, 0.09, 0x6b6f70);
      heap.box('plain', out(-0.12), 2.33, cz, 0.3, 0.42, inner, 0x7b7c78, () => 0.6);
    } else {
      heap.box('wood', out(-0.28), 0, cz, 0.08, 0.6, inner, 0x6b5a4a, shade);
      heap.box('wood', out(-0.12), 2.35, cz, 0.3, 0.4, inner, 0x6b5a4a, () => 0.6);
      const cols = Math.round(inner / 1.1);
      const lit = kind > 0.93 && this.place.elements[0] === 1 ? 0.12 : Infinity;
      for (let q = 0; q < cols; q += 1) {
        const pz = cz + ((q + 0.5) / cols - 0.5) * inner;
        this.pane(out(-0.2), 1.47, pz, inner / cols - 0.08, 1.72, yaw, lit, 0xf59a4e);
        heap.box('wood', out(-0.17), 0.6, pz - inner / cols / 2, 0.07, 1.75, 0.07, 0x5f5043);
      }
    }

    // 看板、日よけ
    if (r() < 0.8) {
      const text = SHOPS[n % SHOPS.length] as string;
      const tex = signTexture(text, SIGN_BG[Math.floor(r() * SIGN_BG.length)] as string, SIGN_INK[Math.floor(r() * SIGN_INK.length)] as string, false, 60 + n);
      const sw = Math.min(w - 0.5, 1.3 + 0.75 * text.length);
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(sw, 0.72), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }));
      sign.position.set(out(0.24), GROUND + 3.22, cz);
      sign.rotation.set(0, yaw, (r() - 0.5) * (r() < 0.25 ? 0.05 : 0.008), 'YXZ');
      this.put(sign);
      heap.box('plain', out(0.11), 2.85, cz, 0.22, 0.74, sw + 0.02, 0x5f5a55);
      // 通りに突き出した縦の看板
      if (r() < 0.55) {
        const v = signTexture(text.split(' ').at(-1)!.replace('・', ''), SIGN_BG[(n * 3) % SIGN_BG.length] as string, SIGN_INK[n % SIGN_INK.length] as string, true, 90 + n);
        const m = new THREE.MeshStandardMaterial({ map: v, roughness: 0.85 });
        for (const s of [0, Math.PI]) {
          const p = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 2.1), m);
          p.position.set(out(0.52), GROUND + 4.95, cz - w * 0.3 + (s ? -0.06 : 0.06));
          p.rotation.y = s;
          this.put(p);
        }
        heap.box('plain', out(0.52), 3.88, cz - w * 0.3, 0.6, 2.14, 0.11, 0x5e4a3e);
      }
    }
    if (r() < 0.45) {
      const g = new THREE.PlaneGeometry(1.5, inner, 1, 9).rotateX(-Math.PI / 2);
      // 破れて垂れた日よけ
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i += 1) if (p.getX(i) > 0) p.setY(i, -0.05 - 0.22 * r());
      g.computeVertexNormals();
      const m = new THREE.Matrix4().makeTranslation(out(0.7), GROUND + 2.62, cz).multiply(new THREE.Matrix4().makeRotationY(side > 0 ? Math.PI : 0)).multiply(new THREE.Matrix4().makeRotationZ(-0.42));
      heap.add('plain', g.clone(), m, [0x7d6a58, 0x5f6f68, 0x7c5148][n % 3] as number, () => 0.8);
      const under = g.toNonIndexed();
      const q = under.getAttribute('position');
      for (let i = 0; i < q.count; i += 3) {
        const [ax, ay, az] = [q.getX(i), q.getY(i), q.getZ(i)];
        q.setXYZ(i, q.getX(i + 1), q.getY(i + 1), q.getZ(i + 1));
        q.setXYZ(i + 1, ax, ay, az);
      }
      under.computeVertexNormals();
      heap.add('plain', under, m, 0x4a4540, () => 0.5);
    }

    // 2 階の窓
    const cols = w > 6.6 ? 3 : 2;
    for (let q = 0; q < cols; q += 1) {
      const pz = cz + ((q + 0.5) / cols - 0.5) * (w - 0.8);
      const ww = Math.min(1.7, (w - 1) / cols - 0.35);
      const wy = kanban ? 4.75 : 4.35;
      const closed = r() < 0.2;
      if (closed) heap.box('wood', out(0.05), wy - 0.65, pz, 0.1, 1.3, ww, 0x7a6b5c, () => 0.85);
      else {
        const roll = r();
        this.pane(out(0.012), wy, pz, ww, 1.25, yaw, roll < 0.1 ? 0.1 + 6 * roll : Infinity, roll < 0.03 ? 0xa9bdb8 : 0xffa95c);
        heap.box('plain', out(0.03), wy - 0.63, pz, 0.05, 1.26, 0.05, 0x6d675f);
        heap.box('plain', out(0.03), wy - 0.03, pz, 0.05, 0.04, ww, 0x6d675f);
      }
      heap.box('plain', out(0.09), wy - 0.75, pz, 0.22, 0.09, ww + 0.2, 0x6f675d);
      heap.box('tin', out(0.24), wy + 0.68, pz, 0.5, 0.05, ww + 0.3, 0x7f7a74, () => 0.8);
      if (r() < 0.4) {
        for (const y of [0, 0.3, 0.6]) heap.box('plain', out(0.42), wy - 0.62 + y, pz, 0.035, 0.035, ww + 0.2, 0x64483a);
        for (let b = 0; b <= 5; b += 1) heap.box('plain', out(0.42), wy - 0.7, pz + (b / 5 - 0.5) * (ww + 0.2), 0.03, 0.75, 0.03, 0x64483a);
      }
    }
    // 室外機やガスメーター、捨てられた鉢
    if (r() < 0.4) heap.box('plain', out(0.32), 0.12, cz + (r() - 0.5) * (w - 2), 0.32, 0.58, 0.8, 0x9c988c, (y) => 0.55 + 0.45 * ss(0, 0.7, y));
    for (let q = 0; q < 3; q += 1) if (r() < 0.35) heap.box('plain', out(0.25), 0, cz + (r() - 0.5) * (w - 1), 0.22, 0.2 + 0.15 * r(), 0.22, 0x8a5b44, () => 0.7);
  }

  private buildPoles(heap: Heap, r: () => number, wires: number[], glow: THREE.Texture): void {
    const px = -(HALF - 0.45);
    const zs = [-20, -44];
    const cyl = (x: number, y: number, z: number, rad: number, h: number, tint: number): void =>
      heap.add('plain', new THREE.CylinderGeometry(rad * 0.8, rad, h, 10, 5), new THREE.Matrix4().makeTranslation(x, GROUND + y + h / 2, z), tint, (q) => 0.6 + 0.4 * ss(0, 1.4, q));
    zs.forEach((z, i) => {
      cyl(px, 0, z, 0.16, 9.6, 0x8d8a84);
      for (const [y, l] of [[8.9, 1.9], [8.2, 1.5]] as const) heap.box('plain', px + 0.2, y, z, l, 0.09, 0.09, 0x5d5a57);
      if (i % 2 === 1) cyl(px + 0.42, 6.9, z, 0.24, 0.85, 0x7d8182);
      heap.box('plain', px + 0.2, 1.5, z, 0.03, 1.5, 0.34, 0x9d8f77);
      const next = zs[i + 1];
      if (next !== undefined) {
        for (const [dx, y, s] of [[-0.7, 9, 0.8], [0.2, 9, 0.75], [1.1, 9, 0.85], [-0.45, 8.3, 0.9], [0.85, 8.3, 1], [0.25, 6.4, 1.1], [0.3, 6.15, 1.3]] as const) sag(wires, [px + dx, GROUND + y, z], [px + dx, GROUND + y, next], s);
      }
      // 家への引き込み線
      for (let k = 0; k < 4; k += 1) sag(wires, [px + 0.3, GROUND + 6.4, z], [(r() < 0.6 ? 1 : -1) * HALF, GROUND + 5 + r(), z + (r() - 0.5) * 22], 0.4);
    });
    // 公園の前の道に沿った電柱と電線
    const row = [-62, -33, -9.5, 19, 47, 75];
    row.forEach((x, i) => {
      const z = NEAR_END - 1.4;
      cyl(x, 0, z, 0.16, 9.6, 0x8d8a84);
      for (const [y, l] of [[8.9, 1.9], [8.2, 1.5]] as const) heap.box('plain', x, y, z, 0.09, 0.09, l, 0x5d5a57);
      if (i % 2 === 0) cyl(x, 6.9, z - 0.4, 0.24, 0.85, 0x7d8182);
      const next = row[i + 1];
      if (next !== undefined) for (const [dz, y, d] of [[-0.8, 9, 0.8], [0.1, 9, 0.7], [0.85, 9, 0.9], [-0.6, 8.3, 1], [0, 6.4, 1.1], [0.05, 6.15, 1.35]] as const) sag(wires, [x, GROUND + y, z + dz], [next, GROUND + y, z + dz], d);
    });
    sag(wires, [-9.5, GROUND + 9, NEAR_END - 1.4], [px, GROUND + 9, -44], 0.3);
    // すずらん灯。ともるのは 1 本だけで、もう 1 本は切れかけている
    [-20, -30, -40, -47].forEach((z, i) => {
      const x = (i % 2 ? -1 : 1) * (HALF - 0.4);
      const d = -Math.sign(x);
      cyl(x, 0, z, 0.07, 4.1, 0x4c5a55);
      heap.box('plain', x + d * 0.35, 4.05, z, 0.8, 0.05, 0.05, 0x4c5a55);
      for (const [gx, gy] of [[d * 0.72, 3.86], [d * 0.12, 4.3]] as const) {
        const on = i === 3 || i === 2;
        const globe = new THREE.MeshBasicMaterial({ color: 0x8b8a84 });
        const m = new THREE.Mesh(new THREE.SphereGeometry(0.15, 14, 10), on ? globe : new THREE.MeshStandardMaterial({ color: 0x9c9a92, roughness: 0.4 }));
        m.position.set(x + gx, GROUND + gy, z);
        this.root.add(m);
        if (on) this.bulb(x + gx, GROUND + gy, z, 0xffc98a, 2.6, i === 3 ? 0.22 : 0.38, gx === d * 0.72 ? 9 : 0, glow, globe, i === 2);
      }
    });
  }

  private bulb(x: number, y: number, z: number, color: number, size: number, at: number, power: number, glow: THREE.Texture, globe: THREE.MeshBasicMaterial | null, flicker: boolean): void {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    sprite.position.set(x, y, z);
    sprite.scale.setScalar(size);
    this.root.add(sprite);
    let light: THREE.PointLight | null = null;
    if (power > 0) {
      light = new THREE.PointLight(color, 0, 16, 1.7);
      light.position.set(x, y - 0.1, z);
      this.root.add(light);
    }
    this.bulbs.push({ sprite, light, globe, at, power, flicker });
  }

  private addVending(glow: THREE.Texture): void {
    const z = 0;
    const x = 0;
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.83, 1.05), new THREE.MeshStandardMaterial({ color: 0x6b4640, roughness: 0.7 }));
    box.position.set(x, GROUND + 0.93, z);
    const front = new THREE.Mesh(new THREE.PlaneGeometry(0.98, 1.74), new THREE.MeshBasicMaterial({ map: vendingTexture(), color: 0xf2f6f4 }));
    front.position.set(x - 0.381, GROUND + 0.94, z);
    front.rotation.y = -Math.PI / 2;
    // 道の向こう側、店の前に立つ
    const g = new THREE.Group().add(box, front);
    g.rotation.y = -Math.PI / 2;
    g.position.set(17.5, 0, NEAR_END - 0.1);
    this.root.add(g);
    this.bulb(17.5, GROUND + 1.25, NEAR_END - 0.8, 0xcfe6ea, 3.4, -1, 5, glow, null, false);
  }

  private buildBackdrop(heap: Heap, r: () => number): void {
    // 店の後ろの家並み。屋根だけが見える
    for (let k = 0; k < 170; k += 1) {
      const s = r() < 0.5 ? -1 : 1;
      const x = s * (18 + 120 * r());
      const z = -150 + 330 * r();
      if (Math.abs(x) < 22 && Math.abs(z) < 20) continue;
      // 公園と、その前の店
      if ((z < NEAR_END + 14 && Math.abs(x) < PARK.half + 6) || (z < NEAR_END + 14 && z > NEAR_END - 14)) continue;
      const w = 7 + 5 * r();
      const h = 3.2 + 3 * r();
      heap.box('plaster', x, 0, z, 8, h, w, 0x7d776e, wallShade(h));
      for (const q of [-1, 1]) heap.add('tile', new THREE.BoxGeometry(5, 0.12, w + 0.8), new THREE.Matrix4().makeTranslation(x + q * 2.2, GROUND + h + 0.85, z).multiply(new THREE.Matrix4().makeRotationZ(-q * 0.42)), 0x7f858d);
      if (r() < 0.14) this.pane(x, h * 0.6, z - w / 2 - 0.02, 1.3, 1.1, Math.PI, 0.1 + 0.6 * r());
    }
    heap.add('plaster', new THREE.CylinderGeometry(0.75, 1.3, CHIMNEY.h, 16, 8), new THREE.Matrix4().makeTranslation(CHIMNEY.x, GROUND + CHIMNEY.h / 2, CHIMNEY.z), 0x9b8b7c);
    heap.add('asphalt', new THREE.PlaneGeometry(1400, 1400).rotateX(-Math.PI / 2), new THREE.Matrix4().makeTranslation(0, GROUND - 0.03, 0), 0x4c4a44);
    // 山の稜線。奥ほど空に近い色にする
    [[420, 58, 3], [640, 105, 8], [900, 165, 15]].forEach(([dist, height, seed], i) => {
      const pts: number[] = [];
      const n = 160;
      const q = rng(seed!);
      const ph = [q() * 9, q() * 9, q() * 9];
      const top = (a: number): number => GROUND + height! * (0.42 + 0.26 * Math.sin(a * 3 + ph[0]!) + 0.17 * Math.sin(a * 7.3 + ph[1]!) + 0.06 * Math.sin(a * 23 + ph[2]!) + 0.02 * Math.sin(a * 71));
      for (let k = 0; k < n; k += 1) {
        const [a, b] = [(k / n) * Math.PI * 2, ((k + 1) / n) * Math.PI * 2];
        const p = (t: number, y: number): [number, number, number] => [Math.sin(t) * dist!, y, Math.cos(t) * dist!];
        pts.push(...p(a, GROUND - 4), ...p(b, GROUND - 4), ...p(a, top(a)), ...p(b, GROUND - 4), ...p(b, top(b)), ...p(a, top(a)));
      }
      const m = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, fog: false, toneMapped: false });
      this.hills[i] = m;
      this.root.add(new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)), m));
    });
  }

  private addPanes(): void {
    this.paneMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: paneTexture() }), this.panes.length);
    this.panes.forEach((p, i) => this.paneMesh.setMatrixAt(i, p.m));
    this.paneMesh.frustumCulled = false;
    this.root.add(this.paneMesh);
  }

  private addGrass(r: () => number): void {
    const plane = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    const cross = mergeGeometries([plane, plane.clone().rotateY(Math.PI / 2)]);
    // 光の当たり方が面の向きで変わらないように、法線は上に向ける
    const nor = cross.getAttribute('normal');
    for (let i = 0; i < nor.count; i += 1) nor.setXYZ(i, 0, 1, 0);
    const spots: [number, number, number, number][] = [];
    for (let k = 0; k < 230; k += 1) {
      const s = r() < 0.5 ? -1 : 1;
      spots.push([s * (HALF - 0.05 - 0.28 * r()), GROUND, NEAR_END + (FAR_END - NEAR_END) * r(), 0.16 + 0.42 * r() * r()]);
    }
    for (const [x, z, s] of this.park.weeds) spots.push([x, GROUND, z, s]);
    for (let k = 0; k < 50; k += 1) spots.push([(r() - 0.5) * 22, -PLINTH, HALL.cz - HALL.z / 2 + 0.3 + r() * 0.6, 0.12 + 0.2 * r()]);
    const mesh = new THREE.InstancedMesh(cross, new THREE.MeshStandardMaterial({ map: grassTexture(), alphaTest: 0.35, side: THREE.DoubleSide, roughness: 1 }), spots.length);
    const c = new THREE.Color();
    spots.forEach(([x, y, z, s], i) => {
      mesh.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(x, y - 0.02, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, r() * 6, 0)), new THREE.Vector3(s * 1.2, s * (0.8 + 0.5 * r()), s * 1.2)));
      mesh.setColorAt(i, c.setHSL(0.14 + 0.1 * r(), 0.24, 0.28 + 0.2 * r()));
    });
    mesh.frustumCulled = false;
    this.root.add(mesh);
  }

  // ---- 時刻 ----

  /** 小屋の中（機械のそば）を描くか、通りから見るか。 */
  setIndoors(v: boolean): void {
    if (v === this.indoors) return;
    this.indoors = v;
    const u = Math.max(0, this.u);
    this.u = -1;
    this.setTime(u);
  }

  setTime(u: number): void {
    if (Math.abs(u - this.u) < 0.002) return;
    this.u = u;
    const i = Math.max(1, HOURS.findIndex((h) => h.u >= u));
    const [a, b] = [HOURS[i - 1]!, HOURS[i]!];
    const t = Math.min(1, Math.max(0, (u - a.u) / (b.u - a.u)));
    const num = (k: 'glowAmount' | 'stars' | 'sky' | 'env' | 'backPower' | 'exposure'): number => a[k] + (b[k] - a[k]) * t;
    const col = (k: 'zenith' | 'mid' | 'horizon' | 'glow' | 'cloud' | 'fog' | 'back'): THREE.Color => new THREE.Color(a[k]).lerp(new THREE.Color(b[k]), t);
    const { scene, renderer, hemisphere, sun } = this.view;
    const un = this.sky.material.uniforms;
    for (const k of ['zenith', 'mid', 'horizon', 'glow', 'cloud'] as const) (un[k]!.value as THREE.Color).copy(col(k)).convertLinearToSRGB();
    un['glowAmount']!.value = num('glowAmount');
    un['stars']!.value = num('stars');
    scene.fog = new THREE.FogExp2(col('fog').multiplyScalar(this.indoors ? 0.8 : 1), this.indoors ? 0.0034 : 0.0105);
    this.hills.forEach((m, k) => m.color.copy(col('horizon')).lerp(col('mid'), 0.55).lerp(col('zenith'), 0.6 - 0.2 * k).multiplyScalar(0.62 + 0.14 * k).lerp(col('fog'), 0.3 + 0.12 * k));
    renderer.toneMappingExposure = num('exposure');
    hemisphere.color.copy(col('mid')).lerp(col('zenith'), 0.35);
    hemisphere.groundColor.setHex(0x37332f);
    hemisphere.intensity = num('sky') * 1.9;
    this.back.color.copy(col('back'));
    this.back.intensity = num('backPower') * 1.15;
    // 機械を照らす灯は、屋上では残照の色、通りからは空の色で弱く
    sun.color.copy(this.indoors ? col('back') : col('mid'));
    sun.intensity = this.indoors ? 1.5 : 0.55 * num('sky');
    if (Math.abs(u - this.envAt) > 0.06) {
      this.envAt = u;
      const old = this.envTarget;
      this.envTarget = this.pmrem.fromScene(this.skyScene, 0.02);
      scene.environment = this.envTarget.texture;
      old?.dispose();
    }
    scene.environmentIntensity = num('env');

    const glass = col('mid').lerp(col('zenith'), 0.35).multiplyScalar(0.34);
    const c = new THREE.Color();
    this.panes.forEach((p, k) => {
      const on = Number.isFinite(p.at) ? ss(p.at, p.at + 0.012, u) * (0.6 + 0.2 * u) * (0.55 + 0.45 * Math.abs(Math.sin(k * 2.3))) : 0;
      this.paneMesh.setColorAt(k, c.copy(glass).lerp(new THREE.Color(p.color), on));
    });
    this.paneMesh.instanceColor!.needsUpdate = true;
  }

  /** 毎コマ。ちらつく灯と、煙。 */
  update(dt: number): void {
    this.clock += dt;
    const { camera } = this.view;
    this.sky.position.copy(camera.position);
    const t = this.clock;
    this.sky.material.uniforms['time']!.value = t;
    for (const b of this.bulbs) {
      let on = ss(b.at, b.at + 0.02, this.u);
      if (b.flicker && on > 0) {
        const n = Math.sin(t * 13) + Math.sin(t * 7.3) + Math.sin(t * 2.1);
        on *= n > 0.6 ? 1 : n > 0.1 ? 0.25 : 0.06;
      }
      const night = 0.45 + 0.55 * this.u;
      (b.sprite.material as THREE.SpriteMaterial).opacity = on * 0.75 * night;
      if (b.light) b.light.intensity = on * b.power * (0.5 + 0.5 * this.u);
      b.globe?.color.setHex(0x77757a).lerp(new THREE.Color(0xffe2b0), on);
    }
    this.smoke.forEach((s, k) => {
      const f = (t * 0.035 + k / this.smoke.length) % 1;
      s.position.set(CHIMNEY.x - 16 * f * f - 2 * Math.sin(f * 5 + k), GROUND + CHIMNEY.h + 11 * f, CHIMNEY.z);
      s.scale.setScalar(2 + 11 * f);
      (s.material as THREE.SpriteMaterial).opacity = 0.34 * Math.sin(Math.PI * f) * (1 - 0.6 * this.u);
    });
    this.park.update(t, dt, this.u);
    this.lampNow += (this.lamp - this.lampNow) * Math.min(1, dt * 1.5);
    (this.lampSprite.material as THREE.SpriteMaterial).opacity = this.indoors ? 0 : this.lampNow * 0.8;
    this.lampLight.intensity = this.indoors ? 0 : this.lampNow * 9;
    // 機械に寄っている間は、映り込みを描かない
    this.puddle.visible = !this.indoors;
  }
}

/** 窓ガラス。桟と、うっすらしたカーテン。 */
function paneTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const grad = g.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, '#fff');
  grad.addColorStop(1, '#b4b4b4');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  for (let x = 0; x < 128; x += 1) {
    g.fillStyle = `rgba(0,0,0,${0.09 + 0.09 * Math.sin(x * 0.55 + 2 * Math.sin(x * 0.09))})`;
    if (x < 46 || x > 84) g.fillRect(x, 0, 1, 128);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const NOISE = `
  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
    return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
  float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int k = 0; k < 5; k++) { s += a * vnoise(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }`;

/** 路面のくぼみにたまった水。低い角度で見るほどよく映る。 */
const HOLLOWS = PARK.hollows.map(([x, z]) => `rut += 0.17 * exp(-pow(length((vPos.xz - vec2(${x.toFixed(2)}, ${z.toFixed(2)})) * vec2(0.8, 1.0)) / 0.62, 2.0));`).join('\n      ');
const PUDDLE = {
  name: 'Puddle',
  uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null } },
  vertexShader: `
    uniform mat4 textureMatrix; varying vec4 vUv; varying vec3 vPos;
    void main(){ vUv = textureMatrix * vec4(position, 1.0); vec4 w = modelMatrix * vec4(position, 1.0); vPos = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragmentShader: `
    uniform vec3 color; uniform sampler2D tDiffuse; varying vec4 vUv; varying vec3 vPos; ${NOISE}
    void main(){
      float road = step(PARK_FAR, vPos.z);
      float n = fbm(vPos.xz * vec2(0.34, 0.27) + 4.0) - 0.05 * road;
      // ブランコの下と滑り台の先は、足でえぐれて水がたまる
      float rut = 0.0;
      HOLLOWS
      float deep = smoothstep(0.5, 0.57, n + rut);
      float damp = smoothstep(0.36, 0.56, n + rut);
      vec2 wob = (vec2(vnoise(vPos.xz * 9.0), vnoise(vPos.xz * 9.0 + 31.0)) - 0.5);
      vec4 uv = vUv; uv.xy += wob * uv.w * mix(0.03, 0.0025, deep);
      vec3 V = normalize(cameraPosition - vPos);
      float fres = 0.04 + 0.96 * pow(1.0 - clamp(V.y, 0.0, 1.0), 5.0);
      vec3 c = texture2DProj(tDiffuse, uv).rgb;
      float k = deep * clamp(fres * 1.25 + 0.12, 0.0, 0.92) + (1.0 - deep) * damp * fres * 0.3;
      // 縁の湿った土は、暗く沈める
      float wet = (1.0 - deep) * damp * 0.34;
      gl_FragColor = vec4(c * 0.92 * k / max(k + wet, 1e-3), clamp(k + wet, 0.0, 0.96));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`
    .replace('HOLLOWS', HOLLOWS)
    .replace('PARK_FAR', PARK.far.toFixed(1)),
};

function skyMaterial(): THREE.ShaderMaterial {
  const color = (): { value: THREE.Color } => ({ value: new THREE.Color() });
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    uniforms: { zenith: color(), mid: color(), horizon: color(), glow: color(), cloud: color(), glowAmount: { value: 0 }, stars: { value: 0 }, time: { value: 0 } },
    vertexShader: 'varying vec3 dir; void main(){ dir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      varying vec3 dir; uniform vec3 zenith, mid, horizon, glow, cloud; uniform float glowAmount, stars, time; ${NOISE}
      void main(){
        vec3 d = normalize(dir);
        float h = max(d.y, 0.0);
        vec3 c = mix(horizon, mid, smoothstep(0.0, 0.2, h));
        c = mix(c, zenith, smoothstep(0.12, 0.62, h));
        // 沈んだ日の残り。通りの突き当たりの、少し左
        float side = max(dot(normalize(vec2(d.x, d.z)), normalize(vec2(0.12, 1.0))), 0.0);
        c = mix(c, glow, glowAmount * pow(side, 5.0) * smoothstep(0.3, 0.0, h));
        // 低い層雲
        vec2 q = vec2(d.x, d.z) / (h + 0.16);
        float n = fbm(q * vec2(0.55, 1.9) + vec2(time * 0.004, 0.0) + 3.0);
        float band = smoothstep(0.02, 0.12, h) * smoothstep(0.75, 0.25, h);
        c = mix(c, cloud, 0.72 * band * smoothstep(0.46, 0.7, n));
        vec2 s = vec2(atan(d.x, d.z) * 210.0, d.y * 290.0);
        float star = step(0.9955, hash(floor(s))) * smoothstep(0.42, 0.1, length(fract(s) - 0.5));
        c += stars * star * smoothstep(0.15, 0.5, h) * (0.3 + 0.5 * hash(floor(s) + 4.0));
        c += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
        // 表示の値で混ぜた色を、線形に戻してから出す（環境マップにも同じ空を使う）
        gl_FragColor = vec4(pow(c, vec3(2.2)), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

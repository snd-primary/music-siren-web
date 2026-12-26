// 街並みの 3D。機械（scene/scene.ts）と同じシーンに置き、時刻（空と光）と見せ方（look）を切り替える。
// 形はすべて手続き生成で、外部のモデルも画像も使わない。配置は plan.ts。
import * as THREE from 'three';
import type { SirenScene } from '../scene/scene';
import { RIVER_HALF_WIDTH, TOWN, groundHeight, planTown, riverZ, rng } from './plan';

export type Hour = 'day' | 'dusk' | 'night';
export type Look = 'natural' | 'silhouette' | 'paper';

interface Sky {
  readonly zenith: number;
  readonly mid: number;
  readonly horizon: number;
  readonly glow: number;
  readonly glowAmount: number;
  readonly stars: number;
  readonly fog: number;
  readonly sun: number;
  readonly sunPower: number;
  readonly sunFrom: readonly [number, number, number];
  readonly hemi: number;
  readonly hemiSky: number;
  readonly hemiGround: number;
  readonly env: number;
  /** 窓あかりの割合。 */
  readonly lit: number;
  readonly exposure: number;
}

const HOURS: Record<Hour, Sky> = {
  day: { zenith: 0x3f8fd0, mid: 0x8cc4ea, horizon: 0xdcecf2, glow: 0xfff6dc, glowAmount: 0.35, stars: 0, fog: 0.00042, sun: 0xfff1d8, sunPower: 2.7, sunFrom: [0.55, 0.75, -0.5], hemi: 1.0, hemiSky: 0xd8ebff, hemiGround: 0x8a8a6c, env: 0.4, lit: 0, exposure: 0.95 },
  dusk: { zenith: 0x35436f, mid: 0xb9718a, horizon: 0xf6a869, glow: 0xffd98c, glowAmount: 1, stars: 0.12, fog: 0.00085, sun: 0xff9a55, sunPower: 2.6, sunFrom: [-0.5, 0.11, 0.74], hemi: 1.05, hemiSky: 0xa99ad0, hemiGround: 0x6d5560, env: 0.3, lit: 0.34, exposure: 1.0 },
  night: { zenith: 0x081024, mid: 0x12203f, horizon: 0x2b3f66, glow: 0x4a6292, glowAmount: 0.35, stars: 1, fog: 0.0006, sun: 0x9db9ee, sunPower: 0.75, sunFrom: [-0.5, 0.7, -0.35], hemi: 0.55, hemiSky: 0x4d6596, hemiGround: 0x1b2233, env: 0.13, lit: 0.42, exposure: 1.05 },
};

/** 影絵の近景の色（遠景は空の色へ溶ける）と、紙の地の色。 */
const INK: Record<Hour, number> = { day: 0x2c5578, dusk: 0x2b1c38, night: 0x040814 };
const PAPER: Record<Hour, Partial<Sky>> = {
  day: { zenith: 0xcfe0e6, mid: 0xe2ecec, horizon: 0xf6f3ea, hemi: 0.85, sunPower: 2.3, env: 0.12, hemiSky: 0xcfdcea, hemiGround: 0x9a8f86, fog: 0.0007 },
  dusk: { zenith: 0xd9a9a2, mid: 0xefc4a6, horizon: 0xfbe3c4, stars: 0, hemi: 0.95, env: 0.12 },
  night: { zenith: 0x27365c, mid: 0x3f5280, horizon: 0x7787ab, hemi: 0.95, stars: 0.5 },
};

const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const E = new THREE.Euler();
const at = (x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw = 0): THREE.Matrix4 =>
  M.compose(new THREE.Vector3(x, y, z), Q.setFromEuler(E.set(0, yaw, 0)), new THREE.Vector3(sx, sy, sz)).clone();

/** 切妻屋根（1×1×1、棟が x）。 */
function gable(): THREE.BufferGeometry {
  const a = [-0.5, 0, -0.5];
  const b = [0.5, 0, -0.5];
  const c = [0.5, 0, 0.5];
  const d = [-0.5, 0, 0.5];
  const e = [-0.5, 1, 0];
  const f = [0.5, 1, 0];
  const tri = [a, e, f, a, f, b, d, c, f, d, f, e, a, d, e, b, f, c, a, b, c, a, c, d];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(tri.flat(), 3));
  g.computeVertexNormals();
  return g;
}

interface Batch {
  readonly items: { m: THREE.Matrix4; color: number }[];
  readonly geometry: THREE.BufferGeometry;
  readonly kind: 'solid' | 'glow';
}

export class Town {
  readonly group = new THREE.Group();
  private readonly solids: THREE.Mesh[] = [];
  private readonly windows: THREE.InstancedMesh;
  private readonly windowSeeds: number[] = [];
  private readonly lampGlow: THREE.Points;
  private readonly wires: THREE.LineSegments;
  private readonly natural = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0, vertexColors: true });
  private readonly naturalInstanced = new THREE.MeshStandardMaterial({ roughness: 0.88, metalness: 0 });
  private readonly water = new THREE.MeshStandardMaterial({ roughness: 0.12, metalness: 0.55, color: 0x5f7f92 });
  private readonly ink = new THREE.MeshBasicMaterial({ color: 0x000000 });
  private readonly paper = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, color: 0xdcd5c8 });
  private readonly sky: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly rooftopLight = new THREE.PointLight(0xffd9a0, 0, 16, 1.6);
  private river: THREE.Mesh | null = null;
  private hour: Hour = 'dusk';
  private look: Look = 'natural';
  private far = false;
  private readonly sunDir = new THREE.Vector3();

  constructor(private readonly view: SirenScene) {
    this.group.position.y = -TOWN.hallHeight;
    const plan = planTown();
    const r = rng(5);
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const walls: Batch = { items: [], geometry: box, kind: 'solid' };
    const roofs: Batch = { items: [], geometry: gable(), kind: 'solid' };
    const foliage: Batch = { items: [], geometry: new THREE.IcosahedronGeometry(1, 1), kind: 'solid' };
    const sticks: Batch = { items: [], geometry: new THREE.CylinderGeometry(0.5, 0.5, 1, 7).translate(0, 0.5, 0), kind: 'solid' };
    const panes: Batch = { items: [], geometry: new THREE.PlaneGeometry(1, 1), kind: 'glow' };
    const pick = (list: readonly number[], v: number): number => list[Math.min(list.length - 1, Math.floor(v * list.length))] as number;
    const wallColors = [0xe9e0cc, 0xd8c9ac, 0xc9b28d, 0xf0ebdf, 0x6b5442, 0x54443a, 0xbfb6a6];
    const roofColors = [0x5f666e, 0x6d747b, 0x51575f, 0x767b80, 0x5a5f69, 0x7c5a48, 0x4c5b63];
    const boxAt = (x: number, y: number, z: number, w: number, h: number, d: number, color: number, yaw = 0): void => {
      walls.items.push({ m: at(x, y, z, w, h, d, yaw), color });
    };
    const pane = (x: number, y: number, z: number, w: number, h: number, yaw: number): void => {
      panes.items.push({ m: at(x, y, z, w, h, 1, yaw), color: 0 });
      this.windowSeeds.push(r());
    };

    for (const h of plan.houses) {
      const cos = Math.cos(h.yaw);
      const sin = Math.sin(h.yaw);
      const local = (lx: number, lz: number): [number, number] => [h.x + lx * cos + lz * sin, h.z - lx * sin + lz * cos];
      const wall = h.flat ? 0xb9b5ab : pick(wallColors, h.seed);
      const tile = pick(roofColors, (h.seed * 7.13) % 1);
      boxAt(h.x, 0, h.z, h.w, h.h, h.d, wall, h.yaw);
      if (h.flat) {
        boxAt(h.x, h.h, h.z, h.w + 0.3, 0.5, h.d + 0.3, 0xa7a399, h.yaw);
        const [tx, tz] = local(h.w * 0.22, h.d * 0.15);
        boxAt(tx, h.h, tz, 2, 2, 2, 0x9a978e, h.yaw);
      } else {
        roofs.items.push({ m: at(h.x, h.h - 0.12, h.z, h.w + 1.1, h.roof, h.d + 1.7, h.yaw), color: tile });
        boxAt(h.x, h.h + h.roof - 0.26, h.z, h.w + 1.15, 0.32, 0.42, tile, h.yaw);
        if (h.h > 4.5) {
          // 1 階の下屋（通りの側）
          for (const s of [-1, 1]) {
            const [ex, ez] = local(0, s * (h.d / 2 + 0.45));
            boxAt(ex, 2.75, ez, h.w + 0.3, 0.16, 1.1, tile, h.yaw);
          }
        }
      }
      const floors = Math.max(1, Math.floor(h.h / 2.75));
      const cols = Math.max(2, Math.floor(h.w / 3));
      for (let f = 0; f < floors; f += 1) {
        for (let k = 0; k < cols; k += 1) {
          for (const s of [-1, 1]) {
            if (r() < 0.25) continue;
            const [wx, wz] = local(((k + 0.5) / cols - 0.5) * h.w, s * (h.d / 2 + 0.03));
            pane(wx, 1.55 + f * 2.75, wz, Math.min(1.9, h.w / cols - 0.8), 1.25, h.yaw + (s < 0 ? Math.PI : 0));
          }
        }
      }
    }

    // サイレンのある建物（原点）。屋上が y = 0（シーンの座標）になる。
    const H = TOWN.hallHeight;
    const hx = TOWN.hallX;
    const hz = TOWN.hallZ;
    boxAt(0, 0, 0, hx, H - 0.35, hz, 0xc8c1b1);
    boxAt(0, H - 0.36, 0, hx, 0.35, hz, 0x9b978d);
    for (const s of [-1, 1]) {
      boxAt(0, H - 0.2, s * (hz / 2 + 0.05), hx + 0.7, 0.75, 0.3, 0xd3ccbd);
      boxAt(s * (hx / 2 + 0.05), H - 0.2, 0, 0.3, 0.75, hz + 0.4, 0xd3ccbd);
    }
    for (let f = 0; f < 3; f += 1) {
      for (const s of [-1, 1]) boxAt(0, 4.1 * (f + 1) - 0.25, s * (hz / 2 + 0.2), hx + 0.4, 0.28, 0.5, 0xb4ad9e);
      for (let k = 0; k < 10; k += 1) {
        for (const s of [-1, 1]) pane((k - 4.5) * 2.85, 2.2 + f * 4.1, s * (hz / 2 + 0.04), 2.1, 1.9, s < 0 ? Math.PI : 0);
      }
    }
    boxAt(11.6, H, 4.4, 4.4, 2.7, 4.4, 0xc3bcac); // 塔屋
    boxAt(11.6, H + 2.7, 4.4, 4.9, 0.25, 4.9, 0x9b978d);
    boxAt(0, 0, -hz / 2 - 2, 6, 3.4, 4, 0xb4ad9e); // 車寄せ
    boxAt(-12, H, 5, 2.4, 1.9, 2.4, 0xaeb4b2); // 水槽
    sticks.items.push({ m: at(12.8, H + 2.9, 5.6, 0.09, 6, 0.09), color: 0xd8d8d8 });

    // 城
    const c = TOWN.castle;
    const cy = c.h;
    const plaster = 0xf2eee4;
    boxAt(c.x, cy - 3, c.z, 40, 9, 34, 0x8b887f);
    boxAt(c.x + 30, cy - 3, c.z + 4, 24, 6, 24, 0x8b887f);
    const tiers: readonly (readonly [number, number, number])[] = [[25, 20, 7], [18.5, 14, 5.6], [12, 9, 5]];
    let ty = cy + 6;
    for (const [w, d, h] of tiers) {
      boxAt(c.x, ty, c.z, w, h, d, plaster);
      roofs.items.push({ m: at(c.x, ty + h - 0.3, c.z, w + 4, w * 0.24, d + 5), color: 0x555c64 });
      for (let k = 0; k < 4; k += 1) for (const s of [-1, 1]) pane(c.x + ((k + 0.5) / 4 - 0.5) * w, ty + h * 0.5, c.z + s * (d / 2 + 0.05), 1, 1.5, s < 0 ? Math.PI : 0);
      ty += h + w * 0.07;
    }
    boxAt(c.x + 30, cy + 3, c.z + 4, 12, 4.5, 9, plaster);
    roofs.items.push({ m: at(c.x + 30, cy + 7.3, c.z + 4, 15, 3.2, 12), color: 0x555c64 });

    // 銭湯の煙突、火の見やぐら、橋
    sticks.items.push({ m: at(112, 0, 92, 2.2, 24, 2.2), color: 0xb7a896 });
    sticks.items.push({ m: at(112, 21, 92, 2.5, 1.2, 2.5), color: 0x8d4a3c });
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) sticks.items.push({ m: at(-58 + sx, 0, -52 + sz, 0.22, 15, 0.22), color: 0x5c5148 });
    boxAt(-58, 12.4, -52, 3, 0.2, 3, 0x5c5148);
    roofs.items.push({ m: at(-58, 15, -52, 3.6, 1.6, 3.6), color: 0x51575f });
    const bz = riverZ(0);
    boxAt(0, 0.35, bz, 11, 0.7, RIVER_HALF_WIDTH * 2 + 9, 0xaaa59a);
    for (const s of [-1, 1]) boxAt(s * 5.4, 1, bz, 0.3, 1.1, RIVER_HALF_WIDTH * 2 + 9, 0x96463a);

    const greens = [0x4d6b3c, 0x5c7a45, 0x3f5c38, 0x6c7f45, 0x47633f];
    for (const t of plan.trees) {
      const s = t.s;
      sticks.items.push({ m: at(t.x, t.y, t.z, 0.12 * s, s, 0.12 * s), color: 0x5a4636 });
      foliage.items.push({ m: at(t.x, t.y + s * 1.25, t.z, s * 0.72, s * 0.95, s * 0.72, r() * 3), color: pick(greens, r()) });
    }
    const wire: number[] = [];
    for (const p of plan.poles) {
      sticks.items.push({ m: at(p.x, 0, p.z, 0.3, 9.5, 0.3), color: 0x8c8880 });
      boxAt(p.x, 8.6, p.z, 0.14, 0.14, 1.9, 0x6d6a63);
      const next = plan.poles.find((q) => q.z === p.z && q.x > p.x && q.x - p.x < 40);
      if (next) {
        for (const dz of [-0.85, 0, 0.85]) {
          for (let k = 0; k < 6; k += 1) {
            for (const u of [k / 6, (k + 1) / 6]) wire.push(p.x + (next.x - p.x) * u, 8.8 - 3.2 * u * (1 - u), p.z + dz);
          }
        }
      }
    }
    for (const l of plan.lamps) {
      sticks.items.push({ m: at(l.x, 0, l.z, 0.16, 4.4, 0.16), color: 0x4a4f52 });
      boxAt(l.x, 4.3, l.z, 0.5, 0.5, 0.5, 0xe9e2cd);
    }

    for (const b of [walls, roofs, foliage, sticks]) this.solids.push(this.instance(b, this.naturalInstanced));
    this.windows = this.instance(panes, new THREE.MeshBasicMaterial());
    this.windows.castShadow = false;

    this.addGround();

    this.wires = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(wire, 3)), new THREE.LineBasicMaterial({ color: 0x2e2d33, transparent: true, opacity: 0.55 }));
    this.group.add(this.wires);

    const lampPos = plan.lamps.flatMap((l) => [l.x, 4.6, l.z]);
    this.lampGlow = new THREE.Points(
      new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lampPos, 3)),
      new THREE.PointsMaterial({ map: glowTexture(), size: 9, color: 0xffcf85, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    this.group.add(this.lampGlow);

    this.sky = new THREE.Mesh(new THREE.SphereGeometry(3000, 32, 24), skyMaterial());
    this.sky.renderOrder = -1;
    this.sky.frustumCulled = false;
    view.scene.add(this.sky);
    view.scene.add(this.group);
    this.rooftopLight.position.set(-1.2, 2.4, -2.6);
    view.scene.add(this.rooftopLight);

    view.ground.visible = false;
    const roofPlane = new THREE.PlaneGeometry(TOWN.hallX, TOWN.hallZ);
    // 床の模様は 16 m 四方の床に合わせてあるので、同じ細かさになるように並べる
    const uv = roofPlane.getAttribute('uv');
    for (let i = 0; i < uv.count; i += 1) uv.setXY(i, (uv.getX(i) * TOWN.hallX) / 16, (uv.getY(i) * TOWN.hallZ) / 16);
    const roof = new THREE.Mesh(roofPlane, view.materials.floor);
    roof.rotation.x = -Math.PI / 2;
    roof.position.y = 0;
    roof.receiveShadow = true;
    view.scene.add(roof);
    view.controls.minDistance = 0.3;
    view.controls.maxDistance = 520;
    view.camera.far = 5000;
    this.set(this.hour, this.look);
  }

  private instance(b: Batch, material: THREE.Material): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(b.geometry, material, b.items.length);
    const color = new THREE.Color();
    b.items.forEach((it, i) => {
      mesh.setMatrixAt(i, it.m);
      mesh.setColorAt(i, color.setHex(it.color));
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return mesh;
  }

  private addGround(): void {
    // 平地は粗く、山は細かく見えればよいので、1 枚の格子で済ませる。色は頂点に塗る。
    const size = 4400;
    const n = 220;
    const g = new THREE.PlaneGeometry(size, size, n, n).rotateX(-Math.PI / 2);
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const col = new THREE.Color();
    const fields = [0xb5a25c, 0x8f9a52, 0xa98f58, 0x7f8f4c, 0xc2b06c];
    for (let i = 0; i < pos.count; i += 1) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = groundHeight(x, z);
      pos.setY(i, y - 0.05);
      const q = Math.hypot(x, z);
      if (y > 3) col.setHex(0x4b6340).offsetHSL(0, 0, -0.03 + 0.06 * Math.sin(x * 0.02) * Math.sin(z * 0.027));
      else if (q < TOWN.radius * 1.02) col.setHex(0x857f76);
      else col.setHex(fields[Math.abs(Math.floor(x / 80) * 3 + Math.floor(z / 60) * 7) % fields.length] as number);
      col.toArray(colors, i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.computeVertexNormals();
    const ground = new THREE.Mesh(g, this.natural);
    ground.receiveShadow = true;
    this.group.add(ground);
    this.solids.push(ground);

    // 大通りと川
    const road = new THREE.Mesh(new THREE.PlaneGeometry(TOWN.avenue - 3.5, 400).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x77736c, roughness: 0.95 }));
    road.position.set(0, 0.02, 25);
    road.receiveShadow = true;
    this.group.add(road);
    this.solids.push(road);
    const strip: number[] = [];
    const index: number[] = [];
    let k = 0;
    for (let x = -1500; x <= 1500; x += 20) {
      strip.push(x, 0.12, riverZ(x) - RIVER_HALF_WIDTH, x, 0.12, riverZ(x) + RIVER_HALF_WIDTH);
      if (x < 1500) index.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
      k += 2;
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(strip, 3));
    rg.setIndex(index);
    rg.computeVertexNormals();
    this.river = new THREE.Mesh(rg, this.water);
    this.group.add(this.river);
  }

  set(hour: Hour, look: Look): void {
    this.hour = hour;
    this.look = look;
    const s: Sky = { ...HOURS[hour], ...(look === 'paper' ? PAPER[hour] : {}) };
    const { scene, renderer, sun, hemisphere } = this.view;
    const u = this.sky.material.uniforms;
    for (const key of ['zenith', 'mid', 'horizon', 'glow'] as const) (u[key]!.value as THREE.Color).setHex(s[key], THREE.LinearSRGBColorSpace);
    this.sunDir.set(...s.sunFrom).normalize();
    (u['sunDir']!.value as THREE.Vector3).copy(this.sunDir);
    u['glowAmount']!.value = s.glowAmount;
    u['stars']!.value = s.stars;
    scene.background = null;
    scene.fog = new THREE.FogExp2(s.horizon, look === 'silhouette' ? 0.0021 : s.fog);
    scene.environmentIntensity = s.env;
    renderer.toneMappingExposure = s.exposure;
    sun.color.setHex(s.sun);
    sun.intensity = s.sunPower;
    hemisphere.color.setHex(s.hemiSky);
    hemisphere.groundColor.setHex(s.hemiGround);
    hemisphere.intensity = s.hemi;
    this.rooftopLight.intensity = hour === 'night' ? 26 : hour === 'dusk' ? 7 : 0;
    this.ink.color.setHex(INK[hour]);

    for (const mesh of this.solids) {
      const own = (mesh.userData['own'] ??= { material: mesh.material, color: mesh instanceof THREE.InstancedMesh ? mesh.instanceColor : null }) as { material: THREE.Material; color: THREE.InstancedBufferAttribute | null };
      mesh.material = look === 'natural' ? own.material : look === 'silhouette' ? this.ink : this.paper;
      if (mesh instanceof THREE.InstancedMesh) mesh.instanceColor = look === 'natural' ? own.color : null;
    }
    // 材質を共有したまま instanceColor の有無が変わるので、シェーダーを作り直す
    for (const m of [this.ink, this.paper, this.naturalInstanced]) m.needsUpdate = true;
    if (this.river) {
      this.water.color.setHex(look === 'paper' ? 0xc9dbe0 : look === 'silhouette' ? s.mid : hour === 'day' ? 0x6d97ad : hour === 'dusk' ? 0xb07f86 : 0x22324f);
      this.water.roughness = look === 'natural' ? 0.12 : 1;
      this.water.metalness = look === 'natural' ? 0.55 : 0;
    }

    // 窓。昼は暗いガラス、夕方からは一部に灯がともる
    const color = new THREE.Color();
    const lights = [0xffc978, 0xffb55e, 0xffdf9e, 0xffe9c4, 0xff9f52];
    const glass = look === 'silhouette' ? INK[hour] : look === 'paper' ? (hour === 'night' ? 0x55617e : 0xc9bda9) : hour === 'day' ? 0x6f8794 : hour === 'dusk' ? 0x584a5c : 0x141c2e;
    const lit = look === 'silhouette' && hour !== 'day' ? s.lit * 1.25 : s.lit;
    this.windowSeeds.forEach((v, i) => {
      this.windows.setColorAt(i, color.setHex(v < lit ? (lights[Math.floor(v * 997) % lights.length] as number) : glass));
    });
    if (this.windows.instanceColor) this.windows.instanceColor.needsUpdate = true;
    this.lampGlow.visible = hour !== 'day';
    this.wires.visible = look !== 'paper';
    this.placeSun();
  }

  /** 毎コマ。視点の距離に合わせて、近くの面・影の範囲・建屋の見え隠れを切り替える。距離 [m] を返す。 */
  update(): number {
    const { camera, sky } = { camera: this.view.camera, sky: this.sky };
    const d = camera.position.length();
    const near = Math.min(1.5, Math.max(0.03, d * 0.012));
    if (Math.abs(near - camera.near) > 0.1 * camera.near) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }
    const floor = Math.abs(camera.position.x) < TOWN.hallX / 2 + 1 && Math.abs(camera.position.z) < TOWN.hallZ / 2 + 1 ? 0.25 : 2.5 - TOWN.hallHeight;
    if (camera.position.y < floor) camera.position.y = floor;
    sky.position.copy(camera.position);
    const far = d > 16;
    if (far !== this.far) {
      this.far = far;
      // 離れたら、機械を覆うアルミの建屋を見せる（近くでは中が見えるように外す）
      this.view.setOptions({ showBuilding: far, seeThrough: false, hideHousings: false, weathering: true, section: false });
      this.placeSun();
    }
    return d;
  }

  private placeSun(): void {
    const { sun } = this.view;
    const cam = sun.shadow.camera;
    const span = this.far ? 190 : 9;
    cam.left = -span;
    cam.right = span;
    cam.top = span;
    cam.bottom = -span;
    cam.near = 1;
    cam.far = this.far ? 900 : 60;
    // 低い日のままだと建物の影で屋上が沈むので、近くでは日を少し上げる
    const dir = this.sunDir.clone();
    if (!this.far && this.hour === 'dusk') dir.set(0.35, 0.42, -0.72).normalize();
    sun.position.copy(dir.multiplyScalar(this.far ? 420 : 25));
    sun.target.position.set(0, this.far ? -TOWN.hallHeight : 0, this.far ? 20 : 0);
    sun.shadow.normalBias = this.far ? 0.35 : 0.004;
    sun.shadow.bias = this.far ? -0.0006 : -0.0004;
    cam.updateProjectionMatrix();
  }
}

function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.15, 'rgba(255,255,255,.55)');
  grad.addColorStop(0.5, 'rgba(255,255,255,.1)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function skyMaterial(): THREE.ShaderMaterial {
  const color = (): { value: THREE.Color } => ({ value: new THREE.Color() });
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    uniforms: { zenith: color(), mid: color(), horizon: color(), glow: color(), sunDir: { value: new THREE.Vector3() }, glowAmount: { value: 0 }, stars: { value: 0 } },
    vertexShader: 'varying vec3 dir; void main(){ dir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    // 色は表示の値のまま混ぜる（トーンマッピングを通さない。霧の色も同じ扱いなので地平線でつながる）
    fragmentShader: `
      varying vec3 dir;
      uniform vec3 zenith, mid, horizon, glow, sunDir;
      uniform float glowAmount, stars;
      float hash(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
      void main(){
        vec3 d = normalize(dir);
        float h = max(d.y, 0.0);
        vec3 c = mix(horizon, mid, smoothstep(0.0, 0.24, h));
        c = mix(c, zenith, smoothstep(0.16, 0.75, h));
        float s = max(dot(d, normalize(sunDir)), 0.0);
        c = mix(c, glow, glowAmount * (0.55 * pow(s, 9.0) + 0.45 * pow(s, 90.0)) * smoothstep(-0.05, 0.05, d.y));
        c = mix(c, vec3(1.0, 0.95, 0.82), glowAmount * smoothstep(0.99965, 0.9998, s));
        vec3 g = d * 190.0;
        vec3 cell = floor(g);
        float star = step(0.9975, hash(cell)) * smoothstep(0.42, 0.1, length(fract(g) - 0.5));
        c += stars * star * smoothstep(0.08, 0.4, h) * (0.4 + 0.6 * hash(cell + 3.0));
        c += (hash(vec3(gl_FragCoord.xy, 1.0)) - 0.5) / 255.0;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
}

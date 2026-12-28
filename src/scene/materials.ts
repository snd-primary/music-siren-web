// 材質と手続きテクスチャ。外部の画像は使わず、ノイズから canvas に描く。
// 色は伊賀機の映像から拾った（白っぽく褪せた青緑の塗装、地金の固定カバー、灰色がかった吸気側、
// 灰みの黄土色の軸受台・カバー・ベース）。汚れは実物より控えめにしている（ADR 0041）。
import * as THREE from 'three';

type RGB = readonly [number, number, number];

const SIZE = 256;

function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x ^ 0x27d4eb2d, 0x165667b1) ^ Math.imul(y + 0x3c6ef372, 0x85ebca6b) ^ Math.imul(seed + 1, 0x9e3779b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 13;
  return (h >>> 0) / 0x100000000;
}

/** 継ぎ目なく並ぶ値ノイズ（0〜1）。cells は 1 辺のマス数。 */
function tileNoise(u: number, v: number, cells: number, seed: number): number {
  const x = u * cells;
  const y = v * cells;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const w = (i: number, j: number): number => hash2(((i % cells) + cells) % cells, ((j % cells) + cells) % cells, seed);
  const a = w(x0, y0) + (w(x0 + 1, y0) - w(x0, y0)) * sx;
  const b = w(x0, y0 + 1) + (w(x0 + 1, y0 + 1) - w(x0, y0 + 1)) * sx;
  return a + (b - a) * sy;
}

function fbm(u: number, v: number, cells: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let c = cells;
  for (let o = 0; o < octaves; o += 1) {
    sum += amp * tileNoise(u, v, c, seed + o * 17);
    norm += amp;
    amp *= 0.5;
    c *= 2;
  }
  return sum / norm;
}

const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const smooth = (lo: number, hi: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

interface Surface {
  readonly base: RGB;
  /** 大きなむら（汚れ・日焼け）の色と強さ。 */
  readonly grime?: { readonly color: RGB; readonly amount: number };
  /** 塗装のはげ（下地の色）と、はげる割合（0〜1）。 */
  readonly chips?: { readonly color: RGB; readonly amount: number };
  /** 錆の色と割合。 */
  readonly rust?: { readonly color: RGB; readonly amount: number };
  /** 細かい粒（鋳肌・コンクリート）の強さ。 */
  readonly grain?: number;
  readonly seed: number;
}

interface SurfaceTextures {
  readonly map: THREE.CanvasTexture;
  /** 緑 = 粗さ、青 = 金属らしさ（three.js の読み方）。 */
  readonly roughnessMap: THREE.CanvasTexture;
  readonly bumpMap: THREE.CanvasTexture;
}

function canvasTexture(data: Uint8ClampedArray, srgb: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D コンテキストを取れない');
  const img = ctx.createImageData(SIZE, SIZE);
  img.data.set(data);
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function surfaceTextures(s: Surface, roughness: number, chipRoughness: number): SurfaceTextures {
  const color = new Uint8ClampedArray(SIZE * SIZE * 4);
  const rough = new Uint8ClampedArray(SIZE * SIZE * 4);
  const bump = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let j = 0; j < SIZE; j += 1) {
    for (let i = 0; i < SIZE; i += 1) {
      const u = i / SIZE;
      const v = j / SIZE;
      const k = (j * SIZE + i) * 4;
      let c: RGB = s.base;
      let r = roughness;
      let h = 0.5;
      const fine = fbm(u, v, 32, s.seed + 5, 3);
      if (s.grime) {
        const g = fbm(u, v, 3, s.seed + 1, 4);
        c = mix(c, s.grime.color, smooth(0.35, 0.75, g) * s.grime.amount);
      }
      if (s.rust) {
        const g = fbm(u, v, 5, s.seed + 2, 5);
        const t = smooth(1 - s.rust.amount - 0.12, 1 - s.rust.amount + 0.08, g);
        c = mix(c, mix(s.rust.color, [s.rust.color[0] * 0.6, s.rust.color[1] * 0.5, s.rust.color[2] * 0.4], fine), t);
        r = r + (0.95 - r) * t;
        h += 0.2 * t * fine;
      }
      if (s.chips) {
        const g = fbm(u, v, 4, s.seed + 3, 5);
        const t = smooth(1 - s.chips.amount - 0.02, 1 - s.chips.amount + 0.02, g);
        c = mix(c, s.chips.color, t);
        r = r + (chipRoughness - r) * t;
        h -= 0.25 * t; // はげた所は塗膜の厚みだけ低い
      }
      const grain = s.grain ?? 0.15;
      const shade = 1 + (fine - 0.5) * grain;
      h += (fine - 0.5) * grain * 1.5;
      color[k] = c[0] * shade;
      color[k + 1] = c[1] * shade;
      color[k + 2] = c[2] * shade;
      color[k + 3] = 255;
      const rr = Math.min(1, Math.max(0, r + (fine - 0.5) * 0.25)) * 255;
      rough[k] = 255;
      rough[k + 1] = rr;
      rough[k + 2] = 255;
      rough[k + 3] = 255;
      const hh = Math.min(1, Math.max(0, h)) * 255;
      bump[k] = hh;
      bump[k + 1] = hh;
      bump[k + 2] = hh;
      bump[k + 3] = 255;
    }
  }
  return { map: canvasTexture(color, true), roughnessMap: canvasTexture(rough, false), bumpMap: canvasTexture(bump, false) };
}

interface MatOptions {
  readonly surface: Surface;
  readonly roughness: number;
  readonly metalness?: number;
  readonly chipRoughness?: number;
  readonly bumpScale?: number;
  readonly repeat?: number;
}

function textured(o: MatOptions): THREE.MeshStandardMaterial {
  const tex = surfaceTextures(o.surface, o.roughness, o.chipRoughness ?? o.roughness);
  for (const t of [tex.map, tex.roughnessMap, tex.bumpMap]) t.repeat.set(o.repeat ?? 1, o.repeat ?? 1);
  return new THREE.MeshStandardMaterial({
    map: tex.map,
    roughnessMap: tex.roughnessMap,
    roughness: 1,
    bumpMap: tex.bumpMap,
    bumpScale: o.bumpScale ?? 1.5,
    metalness: o.metalness ?? 0,
    side: THREE.DoubleSide,
  });
}

/** 錆・汚れの寄せ方（材質ごと）。docs/adr/0023-weathering.md */
interface Weather {
  /** 錆の色。 */
  readonly rust: number;
  /** 縁の色。省くと錆の色（塗装がはげて下地の出ている部品で変える）。 */
  readonly edgeColor?: number;
  /** 縁の錆の強さ。 */
  readonly edge: number;
  /** 部品の下側の錆と汚れの強さ。 */
  readonly low: number;
  /** 下を向いた面の暗さ。 */
  readonly under: number;
  /** 上を向いた面の埃の強さ。 */
  readonly dust: number;
}

const WEATHER_VERTEX_DECL = /* glsl */ `
attribute vec3 aPart;
attribute vec3 aHalf;
attribute float aRise;
varying vec3 vPart;
varying vec3 vHalf;
varying float vRise;
varying vec3 vWeatherPos;
varying float vWeatherNy;
`;

const WEATHER_VERTEX_MAIN = /* glsl */ `
vPart = aPart;
vHalf = aHalf;
vRise = aRise;
vWeatherPos = (modelMatrix * vec4(transformed, 1.0)).xyz * 1000.0;
vWeatherNy = normalize(mat3(modelMatrix) * objectNormal).y;
`;

const WEATHER_FRAGMENT_DECL = /* glsl */ `
uniform float uWeather;
uniform vec3 uWeatherRust;
uniform vec3 uWeatherEdge;
uniform vec3 uWeatherDust;
uniform vec4 uWeatherAmount;
varying vec3 vPart;
varying vec3 vHalf;
varying float vRise;
varying vec3 vWeatherPos;
varying float vWeatherNy;
float weatherRust = 0.0;
float weatherHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float weatherNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(weatherHash(i), weatherHash(i + vec3(1, 0, 0)), f.x), mix(weatherHash(i + vec3(0, 1, 0)), weatherHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(weatherHash(i + vec3(0, 0, 1)), weatherHash(i + vec3(1, 0, 1)), f.x), mix(weatherHash(i + vec3(0, 1, 1)), weatherHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
`;

// 縁：部品の外接直方体の中で、この面の上でいちばん近い稜までの距離（3 つの距離のうち 2 番目に小さいもの）。
// 下側：部品の下端からの高さ。縦に長いノイズで、垂れた筋にする。小さな部品（ボルトなど）には掛けない。
const WEATHER_FRAGMENT_MAIN = /* glsl */ `
{
  float ny = gl_FrontFacing ? vWeatherNy : -vWeatherNy;
  vec3 wd = (1.0 - abs(vPart)) * vHalf;
  float wmin = min(wd.x, min(wd.y, wd.z));
  float wmax = max(wd.x, max(wd.y, wd.z));
  float wmid = wd.x + wd.y + wd.z - wmin - wmax;
  float sizeK = smoothstep(15.0, 40.0, max(vHalf.x, max(vHalf.y, vHalf.z)));
  float n1 = weatherNoise(vWeatherPos * 0.035);
  float n2 = weatherNoise(vWeatherPos * vec3(0.22, 0.018, 0.22));
  float n3 = weatherNoise(vWeatherPos * 0.13);
  float edge = (1.0 - smoothstep(0.0, 3.0 + 16.0 * n1 * n1, wmid)) * sizeK;
  float low = (1.0 - smoothstep(0.0, 18.0 + 90.0 * n2 * n2, vRise)) * sizeK;
  float under = smoothstep(0.2, 0.9, -ny);
  float up = smoothstep(0.75, 1.0, ny);
  float edgeRust = uWeatherAmount.x * edge * (0.35 + 1.0 * n3);
  float lowRust = uWeatherAmount.y * low * (0.25 + 0.9 * n3);
  weatherRust = uWeather * clamp(edgeRust + lowRust, 0.0, 1.0);
  vec3 rustColor = mix(uWeatherRust, uWeatherEdge, edgeRust / max(edgeRust + lowRust, 1e-4));
  float grime = uWeather * clamp(uWeatherAmount.z * under + 0.45 * uWeatherAmount.y * low, 0.0, 1.0);
  float dust = uWeather * uWeatherAmount.w * up * (0.35 + 0.65 * n1);
  vec3 wc = diffuseColor.rgb;
  wc = mix(wc, rustColor * (0.65 + 0.6 * n3), weatherRust);
  wc *= 1.0 - 0.5 * grime;
  wc = mix(wc, uWeatherDust, dust);
  diffuseColor.rgb = wc;
}
`;

/**
 * 材質に、錆・汚れを部品の縁と下側に寄せる処理を足す（シェーダーに差し込む）。
 * 動かない部品の材質にだけ使う（向きと高さを空間に固定して見るので、回る部品に使うと汚れが流れて見える）。
 */
function weather(mat: THREE.MeshStandardMaterial, w: Weather, strength: { value: number }): THREE.MeshStandardMaterial {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWeather = strength;
    shader.uniforms.uWeatherRust = { value: new THREE.Color(w.rust) };
    shader.uniforms.uWeatherEdge = { value: new THREE.Color(w.edgeColor ?? w.rust) };
    shader.uniforms.uWeatherDust = { value: new THREE.Color(0xb4ad9e) };
    shader.uniforms.uWeatherAmount = { value: new THREE.Vector4(w.edge, w.low, w.under, w.dust) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${WEATHER_VERTEX_DECL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${WEATHER_VERTEX_MAIN}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${WEATHER_FRAGMENT_DECL}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${WEATHER_FRAGMENT_MAIN}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.96, weatherRust);');
  };
  mat.customProgramCacheKey = () => 'weather';
  return mat;
}

function plain(color: number, roughness: number, metalness: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, side: THREE.DoubleSide });
}

export interface Materials {
  /** 開閉カバー（青緑の塗装）。 */
  readonly paint: THREE.MeshStandardMaterial;
  /** 固定カバー（地金）。 */
  readonly bare: THREE.MeshStandardMaterial;
  /** 固定カバーの吸気側の環（ベージュ）。 */
  readonly shroud: THREE.MeshStandardMaterial;
  /** 羽根車。 */
  readonly impeller: THREE.MeshStandardMaterial;
  /** 羽根車のボス（錆止めの赤）。 */
  readonly hub: THREE.MeshStandardMaterial;
  /** 軸・ボルト・ピン。 */
  readonly steel: THREE.MeshStandardMaterial;
  /** 黒皮の鋼（レバー・金具）。 */
  readonly iron: THREE.MeshStandardMaterial;
  /** 軸受台・軸筒（錆色の鋳物）。 */
  readonly cast: THREE.MeshStandardMaterial;
  /** ベース。 */
  readonly base: THREE.MeshStandardMaterial;
  /** マグネットカバー・ブレーキカバー（錆びた鋼板）。 */
  readonly box: THREE.MeshStandardMaterial;
  /** 歯車箱（鋳物）。 */
  readonly gearCase: THREE.MeshStandardMaterial;
  readonly motor: THREE.MeshStandardMaterial;
  readonly coil: THREE.MeshStandardMaterial;
  readonly core: THREE.MeshStandardMaterial;
  readonly brass: THREE.MeshStandardMaterial;
  readonly spring: THREE.MeshStandardMaterial;
  readonly gear: THREE.MeshStandardMaterial;
  readonly lining: THREE.MeshStandardMaterial;
  readonly floor: THREE.MeshStandardMaterial;
  readonly louver: THREE.MeshStandardMaterial;
  /** 音曲カム装置：取付板（木）、プレート（塗装した鋼板）、絶縁の台（ベークライト）、カムドラム。 */
  readonly wood: THREE.MeshStandardMaterial;
  readonly plate: THREE.MeshStandardMaterial;
  readonly bakelite: THREE.MeshStandardMaterial;
  readonly drum: THREE.MeshStandardMaterial;
  /** 電線管とプルボックス（亜鉛めっきの鋼管）。 */
  readonly conduit: THREE.MeshStandardMaterial;
  /** カップリング（電動機と同じ塗装。回るので、錆・汚れの寄せは掛けない）。 */
  readonly coupling: THREE.MeshStandardMaterial;
  /** 錆・汚れの寄せの強さ（0 で掛けない、1 で既定）。 */
  readonly weather: { value: number };
  /** 「カバーを透かす」で半透明にする材質（サイレン本体の殻）。 */
  readonly shells: readonly THREE.MeshStandardMaterial[];
  /** 断面表示で切る材質（サイレン本体・軸受・箱。レバーやマグネット、軸、歯車は切らずに残す）。 */
  readonly sectioned: readonly THREE.MeshStandardMaterial[];
}

export function createMaterials(): Materials {
  const paint = textured({
    surface: {
      base: [144, 162, 159],
      grime: { color: [168, 176, 172], amount: 0.7 },
      chips: { color: [197, 194, 191], amount: 0.2 },
      rust: { color: [152, 137, 122], amount: 0.04 },
      grain: 0.1,
      seed: 11,
    },
    roughness: 0.62,
    chipRoughness: 0.5,
    bumpScale: 2,
    repeat: 1,
  });
  const bare = textured({
    surface: { base: [190, 183, 181], grime: { color: [168, 162, 158], amount: 0.6 }, rust: { color: [160, 143, 132], amount: 0.06 }, grain: 0.18, seed: 23 },
    roughness: 0.55,
    metalness: 0.35,
    bumpScale: 1,
  });
  const shroud = textured({
    surface: { base: [174, 169, 155], grime: { color: [159, 153, 141], amount: 0.5 }, grain: 0.08, seed: 31 },
    roughness: 0.7,
    bumpScale: 0.8,
  });
  const impeller = textured({
    surface: { base: [96, 98, 96], grime: { color: [70, 66, 60], amount: 0.6 }, rust: { color: [110, 70, 50], amount: 0.12 }, grain: 0.2, seed: 41 },
    roughness: 0.6,
    metalness: 0.5,
  });
  const hub = textured({
    surface: { base: [146, 120, 109], grime: { color: [130, 114, 106], amount: 0.6 }, chips: { color: [116, 108, 103], amount: 0.1 }, grain: 0.2, seed: 53 },
    roughness: 0.75,
  });
  const cast = textured({
    surface: {
      base: [154, 146, 129],
      grime: { color: [146, 154, 141], amount: 0.65 },
      rust: { color: [143, 121, 101], amount: 0.2 },
      chips: { color: [155, 173, 164], amount: 0.2 },
      grain: 0.2,
      seed: 61,
    },
    roughness: 0.88,
    bumpScale: 3,
  });
  const base = textured({
    surface: {
      base: [156, 149, 134],
      grime: { color: [168, 165, 150], amount: 0.7 },
      rust: { color: [150, 132, 111], amount: 0.18 },
      chips: { color: [146, 164, 156], amount: 0.2 },
      grain: 0.18,
      seed: 71,
    },
    roughness: 0.92,
    bumpScale: 3,
    repeat: 1,
  });
  const box = textured({
    surface: { base: [144, 135, 118], grime: { color: [146, 151, 138], amount: 0.5 }, rust: { color: [140, 120, 101], amount: 0.22 }, grain: 0.14, seed: 83 },
    roughness: 0.85,
    bumpScale: 2,
  });
  const gearCase = textured({
    surface: { base: [156, 152, 141], grime: { color: [166, 163, 152], amount: 0.7 }, rust: { color: [153, 140, 121], amount: 0.12 }, grain: 0.22, seed: 97 },
    roughness: 0.95,
    bumpScale: 4,
    repeat: 1,
  });
  const motor = textured({
    surface: { base: [162, 160, 150], grime: { color: [146, 144, 135], amount: 0.6 }, chips: { color: [131, 129, 123], amount: 0.05 }, grain: 0.15, seed: 101 },
    roughness: 0.7,
    metalness: 0.1,
    bumpScale: 1.5,
    repeat: 2,
  });
  const floor = textured({
    surface: { base: [140, 138, 132], grime: { color: [118, 116, 110], amount: 0.5 }, grain: 0.35, seed: 113 },
    roughness: 0.96,
    bumpScale: 0.004,
    repeat: 8,
  });
  // 錆・汚れを縁と下側に寄せる（動かない部品だけ）。カップリングは回るので、掛ける前の電動機の材質を写して使う。
  const coupling = motor.clone();
  const strength = { value: 1 };
  weather(paint, { rust: 0x938376, edgeColor: 0xcdc8c2, edge: 0.7, low: 0.2, under: 0.3, dust: 0.25 }, strength);
  weather(cast, { rust: 0x85705d, edge: 0.45, low: 0.45, under: 0.4, dust: 0.25 }, strength);
  weather(base, { rust: 0x947b63, edge: 0.45, low: 0.5, under: 0.4, dust: 0.3 }, strength);
  weather(box, { rust: 0x856f5b, edge: 0.45, low: 0.4, under: 0.4, dust: 0.2 }, strength);
  weather(gearCase, { rust: 0x907c66, edge: 0.3, low: 0.4, under: 0.4, dust: 0.3 }, strength);
  weather(motor, { rust: 0x907c66, edge: 0.25, low: 0.25, under: 0.4, dust: 0.35 }, strength);
  const louver = plain(0xb9bfc2, 0.5, 0.6);
  const steel = plain(0xa29e96, 0.5, 0.6);
  const iron = plain(0x5e5850, 0.72, 0.3);
  const coil = plain(0x6a3324, 0.6, 0.1);
  const core = plain(0x4a4a4c, 0.55, 0.5);
  const brass = plain(0x9c8a5c, 0.55, 0.7);
  const spring = plain(0x8a8a8c, 0.45, 0.6);
  const gear = plain(0x9a958c, 0.45, 0.65);
  const lining = plain(0x2e2a26, 0.95, 0);
  const wood = plain(0x8c6b45, 0.85, 0);
  const plate = plain(0x7d8580, 0.6, 0.3);
  const bakelite = plain(0x3a2a22, 0.5, 0);
  const drum = plain(0x8f8b84, 0.4, 0.7);
  const conduit = plain(0x8f9692, 0.55, 0.55);

  const shells = [paint, bare, shroud];
  const sectioned = [paint, bare, shroud, impeller, hub, cast, box, gearCase, motor, coupling];
  return { paint, bare, shroud, impeller, hub, steel, iron, cast, base, box, gearCase, motor, coil, core, brass, spring, gear, lining, floor, louver, wood, plate, bakelite, drum, conduit, coupling, weather: strength, shells, sectioned };
}

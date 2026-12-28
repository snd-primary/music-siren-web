// 公開用のページ。さびれた街の公園に立って、日が暮れていくあいだ、屋上のサイレンが鳴らす「家路」を聴く。
// 機構モデル（mechanism/）を進めて音と 3D に渡すのは、検証用のページ（playground/）と同じ。
import './stage.css';
import page from './page.html?raw';
import * as THREE from 'three';
import { AudioEngine } from '../audio/engine';
import { Pacer } from '../audio/pacer';
import { DEFAULT_DISTANCE, REFERENCE_DISTANCE_M } from '../audio/distance';
import { LYRICS, layoutLine, lineAt } from '../lyrics/lyrics';
import { AUTO_IDLE, DEFAULT_AUTO_PARAMS, skipLeadIn, startAuto, stepAutoplay, stopAuto, type AutoState } from '../mechanism/autoplay';
import { compileSong } from '../mechanism/cam';
import { buildMachine } from '../mechanism/machine';
import { nominalMotorRps } from '../mechanism/pitch';
import { DEFAULT_MACHINE_PARAMS, initialMachineState, snapToSteady, stepMachine, type MachineInput, type MachineState } from '../mechanism/simulation';
import { IGA_8 } from '../presets/iga-8';
import { SirenScene } from '../scene/scene';
import { IEJI_IGA } from '../songs/ieji';
import { STAND, Street } from '../street/street';

const root = document.createElement('div');
root.innerHTML = page;
document.body.append(root);
const $ = <T extends HTMLElement>(sel: string): T => {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`見つからない: ${sel}`);
  return el;
};
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

const params = DEFAULT_MACHINE_PARAMS;
const machine = buildMachine(IGA_8);
const nominalRps = nominalMotorRps({ supplyHz: params.drive.supplyHz, poles: params.drive.poles, slip: 0 });
const song = IEJI_IGA;
const programme = compileSong(song, machine);
const lines = LYRICS.find((l) => l.songId === song.id)!.lines.map(layoutLine);
let state: MachineState = initialMachineState(machine, params);
let input: MachineInput = { power: false, brake: false, keys: machine.sirens.map(() => false) };
let auto: AutoState = AUTO_IDLE;
let engine: AudioEngine | null = null;

const view = new SirenScene($<HTMLCanvasElement>('#view'));
view.setMachine(machine);
const { camera, controls } = view;
const NEAR_EYE = { p: camera.position.clone(), t: controls.target.clone() };
const street = new Street(view);
controls.enabled = false;
controls.enableDamping = false;
controls.maxDistance = Infinity;
controls.minPolarAngle = 0;
controls.maxPolarAngle = Math.PI;

// ---- 時刻 ----
// 曲の頭で日没直後、曲の終わりで青い時間。惰性で止まるあいだも、そのあとも暮れ続けて、夜になる。
const DUSK_AT_END = 0.4;
const NIGHT_AFTER_SEC = 100;
let hour = 0;

function advanceHour(dt: number): void {
  if (auto.phase === 'playing') hour = Math.max(hour, DUSK_AT_END * Math.min(1, auto.t / programme.durationSec));
  else if (played && hour < 1) hour = Math.min(1, hour + ((1 - DUSK_AT_END) * dt) / NIGHT_AFTER_SEC);
  street.setTime(hour);
}
let played = false;

// ---- 視点 ----
type Place = 'park' | 'roof';
let place: Place = 'park';
let walk = 0;
let clock = 0;
const lookAt = { yaw: 0, pitch: 0, toYaw: 0, toPitch: 0 };
const veil = $('#veil');
let cut: ReturnType<typeof setTimeout> | undefined;

function setPlace(to: Place): void {
  place = to;
  walk = 0;
  lookAt.toYaw = lookAt.toPitch = lookAt.yaw = lookAt.pitch = 0;
  street.setIndoors(to === 'roof');
  // 屋上では、小屋の中に立っていることにして、手前の壁を描かない
  view.setOptions({ showBuilding: to === 'park', seeThrough: false, hideHousings: false, weathering: to === 'park', section: false });
}

/** 暗転して場所を移る。 */
function cutTo(to: Place, during: () => void = () => {}): void {
  clearTimeout(cut);
  veil.classList.add('on');
  cut = setTimeout(() => {
    during();
    setPlace(to);
    veil.classList.remove('on');
  }, 1100);
}

function updateCamera(dt: number): void {
  clock += dt;
  const ease = 1 - Math.exp(-dt * 4);
  lookAt.yaw += (lookAt.toYaw - lookAt.yaw) * ease;
  lookAt.pitch += (lookAt.toPitch - lookAt.pitch) * ease;
  if (place === 'roof') {
    walk += dt;
    const off = NEAR_EYE.p.clone().sub(NEAR_EYE.t).multiplyScalar(1.12).applyAxisAngle(new THREE.Vector3(0, 1, 0), (calm ? 0 : 0.014 * walk) - lookAt.yaw);
    camera.position.copy(NEAR_EYE.t).add(off);
    controls.target.copy(NEAR_EYE.t);
    setFov(38);
    return;
  }
  // 演奏のあいだだけ、ごくゆっくり前へ出る
  if (auto.phase === 'playing' && !calm) walk = 0.6 * Math.min(1, auto.t / programme.durationSec) ** 1.2;
  // 縦長の画面では、木と遊具が入るまで下がる
  const tall = camera.aspect < 1;
  const breath = calm ? 0 : 1;
  camera.position.set(STAND.x + 0.05 * breath * Math.sin(clock * 0.31), STAND.y + 0.018 * breath * Math.sin(clock * 0.9), STAND.z + walk - (tall ? 10 : 0));
  const up = (tall ? 0.12 : 0.085) + lookAt.pitch + 0.003 * breath * Math.sin(clock * 0.23);
  const yaw = (tall ? -0.02 : 0) + lookAt.yaw;
  controls.target.set(camera.position.x + Math.sin(yaw) * Math.cos(up) * 30, camera.position.y + Math.sin(up) * 30, camera.position.z + Math.cos(yaw) * Math.cos(up) * 30);
  setFov((tall ? 58 : 34) - 0.9 * walk);
}

function setFov(fov: number): void {
  if (camera.fov === fov) return;
  camera.fov = fov;
  camera.updateProjectionMatrix();
}

// 立ち止まったまま、あたりを見回す
const canvas = view.renderer.domElement;
canvas.addEventListener('pointerdown', (e) => canvas.setPointerCapture(e.pointerId));
canvas.addEventListener('pointermove', (e) => {
  if (!canvas.hasPointerCapture(e.pointerId)) return;
  const k = 1.1 / Math.min(innerWidth, innerHeight);
  lookAt.toYaw = THREE.MathUtils.clamp(lookAt.toYaw + e.movementX * k, -0.75, 0.75);
  lookAt.toPitch = THREE.MathUtils.clamp(lookAt.toPitch + e.movementY * k, -0.3, 0.4);
});

// ---- 歌詞 ----
// 歌われた字から、静かに現れる。行が変わると、前の行は薄れて消える。
const lyricBox = $('#lyrics');
let shown = -1;
let units: HTMLElement[] = [];

function showLine(index: number): void {
  shown = index;
  units = [];
  for (const old of lyricBox.children) {
    old.classList.add('out');
    setTimeout(() => old.remove(), 2600);
  }
  const line = lines[index];
  if (!line) return;
  const el = document.createElement('p');
  units = line.units.map((u) => {
    const span = document.createElement('span');
    span.textContent = u.text;
    el.append(span);
    return span;
  });
  lyricBox.append(el);
}

function updateLyrics(beat: number): void {
  let at = lineAt(lines, beat);
  if (at === lines.length - 1 && beat > lines[at]!.end + 2) at = lines.length;
  if (at !== shown && at >= 0) showLine(at);
  lines[at]?.units.forEach((u, i) => {
    if (beat >= u.moras[0]![0]) units[i]!.classList.add('on');
  });
}

// ---- 運転 ----
const playButton = $<HTMLButtonElement>('#play');
const skipButton = $<HTMLButtonElement>('#skip');
const statusText = $('#status');
const volume = $<HTMLInputElement>('#volume');
const running = (): boolean => auto.phase === 'starting' || auto.phase === 'playing';

async function ensureAudio(): Promise<void> {
  if (!engine) {
    engine = await AudioEngine.create(() => frozen || pacer.audioTick(performance.now()));
    engine.setMachine(machine, nominalRps);
    engine.setVolume(Number(volume.value) / 100);
    engine.addWind(0.086); // 公園でのサイレンとの釣り合い（0037、0039）
  }
  await engine.resume();
}

async function togglePlay(): Promise<void> {
  if (running()) {
    auto = stopAuto();
    showLine(-1);
    if (place === 'roof') cutTo('park');
    return;
  }
  try {
    await ensureAudio();
  } catch (e) {
    statusText.textContent = 'この環境では音を出せませんでした';
    console.error(e);
    return;
  }
  auto = startAuto();
  cutTo('roof', () => {
    hour = 0;
    played = false;
  });
}

let heard = 0;
/** 立っている所からの距離を、聴く距離にする。 */
function updateDistance(): void {
  const m = Math.max(REFERENCE_DISTANCE_M, camera.position.length());
  if (!engine || Math.abs(m - heard) < 0.08 * heard) return;
  heard = m;
  engine.setDistanceParams({ ...DEFAULT_DISTANCE, distanceM: m });
}

/** 公園へ移るのは、曲の始まる少し前。 */
const BACK_TO_PARK = DEFAULT_AUTO_PARAMS.leadInSec - 4;

function advance(dt: number): void {
  const before = auto;
  if (auto.phase !== 'idle') {
    const r = stepAutoplay(auto, programme, machine.sirens.length, DEFAULT_AUTO_PARAMS, dt, state.drive.rps === 0);
    auto = r.state;
    input = r.input;
  }
  const sub = Math.max(1, Math.ceil(dt / 0.002));
  for (let i = 0; i < sub; i += 1) state = stepMachine(machine, state, input, params, dt / sub);
  if (auto.phase === 'starting' && before.phase === 'starting' && before.t < BACK_TO_PARK && auto.t >= BACK_TO_PARK) cutTo('park');
  if (auto.phase === 'playing') played = true;
  // 最後の行は、音が下がり始めてもしばらく残す
  if (before.phase === 'playing' && auto.phase === 'stopping') setTimeout(() => !running() && showLine(-1), 4000);
  advanceHour(dt);
}

function updateStatus(): void {
  const text = running() ? '止める' : played ? 'もう一度聴く' : '聴く';
  if (playButton.textContent !== text) playButton.textContent = text;
  skipButton.hidden = auto.phase !== 'starting' || auto.t > BACK_TO_PARK;
  document.body.classList.toggle('playing', auto.phase !== 'idle');
}

let frozen = false;
/** 機構と視点を dt 秒進めて、音に渡す。描画はしない（タブが隠れていても呼ばれる）。 */
function step(dt: number): void {
  advance(dt);
  updateCamera(dt);
  engine?.update(state);
  updateDistance();
}
function paint(dt: number): void {
  view.update(state);
  street.lamp = Math.min(1, state.drive.rps / nominalRps) ** 0.5;
  street.update(dt);
  view.render();
  if (auto.phase === 'playing') updateLyrics((auto.t * song.bpm) / 60);
  updateStatus();
}
const pacer = new Pacer(step, () => document.hidden, performance.now());
function frame(now: number): void {
  if (!frozen) paint(pacer.frame(now));
  requestAnimationFrame(frame);
}

playButton.addEventListener('click', () => void togglePlay());
skipButton.addEventListener('click', () => {
  state = snapToSteady(state, params);
  auto = skipLeadIn(auto);
  cutTo('park');
});
volume.addEventListener('input', () => engine?.setVolume(Number(volume.value) / 100));
const about = $<HTMLDialogElement>('#about');
$('#about-open').addEventListener('click', () => about.showModal());
$('#about-close').addEventListener('click', () => about.close());
window.addEventListener('resize', () => view.resize());

// 粒子。静止した絵が、写真のようにわずかに息をする
{
  const c = document.createElement('canvas');
  c.width = c.height = 180;
  const g = c.getContext('2d')!;
  const img = g.createImageData(180, 180);
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.random() * 255;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  $('#grain').style.backgroundImage = `url(${c.toDataURL()})`;
}

if (import.meta.env.DEV) {
  // 開発時の確認用：時計を止めて、好きな時刻の画面を描く
  Object.assign(window, {
    __stage: {
      still(o: { place?: Place; hour?: number; sec?: number; yaw?: number; pitch?: number; at?: [number, number, number] }): void {
        frozen = true;
        auto = AUTO_IDLE;
        played = false;
        setPlace(o.place ?? 'park');
        state = snapToSteady(state, params);
        hour = 0;
        if (o.sec !== undefined) {
          auto = { phase: 'playing', t: Math.max(0, o.sec - 3) };
          for (let i = 0; i < 30; i += 1) {
            advance(0.1);
            updateLyrics((auto.t * song.bpm) / 60);
          }
        }
        if (o.hour !== undefined) {
          auto = AUTO_IDLE;
          hour = o.hour;
        }
        lookAt.yaw = lookAt.toYaw = o.yaw ?? 0;
        lookAt.pitch = lookAt.toPitch = o.pitch ?? 0;
        street.lamp = Math.min(1, state.drive.rps / nominalRps);
        street.update(6);
        step(0.001);
        paint(0.001);
        if (o.at) {
          const d = controls.target.clone().sub(camera.position);
          camera.position.set(...o.at);
          controls.target.copy(camera.position).add(d);
          view.render();
        }
      },
    },
  });
}

setPlace('park');
requestAnimationFrame((t) => {
  frame(t);
  veil.classList.remove('on');
});

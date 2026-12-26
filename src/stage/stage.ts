// 公開用のページ。曲を選んで鳴らすと、屋上の機械が回り始め、街へ離れながら歌詞と一緒に聴ける。
// 機構モデル（mechanism/）を進めて音と 3D に渡すのは、検証用のページ（playground/）と同じ。
import './stage.css';
import page from './page.html?raw';
import * as THREE from 'three';
import { AudioEngine } from '../audio/engine';
import { DEFAULT_DISTANCE, REFERENCE_DISTANCE_M } from '../audio/distance';
import { LYRICS, layoutLine, lineAt, unitProgress, type LyricLine } from '../lyrics/lyrics';
import { AUTO_IDLE, DEFAULT_AUTO_PARAMS, skipLeadIn, startAuto, stepAutoplay, stopAuto, type AutoState } from '../mechanism/autoplay';
import { compileSong, type CamProgram } from '../mechanism/cam';
import { buildMachine } from '../mechanism/machine';
import { nominalMotorRps } from '../mechanism/pitch';
import { DEFAULT_MACHINE_PARAMS, initialMachineState, snapToSteady, stepMachine, type MachineInput, type MachineState } from '../mechanism/simulation';
import { IGA_8 } from '../presets/iga-8';
import { SirenScene } from '../scene/scene';
import { SONGS, type Song } from '../songs';
import { Town, type Hour, type Look } from '../town/town';

const root = document.createElement('div');
root.innerHTML = page;
document.body.append(root);
const $ = <T extends HTMLElement>(sel: string): T => {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`見つからない: ${sel}`);
  return el;
};

type LyricStyle = 'subtitle' | 'vertical' | 'sky';
type Shot = 'machine' | 'roof' | 'town';

/** 曲ごとの時刻。家路と子守唄は伊賀機で鳴っている時刻、ふるさとの昼は演出。 */
const PROGRAMME: readonly { id: string; label: string; when: string; hour: Hour }[] = [
  { id: 'ieji', label: '家路', when: '夕方6時', hour: 'dusk' },
  { id: 'furusato', label: 'ふるさと', when: '昼', hour: 'day' },
  { id: 'brahms-lullaby', label: '子守唄', when: '夜10時', hour: 'night' },
];
const LYRIC_STYLES: readonly (readonly [LyricStyle, string])[] = [['subtitle', '字幕'], ['vertical', '縦書き'], ['sky', '空に昇る']];
const LOOKS: readonly (readonly [Look, string])[] = [['natural', '城下町'], ['silhouette', '影絵'], ['paper', '紙の模型']];
const SHOTS: readonly (readonly [Shot | 'auto', string])[] = [['auto', 'おまかせ'], ['machine', '機械'], ['roof', '屋上'], ['town', '街']];
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

const params = DEFAULT_MACHINE_PARAMS;
const machine = buildMachine(IGA_8);
const nominalRps = nominalMotorRps({ supplyHz: params.drive.supplyHz, poles: params.drive.poles, slip: 0 });
let state: MachineState = initialMachineState(machine, params);
let input: MachineInput = { power: false, brake: false, keys: machine.sirens.map(() => false) };
let auto: AutoState = AUTO_IDLE;
let engine: AudioEngine | null = null;
let current = PROGRAMME[0]!;
let song: Song = SONGS.find((s) => s.id === current.id)!;
let programme: CamProgram = compileSong(song, machine);
let lines: LyricLine[] = [];
let lang = 'ja';
let style: LyricStyle = 'subtitle';
let look: Look = 'natural';

const view = new SirenScene($<HTMLCanvasElement>('#view'));
view.setMachine(machine);
const town = new Town(view);
view.controls.enablePan = false;

// ---- 切り替えのボタン ----
function choice<T extends string>(box: HTMLElement, items: readonly (readonly [T, string])[], first: T, onPick: (v: T) => void): (v: T) => void {
  const buttons = items.map(([value, html]) => {
    const b = document.createElement('button');
    b.innerHTML = html;
    b.addEventListener('click', () => {
      mark(value);
      onPick(value);
    });
    box.append(b);
    return b;
  });
  const mark = (v: T): void => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(items[i]![0] === v)));
  mark(first);
  return mark;
}

// ---- 歌詞 ----
const lyricBox = $('#lyrics');
let shown = -1;
let lineEls: { el: HTMLElement; line: LyricLine; units: HTMLElement[]; index: number }[] = [];

function clearLyrics(): void {
  lyricBox.replaceChildren();
  lineEls = [];
  shown = -1;
}

function showLine(index: number): void {
  const line = lines[index];
  for (const old of lineEls) {
    const back = index - old.index;
    old.el.style.setProperty('--back', String(back));
    old.el.classList.add('old');
    if (style !== 'vertical' || back > 2 || !line) {
      old.el.classList.add('out');
      setTimeout(() => old.el.remove(), 1900);
    }
  }
  lineEls = lineEls.filter((l) => !l.el.classList.contains('out'));
  shown = index;
  if (!line) return;
  const el = document.createElement('div');
  el.className = `line in ${lang}`;
  el.lang = lang;
  const units = line.units.map((u) => {
    const span = document.createElement('span');
    span.className = 'unit';
    span.textContent = u.text;
    span.dataset['t'] = u.text;
    el.append(span);
    return span;
  });
  if (line.gloss) {
    const g = document.createElement('div');
    g.className = 'gloss';
    g.lang = 'ja';
    g.textContent = line.gloss;
    el.append(g);
  }
  lyricBox.append(el);
  lineEls.push({ el, line, units, index });
  void el.offsetWidth;
  el.classList.remove('in');
}

const origin = new THREE.Vector3();
/** サイレンが画面のどこに見えるか [px]。後ろにあるときは画面の下。 */
function sirenOnScreen(): [number, number] {
  origin.set(0, 0.6, 0).project(view.camera);
  if (origin.z > 1) return [innerWidth / 2, innerHeight];
  return [((origin.x + 1) / 2) * innerWidth, ((1 - origin.y) / 2) * innerHeight];
}

function updateLyrics(beat: number): void {
  let at = lineAt(lines, beat);
  if (at >= 0 && beat > lines[at]!.end + 2 && (lines[at + 1] === undefined)) at = lines.length;
  if (at !== shown && at >= 0) showLine(at);
  for (const { line, units } of lineEls) {
    line.units.forEach((u, i) => {
      const el = units[i]!;
      el.style.setProperty('--p', unitProgress(u, beat).toFixed(3));
      if (beat >= u.moras[0]![0] && !el.classList.contains('on')) {
        if (style === 'sky') {
          const r = el.getBoundingClientRect();
          const [x, y] = sirenOnScreen();
          el.style.setProperty('--dx', `${x - r.left - r.width / 2}px`);
          el.style.setProperty('--dy', `${y - r.top - r.height / 2}px`);
        }
        el.classList.add('on');
      }
    });
  }
}

// ---- 視点 ----
const v3 = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
const POSES: Record<Shot, { p: THREE.Vector3; t: THREE.Vector3 }> = {
  machine: { p: view.camera.position.clone(), t: view.controls.target.clone() },
  roof: { p: v3(4.6, 2.5, -8), t: v3(-1.2, 1.3, 1) },
  town: { p: v3(46, 15, -104), t: v3(-20, 7, 40) },
};
let shotMode: Shot | 'auto' = 'auto';
let shot: Shot = 'town';
let drift = 0;
let held = false;
let flight: { p0: THREE.Vector3; t0: THREE.Vector3; t: number; dur: number } | null = null;

/** いまの視点の行き先。街ではゆっくり回り込む。 */
function goal(): { p: THREE.Vector3; t: THREE.Vector3 } {
  const g = POSES[shot];
  const amount = shot === 'town' ? 0.42 : shot === 'roof' ? 0.5 : 0.12;
  const a = calm ? 0 : amount * Math.sin(drift * (shot === 'town' ? 0.035 : 0.06));
  const off = g.p.clone().sub(g.t).applyAxisAngle(v3(0, 1, 0), a);
  // 縦長の画面では引く
  if (shot !== 'machine' && view.camera.aspect < 1) off.multiplyScalar(1.25);
  return { p: g.t.clone().add(off), t: g.t };
}

function fly(to: Shot, dur: number): void {
  shot = to;
  drift = 0;
  held = false;
  flight = { p0: view.camera.position.clone(), t0: view.controls.target.clone(), t: 0, dur: calm ? 0.01 : dur };
}

function updateCamera(dt: number): void {
  if (held) return;
  drift += dt;
  const g = goal();
  if (!flight) {
    view.camera.position.copy(g.p);
    view.controls.target.copy(g.t);
    return;
  }
  flight.t += dt;
  const u = Math.min(1, flight.t / flight.dur);
  const e = u * u * u * (u * (u * 6 - 15) + 10);
  // 距離は対数で進める（近くではゆっくり、遠くでは速く）。屋上のふちをまたぐので、途中は少し持ち上げる
  const from = flight.p0.length();
  const to = g.p.length();
  const p = flight.p0.clone().normalize().lerp(g.p.clone().normalize(), e).normalize().multiplyScalar(from * (to / from) ** e);
  p.y += 5 * Math.sin(Math.PI * e) * Math.min(1, Math.max(from, to) / 40);
  view.camera.position.copy(p);
  view.controls.target.lerpVectors(flight.t0, g.t, 1 - (1 - e) ** 2);
  if (u >= 1) flight = null;
}
view.controls.addEventListener('start', () => {
  held = true;
  flight = null;
});

// ---- 運転 ----
const playButton = $<HTMLButtonElement>('#play');
const skipButton = $<HTMLButtonElement>('#skip');
const statusText = $('#status');
const volume = $<HTMLInputElement>('#volume');
const running = (): boolean => auto.phase === 'starting' || auto.phase === 'playing';

function dress(): void {
  town.set(current.hour, look);
  document.body.classList.toggle('pale', look === 'paper' && current.hour !== 'night');
}

function pickSong(id: string): void {
  current = PROGRAMME.find((p) => p.id === id) ?? current;
  song = SONGS.find((s) => s.id === current.id)!;
  programme = compileSong(song, machine);
  const l = LYRICS.find((x) => x.songId === song.id);
  lines = l?.lines.map(layoutLine) ?? [];
  lang = l?.lang ?? 'ja';
  clearLyrics();
  dress();
  if (running()) auto = { phase: 'starting', t: Math.max(auto.phase === 'starting' ? auto.t : 0, DEFAULT_AUTO_PARAMS.leadInSec - 1.5) };
}

async function ensureAudio(): Promise<void> {
  if (!engine) {
    engine = await AudioEngine.create();
    engine.setMachine(machine, nominalRps);
    engine.setVolume(Number(volume.value) / 100);
    heard = 0;
  }
  await engine.resume();
}

async function togglePlay(): Promise<void> {
  if (running()) {
    auto = stopAuto();
    clearLyrics();
    if (shotMode === 'auto') fly('roof', 7);
    return;
  }
  try {
    await ensureAudio();
  } catch (e) {
    statusText.textContent = 'この環境では音を出せませんでした';
    console.error(e);
    return;
  }
  clearLyrics();
  auto = startAuto();
  if (shotMode === 'auto') fly('machine', 5);
}

let heard = 0;
/** 視点の距離を、聴く距離にする。 */
function updateDistance(d: number): void {
  const m = Math.max(REFERENCE_DISTANCE_M, d);
  if (!engine || Math.abs(m - heard) < 0.12 * heard) return;
  heard = m;
  engine.setDistanceParams({ ...DEFAULT_DISTANCE, distanceM: m, spreading: 0.36 });
}

function advance(dt: number): void {
  const before = auto.phase;
  if (auto.phase !== 'idle') {
    const r = stepAutoplay(auto, programme, machine.sirens.length, DEFAULT_AUTO_PARAMS, dt, state.drive.rps === 0);
    auto = r.state;
    input = r.input;
  }
  const sub = Math.max(1, Math.ceil(dt / 0.002));
  for (let i = 0; i < sub; i += 1) state = stepMachine(machine, state, input, params, dt / sub);
  if (shotMode === 'auto' && !held) {
    if (auto.phase === 'starting' && shot === 'machine' && auto.t > 9.5) fly('roof', 6);
    if (auto.phase === 'playing' && shot !== 'town' && auto.t > 3) fly('town', 11);
  }
  if (before === 'playing' && auto.phase === 'stopping') clearLyrics();
}

function updateStatus(): void {
  const text = running() ? '止める' : '鳴らす';
  if (playButton.textContent !== text) playButton.textContent = text;
  skipButton.hidden = auto.phase !== 'starting';
  document.body.classList.toggle('playing', running());
  const left = Math.ceil(DEFAULT_AUTO_PARAMS.leadInSec - auto.t);
  const s = auto.phase === 'starting' ? `起動中 あと${left}秒` : auto.phase === 'stopping' ? '惰性で回っています' : '';
  if (auto.phase !== 'idle' && statusText.textContent !== s) statusText.textContent = s;
}

let last = performance.now();
let frozen = false;
function draw(dt: number): void {
  advance(dt);
  updateCamera(dt);
  engine?.update(state);
  view.update(state);
  updateDistance(town.update());
  view.render();
  if (auto.phase === 'playing') updateLyrics((auto.t * song.bpm) / 60);
  updateStatus();
}
function frame(now: number): void {
  const dt = Math.min(0.5, Math.max(0, (now - last) / 1000));
  last = now;
  if (!frozen) draw(dt);
  requestAnimationFrame(frame);
}

choice($('#songs'), PROGRAMME.map((p) => [p.id, `<small>${p.when}</small>${p.label}`] as const), current.id, pickSong);
choice($('#lyric-styles'), LYRIC_STYLES, style, (v) => {
  style = v;
  lyricBox.className = v;
  clearLyrics();
});
choice($('#looks'), LOOKS, look, (v) => {
  look = v;
  dress();
});
choice($('#views'), SHOTS, 'auto', (v) => {
  shotMode = v;
  fly(v === 'auto' ? (auto.phase === 'starting' ? 'machine' : 'town') : v, 5);
});
lyricBox.className = style;
playButton.addEventListener('click', () => void togglePlay());
skipButton.addEventListener('click', () => {
  state = snapToSteady(state, params);
  auto = skipLeadIn(auto);
});
volume.addEventListener('input', () => engine?.setVolume(Number(volume.value) / 100));
const about = $<HTMLDialogElement>('#about');
$('#about-open').addEventListener('click', () => about.showModal());
$('#about-close').addEventListener('click', () => about.close());
window.addEventListener('resize', () => view.resize());

if (import.meta.env.DEV) {
  // 開発時の確認用：時計を止めて、好きな時刻の画面を描く
  Object.assign(window, {
    __stage: {
      still(o: { song?: string; look?: Look; style?: LyricStyle; shot?: Shot; sec?: number; spin?: boolean }): void {
        frozen = true;
        if (o.style) lyricBox.className = style = o.style;
        if (o.look) look = o.look;
        auto = AUTO_IDLE;
        pickSong(o.song ?? current.id);
        if (o.spin || o.sec !== undefined) state = snapToSteady(state, params);
        shotMode = o.shot ?? 'town';
        shot = shotMode;
        flight = null;
        held = false;
        if (o.sec !== undefined) {
          auto = { phase: 'playing', t: Math.max(0, o.sec - 3) };
          for (let i = 0; i < 30; i += 1) {
            advance(0.1);
            updateLyrics((auto.t * song.bpm) / 60);
          }
        }
        draw(0.001);
      },
    },
  });
}

pickSong(current.id);
const start = goal();
view.camera.position.copy(start.p);
view.controls.target.copy(start.t);
requestAnimationFrame(frame);

// 検証用のページ（#playground）。機構モデル（mechanism/）を描画ごとに進め（隠れているあいだは音の処理の合図で。audio/pacer.ts）、その状態を音響（audio/）に渡す。
// 3D（scene/）も同じ状態を読む。
import './playground.css';
import page from './page.html?raw';
import { AudioEngine } from '../audio/engine';
import { Pacer } from '../audio/pacer';
import { formatDegree, degreeRatio } from '../mechanism/degree';
import { buildMachine, type Machine } from '../mechanism/machine';
import { machineFrequencies, nominalMotorRps, sirenFrequency } from '../mechanism/pitch';
import { ratioToNumber, ratioToString } from '../mechanism/ratio';
import {
  DEFAULT_MACHINE_PARAMS,
  initialMachineState,
  snapToSteady,
  snapToStop,
  stepMachine,
  type MachineInput,
  type MachineParams,
  type MachineState,
} from '../mechanism/simulation';
import { PRESETS } from '../presets';
import { SONGS } from '../songs';
import { compileSong, missingDegrees, type CamProgram } from '../mechanism/cam';
import { camDrum, camDrumTurns, type CamDrum } from '../mechanism/cam-drum';
import { AUTO_IDLE, DEFAULT_AUTO_PARAMS, skipLeadIn, startAuto, stepAutoplay, stopAuto, type AutoState } from '../mechanism/autoplay';
import { SirenScene } from '../scene/scene';
import { createTuningPanel, type Tuning } from '../ui/tuning';

document.body.innerHTML = page;

const $ = <T extends Element>(sel: string): T => {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`見つからない: ${sel}`);
  return el;
};

const presetSelect = $<HTMLSelectElement>('#preset');
const presetNote = $<HTMLElement>('#preset-note');
const supplySelect = $<HTMLSelectElement>('#supply');
const startButton = $<HTMLButtonElement>('#start');
const autoButton = $<HTMLButtonElement>('#auto');
const songSelect = $<HTMLSelectElement>('#song');
const stopButton = $<HTMLButtonElement>('#stop');
const snapSteadyButton = $<HTMLButtonElement>('#snap-steady');
const snapStopButton = $<HTMLButtonElement>('#snap-stop');
const readout = $<HTMLElement>('#readout');
const keysBox = $<HTMLElement>('#keys');
const tablesBox = $<HTMLElement>('#tables');
const viewCanvas = $<HTMLCanvasElement>('#view');
const buildingCheck = $<HTMLInputElement>('#building');
const seeThroughCheck = $<HTMLInputElement>('#seethrough');
const housingsCheck = $<HTMLInputElement>('#housings');
const weatheringCheck = $<HTMLInputElement>('#weathering');
const sectionCheck = $<HTMLInputElement>('#section');

/**
 * 鍵盤に割り当てるキー（低い音から）。文字ではなく物理キーの位置（KeyboardEvent.code）で判定する。
 * e.key だと日本語 IME がオンのとき 'Process' になり、Shift／CapsLock で大文字にもなって一致しない。
 */
const KEYBOARD: { code: string; label: string }[] = [
  { code: 'KeyA', label: 'A' },
  { code: 'KeyS', label: 'S' },
  { code: 'KeyD', label: 'D' },
  { code: 'KeyF', label: 'F' },
  { code: 'KeyG', label: 'G' },
  { code: 'KeyH', label: 'H' },
  { code: 'KeyJ', label: 'J' },
  { code: 'KeyK', label: 'K' },
  { code: 'KeyL', label: 'L' },
  { code: 'Semicolon', label: ';' },
  { code: 'Quote', label: "'" },
  // JIS 配列で「:」の右の「]」。US 配列では Enter の左の「\」。
  { code: 'Backslash', label: ']' },
];
const keyPos = (code: string): number => KEYBOARD.findIndex((k) => k.code === code);

/** ボタンに出す文字を、実際のキー配列に合わせる（Keyboard Map API がある Chromium 系のみ）。 */
async function loadKeyLabels(): Promise<void> {
  const kb = (navigator as Navigator & { keyboard?: { getLayoutMap(): Promise<Map<string, string>> } }).keyboard;
  if (!kb) return;
  try {
    const map = await kb.getLayoutMap();
    for (const k of KEYBOARD) {
      const ch = map.get(k.code);
      if (ch) k.label = ch.toUpperCase();
    }
    keyButtons.forEach((b, pos) => (b.innerHTML = keyButtonHtml(keyOrder[pos]!, pos)));
  } catch {
    // 取れなければ既定の表記のまま。
  }
}

let machine: Machine = buildMachine(PRESETS[0]!);
/** 音の調整パネルの値（合成と開閉カバー）。鳴らしながら変わる。 */
const panel = createTuningPanel($<HTMLElement>('#tuning'), (t) => {
  tuning = t;
  params = { ...params, cover: t.cover };
  engine?.setSynthParams(t.synth);
  engine?.setDistanceParams(t.distance);
});
let tuning: Tuning = panel.tuning;
let params: MachineParams = { ...DEFAULT_MACHINE_PARAMS, cover: tuning.cover };
let state: MachineState = initialMachineState(machine, params);
let input: MachineInput = { power: false, brake: false, keys: machine.sirens.map(() => false) };
let engine: AudioEngine | null = null;
let autoState: AutoState = AUTO_IDLE;
let program: CamProgram | null = null;
/** 曲を当てはめたカムドラム（3D の音曲カム装置が読む）。 */
let drum: CamDrum | null = null;
/** 鍵盤の操作（HAND でも AUT 中でも効く）。 */
let manualKeys: boolean[] = [];
const view = new SirenScene(viewCanvas);
let keyButtons: HTMLButtonElement[] = [];
/** 鍵盤の並び（低い音から）→ サイレンの index。 */
let keyOrder: number[] = [];

function nominalRps(): number {
  return nominalMotorRps({ supplyHz: params.drive.supplyHz, poles: params.drive.poles, slip: 0 });
}

function setKey(sirenIndex: number, down: boolean): void {
  if (manualKeys[sirenIndex] === down) return;
  manualKeys[sirenIndex] = down;
  if (autoState.phase === 'idle') input = { ...input, keys: [...manualKeys] };
  const pos = keyOrder.indexOf(sirenIndex);
  keyButtons[pos]?.classList.toggle('down', down);
}

function keyButtonHtml(sirenIndex: number, pos: number): string {
  const siren = machine.sirens[sirenIndex]!;
  const hz = sirenFrequency(machine, siren, nominalRps());
  return `<b>${formatDegree(siren.degree)}</b><i>${hz.toFixed(0)} Hz · ${KEYBOARD[pos]?.label ?? ''}</i>`;
}

function rebuildMachine(): void {
  const spec = PRESETS.find((p) => p.id === presetSelect.value) ?? PRESETS[0]!;
  presetNote.hidden = spec === PRESETS[0]; // 先頭が、音を合わせてある伊賀機
  machine = buildMachine(spec);
  state = initialMachineState(machine, params);
  manualKeys = machine.sirens.map(() => false);
  input = { power: false, brake: false, keys: [...manualKeys] };
  autoState = AUTO_IDLE;
  rebuildProgram();
  startButton.disabled = false;
  stopButton.disabled = true;
  engine?.setMachine(machine, nominalRps());
  view.setMachine(machine);

  // 鍵盤：低い音から並べる。
  keyOrder = [...machine.sirens]
    .sort((a, b) => ratioToNumber(degreeRatio(a.degree)) - ratioToNumber(degreeRatio(b.degree)))
    .map((s) => s.index);
  keysBox.replaceChildren();
  keyButtons = keyOrder.map((index, pos) => {
    const b = document.createElement('button');
    b.innerHTML = keyButtonHtml(index, pos);
    const down = (e: Event) => {
      e.preventDefault();
      setKey(index, true);
    };
    const up = () => setKey(index, false);
    b.addEventListener('pointerdown', down);
    b.addEventListener('pointerup', up);
    b.addEventListener('pointerleave', up);
    b.addEventListener('pointercancel', up);
    keysBox.append(b);
    return b;
  });
}

function renderTables(): void {
  tablesBox.replaceChildren();
  for (const spec of PRESETS) {
    const m = buildMachine(spec);
    const table = document.createElement('table');
    table.createCaption().textContent = `${spec.name}（${spec.key.at60Hz} 調 / ${spec.key.at50Hz} 調）`;
    const head = table.insertRow();
    for (const h of ['配置', '音階', 'ポート数', '軸', '変速比', '60Hz', '50Hz']) {
      const th = document.createElement('th');
      th.textContent = h;
      head.append(th);
    }
    const f60 = machineFrequencies(m, nominalMotorRps({ supplyHz: 60, poles: 2, slip: 0 }));
    const f50 = machineFrequencies(m, nominalMotorRps({ supplyHz: 50, poles: 2, slip: 0 }));
    for (const s of m.sirens) {
      const shaft = m.shafts.find((sh) => sh.id === s.shaftId);
      const row = table.insertRow();
      for (const c of [
        String(s.index + 1),
        formatDegree(s.degree),
        String(s.ports),
        s.shaftId,
        shaft ? ratioToString(shaft.ratio) : '?',
        (f60.get(s.index) ?? 0).toFixed(1),
        (f50.get(s.index) ?? 0).toFixed(1),
      ]) {
        row.insertCell().textContent = c;
      }
    }
    tablesBox.append(table);
  }
}

function rebuildProgram(): void {
  const song = SONGS.find((s) => s.id === songSelect.value) ?? SONGS[0];
  if (!song) return;
  const missing = missingDegrees(song, machine);
  program = missing.length === 0 ? compileSong(song, machine) : null;
  drum = program ? camDrum(program, machine, DEFAULT_AUTO_PARAMS) : null;
  view.setCam(drum, machine.sirens.length);
  autoButton.disabled = program === null;
  autoButton.title = missing.length ? `この機種にない音: ${missing.join(' ')}` : '';
}

async function ensureAudio(): Promise<void> {
  if (!engine) {
    engine = await AudioEngine.create(() => pacer.audioTick(performance.now()));
    panel.graph.setAnalyser(engine.createAnalyser());
    engine.setSynthParams(tuning.synth);
    engine.setDistanceParams(tuning.distance);
    engine.setMachine(machine, nominalRps());
  }
  await engine.resume();
}

async function start(): Promise<void> {
  await ensureAudio();
  autoState = AUTO_IDLE;
  input = { ...input, power: true, brake: false };
  startButton.disabled = true;
  autoButton.disabled = true;
  stopButton.disabled = false;
}

async function startAutoplay(): Promise<void> {
  if (!program) return;
  await ensureAudio();
  autoState = startAuto();
  startButton.disabled = true;
  autoButton.disabled = true;
  stopButton.disabled = false;
}

function stop(): void {
  // 実機は電源断で電磁ブレーキが効く。
  if (autoState.phase !== 'idle') autoState = stopAuto();
  else input = { ...input, power: false, brake: true };
  startButton.disabled = false;
  autoButton.disabled = program === null;
  stopButton.disabled = true;
}

/** デバッグ：即時定常。AUT の起動待ち中なら演奏の頭へ飛ぶ。止まっていれば HAND で運転中にする。 */
async function snapSteady(): Promise<void> {
  await ensureAudio();
  state = snapToSteady(state, params);
  if (autoState.phase === 'starting') {
    autoState = skipLeadIn(autoState);
  } else if (autoState.phase === 'idle') {
    input = { ...input, power: true, brake: false };
    startButton.disabled = true;
    autoButton.disabled = true;
    stopButton.disabled = false;
  }
}

/** デバッグ：即時停止。回転 0・全カバー閉・AUT も止める。 */
function snapStop(): void {
  state = snapToStop(state, params);
  autoState = AUTO_IDLE;
  input = { power: false, brake: false, keys: [...manualKeys] };
  startButton.disabled = false;
  autoButton.disabled = program === null;
  stopButton.disabled = true;
}

function updateReadout(): void {
  const rps = state.drive.rps;
  const steady = nominalRps() * (1 - params.drive.slip);
  const pct = steady > 0 ? (rps / steady) * 100 : 0;
  const auto = { idle: '', starting: 'AUT 起動待ち', playing: 'AUT 演奏中', stopping: 'AUT 停止' }[autoState.phase];
  const mode = auto || (input.power ? '運転中' : input.brake && rps > 0 ? '制動中' : rps > 0 ? '惰性' : '停止中');
  readout.textContent = `${mode}  モーター ${rps.toFixed(1)} rps（定常の ${pct.toFixed(0)}%）`;
}

/** 機構を dt 秒進めて、音に渡す。画面には触れない（タブが隠れていても呼ばれる）。 */
function advance(dt: number): void {
  // 駆動系は 2 ms 刻みで安定に積分する。
  if (autoState.phase !== 'idle') {
    const r = stepAutoplay(autoState, program, machine.sirens.length, DEFAULT_AUTO_PARAMS, dt, state.drive.rps === 0, manualKeys);
    autoState = r.state;
    input = r.input;
    if (autoState.phase === 'idle') {
      input = { power: false, brake: false, keys: [...manualKeys] };
      startButton.disabled = false;
      autoButton.disabled = program === null;
      stopButton.disabled = true;
    }
  }
  const sub = Math.max(1, Math.ceil(dt / 0.002));
  for (let i = 0; i < sub; i += 1) state = stepMachine(machine, state, input, params, dt / sub);
  if (autoState.phase === 'idle' && state.drive.rps === 0 && input.brake) input = { ...input, brake: false };
  engine?.update(state);
}

const pacer = new Pacer(advance, () => document.hidden, performance.now());
function frame(now: number): void {
  const dt = pacer.frame(now);
  view.update(state);
  view.updateCam(drum ? camDrumTurns(autoState, drum, DEFAULT_AUTO_PARAMS) : 0, dt);
  view.render();
  updateReadout();
  panel.graph.draw();
  requestAnimationFrame(frame);
}

for (const spec of PRESETS) {
  const opt = document.createElement('option');
  opt.value = spec.id;
  opt.textContent = spec.name;
  presetSelect.append(opt);
}
presetSelect.addEventListener('change', rebuildMachine);
supplySelect.addEventListener('change', () => {
  params = { ...params, drive: { ...params.drive, supplyHz: Number(supplySelect.value) } };
  rebuildMachine();
});
for (const song of SONGS) {
  const opt = document.createElement('option');
  opt.value = song.id;
  opt.textContent = song.title;
  songSelect.append(opt);
}
songSelect.addEventListener('change', rebuildProgram);
startButton.addEventListener('click', () => void start());
autoButton.addEventListener('click', () => void startAutoplay());
stopButton.addEventListener('click', stop);
snapSteadyButton.addEventListener('click', () => void snapSteady());
snapStopButton.addEventListener('click', snapStop);
// 同時押しは、キーごとに keydown／keyup を独立に追うだけで成り立つ（setKey はサイレンごと）。
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const index = keyOrder[keyPos(e.code)];
  if (index === undefined) return;
  // 押しっぱなしの自動リピートでも既定動作（select の項目送りなど）は止める。
  e.preventDefault();
  if (!e.repeat) setKey(index, true);
});
// keyup は修飾キーの有無にかかわらず離す（押している途中で Cmd などを押しても押されたままにしない）。
window.addEventListener('keyup', (e) => {
  const index = keyOrder[keyPos(e.code)];
  if (index !== undefined) setKey(index, false);
});
window.addEventListener('blur', () => {
  for (const i of keyOrder) setKey(i, false);
});

$<HTMLButtonElement>('#view-cam').addEventListener('click', () => view.viewCam());
$<HTMLButtonElement>('#view-machine').addEventListener('click', () => view.viewMachine());

const applyViewOptions = () =>
  view.setOptions({
    showBuilding: buildingCheck.checked,
    seeThrough: seeThroughCheck.checked,
    hideHousings: housingsCheck.checked,
    weathering: weatheringCheck.checked,
    section: sectionCheck.checked,
  });
for (const check of [buildingCheck, seeThroughCheck, housingsCheck, weatheringCheck, sectionCheck]) check.addEventListener('change', applyViewOptions);
window.addEventListener('resize', () => view.resize());

// 開発時だけ、コンソールから視点と鍵盤を動かせるようにする（3D の確認用）。
if (import.meta.env.DEV) {
  const spin = (): void => {
    // 音を出さずに定常回転にする
    state = snapToSteady(state, params);
    input = { ...input, power: true, brake: false };
  };
  Object.assign(window, { __siren: { view, setKey, spin, snapStop } });
}

rebuildMachine();
renderTables();
void loadKeyLabels();
requestAnimationFrame(frame);

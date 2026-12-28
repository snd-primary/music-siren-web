// メインスレッド側。AudioContext と AudioWorkletNode を用意し、機構の状態を Worklet に送る。
import processorUrl from './siren-processor.ts?worker&url';
import type { Machine } from '../mechanism/machine';
import { ratioToNumber } from '../mechanism/ratio';
import type { MachineState } from '../mechanism/simulation';
import { layoutMachine } from '../scene/layout';
import type { ProcessorMessage } from './siren-processor';
import type { DistanceParams } from './distance';
import { DEFAULT_SYNTH, type SynthParams } from './synth';

export class AudioEngine {
  private synthParams: SynthParams = DEFAULT_SYNTH;

  private constructor(
    private readonly context: AudioContext,
    private readonly node: AudioWorkletNode,
    private readonly volume: GainNode,
  ) {}

  /** ユーザー操作のあとに呼ぶこと（自動再生の制限）。onTick は音が動いているあいだ約 11 ms ごとに呼ばれ、タブが隠れても続く。 */
  static async create(onTick: () => void): Promise<AudioEngine> {
    const context = new AudioContext({ latencyHint: 'interactive' });
    await context.audioWorklet.addModule(processorUrl);
    const node = new AudioWorkletNode(context, 'music-siren', { numberOfInputs: 0, outputChannelCount: [2] });
    const volume = context.createGain();
    node.connect(volume).connect(context.destination);
    node.port.onmessage = onTick;
    const engine = new AudioEngine(context, node, volume);
    // スマートフォンなどで、隠れているあいだに OS が音を止めていたら、戻ったときに続ける
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) engine.resume().catch(console.warn);
    });
    return engine;
  }

  async resume(): Promise<void> {
    if (this.context.state !== 'running') await this.context.resume();
  }

  /** 出力の音量（0〜1）。合成には関わらない。 */
  setVolume(gain: number): void {
    this.volume.gain.setTargetAtTime(gain, this.context.currentTime, 0.03);
  }

  /** 音量を掛ける前の音の、周波数ごとの大きさを見るための口。 */
  createAnalyser(): AnalyserNode {
    const analyser = this.context.createAnalyser();
    analyser.fftSize = 8192;
    analyser.smoothingTimeConstant = 0.75;
    this.node.connect(analyser);
    return analyser;
  }

  /** 風の音を足す。サイレンとは別の経路で、音量のつまみだけを共有する。 */
  addWind(level: number): void {
    const { context } = this;
    const sec = 11;
    const buffer = context.createBuffer(1, sec * context.sampleRate, context.sampleRate);
    const d = buffer.getChannelData(0);
    // 褐色雑音。前後の端をなだらかにつないで、つなぎ目の音を消す
    let v = 0;
    for (let i = 0; i < d.length; i += 1) d[i] = v = 0.995 * v + 0.05 * (Math.random() * 2 - 1);
    const fade = context.sampleRate;
    for (let i = 0; i < fade; i += 1) {
      const u = i / fade;
      d[i] = d[i]! * Math.sqrt(u) + d[d.length - fade + i]! * Math.sqrt(1 - u);
    }
    const src = context.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.loopEnd = sec - 1;
    const band = context.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 330;
    band.Q.value = 0.5;
    const gain = context.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(level, context.currentTime, 2.5);
    // 周期の合わない遅いうねりを重ねて、息をつかせる
    for (const [hz, pitch, amount] of [[0.071, 90, 0.38], [0.193, 60, 0.24]] as const) {
      const lfo = context.createOscillator();
      lfo.frequency.value = hz;
      const toPitch = context.createGain();
      toPitch.gain.value = pitch;
      const toGain = context.createGain();
      toGain.gain.value = level * amount;
      lfo.connect(toPitch).connect(band.frequency);
      lfo.connect(toGain).connect(gain.gain);
      lfo.start();
    }
    src.connect(band).connect(gain).connect(this.volume);
    src.start();
  }

  setMachine(machine: Machine, nominalRps: number): void {
    // 画面の既定の視点（マグネットカバーが奥）から見た左右。配置の x とは向きが逆になる。
    const placed = layoutMachine(machine).sirens;
    const msg: ProcessorMessage = {
      type: 'config',
      positions: machine.sirens.map((s) => -(placed.find((p) => p.sirenIndex === s.index)?.x ?? 0) / 1000),
      config: {
        ...this.synthParams,
        nominalRps,
        sirens: machine.sirens.map((s) => {
          const shaft = machine.shafts.find((sh) => sh.id === s.shaftId);
          return { ports: s.ports, ratio: shaft ? ratioToNumber(shaft.ratio) : 1 };
        }),
      },
    };
    this.node.port.postMessage(msg);
  }

  /** 音色のパラメータを差し替える（鳴らしながら変えられる）。 */
  setSynthParams(params: SynthParams): void {
    this.synthParams = params;
    const msg: ProcessorMessage = { type: 'params', params };
    this.node.port.postMessage(msg);
  }

  /** 聴く位置までの距離のパラメータを差し替える（鳴らしながら変えられる）。 */
  setDistanceParams(params: DistanceParams): void {
    const msg: ProcessorMessage = { type: 'distance', params };
    this.node.port.postMessage(msg);
  }

  update(state: MachineState): void {
    const msg: ProcessorMessage = { type: 'target', target: { motorRps: state.drive.rps, covers: state.covers, surges: state.surges } };
    this.node.port.postMessage(msg);
  }
}

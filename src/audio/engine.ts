// メインスレッド側。AudioContext と AudioWorkletNode を用意し、機構の状態を Worklet に送る。
import processorUrl from './siren-processor.ts?worker&url';
import type { Machine } from '../mechanism/machine';
import { ratioToNumber } from '../mechanism/ratio';
import type { MachineState } from '../mechanism/simulation';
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

  /** ユーザー操作のあとに呼ぶこと（自動再生の制限）。 */
  static async create(): Promise<AudioEngine> {
    const context = new AudioContext({ latencyHint: 'interactive' });
    await context.audioWorklet.addModule(processorUrl);
    const node = new AudioWorkletNode(context, 'music-siren', { numberOfInputs: 0, outputChannelCount: [1] });
    const volume = context.createGain();
    node.connect(volume).connect(context.destination);
    return new AudioEngine(context, node, volume);
  }

  async resume(): Promise<void> {
    if (this.context.state !== 'running') await this.context.resume();
  }

  /** 出力の音量（0〜1）。合成には関わらない。 */
  setVolume(gain: number): void {
    this.volume.gain.setTargetAtTime(gain, this.context.currentTime, 0.03);
  }

  setMachine(machine: Machine, nominalRps: number): void {
    const msg: ProcessorMessage = {
      type: 'config',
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

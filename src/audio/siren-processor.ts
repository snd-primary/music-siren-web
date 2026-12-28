/// <reference path="./worklet-globals.d.ts" />
// AudioWorklet 側。メインスレッドから機構の状態（モーター回転数、各カバーの開度）を受け取り、
// SirenSynth で毎サンプル合成する。設定（サイレンの構成）と音色のパラメータも message で受け取る。
// 合成のあとに、聴く位置までの距離（DistanceProcessor）を掛ける。
import { DEFAULT_DISTANCE, DistanceProcessor, sourcePan, type DistanceParams } from './distance';
import { StallFade } from './stall-fade';
import { SirenSynth, type SynthConfig, type SynthParams, type SynthTarget } from './synth';

export type ProcessorMessage =
  | { readonly type: 'config'; readonly config: Omit<SynthConfig, 'sampleRate'>; /** サイレンごとの左右の位置 [m]（聴く人から見て右が正）。 */ readonly positions: readonly number[] }
  | { readonly type: 'params'; readonly params: SynthParams }
  | { readonly type: 'distance'; readonly params: DistanceParams }
  | { readonly type: 'target'; readonly target: SynthTarget };

/** 何ブロック（128 サンプル）ごとに、時間が進んだ合図をメインスレッドに送るか。48 kHz で約 11 ms。 */
const TICK_BLOCKS = 4;

class SirenProcessor extends AudioWorkletProcessor {
  private synth: SirenSynth | null = null;
  private readonly distance = new DistanceProcessor(sampleRate);
  private distanceParams: DistanceParams = DEFAULT_DISTANCE;
  private positions: readonly number[] = [];
  private blocks = 0;
  private readonly stall = new StallFade(sampleRate);

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<ProcessorMessage>) => {
      const msg = e.data;
      if (msg.type === 'config') {
        this.synth = new SirenSynth({ ...msg.config, sampleRate });
        this.positions = msg.positions;
        this.updatePans();
      } else if (msg.type === 'params') this.synth?.setParams(msg.params);
      else if (msg.type === 'distance') {
        this.distanceParams = msg.params;
        this.distance.setParams(msg.params);
        this.updatePans();
      } else if (msg.type === 'target') {
        this.synth?.setTarget(msg.target);
        this.stall.updated();
      }
    };
  }

  private updatePans(): void {
    this.synth?.setPans(this.positions.map((x) => sourcePan(x, this.distanceParams)));
  }

  override process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    // タブが隠れて描画が止まっても、この合図で機構を進める（pacer.ts）
    if (++this.blocks % TICK_BLOCKS === 0) this.port.postMessage(null);
    const channels = outputs[0];
    const first = channels?.[0];
    if (!first) return true;
    const second = channels[1];
    if (this.synth) this.synth.render(first, second);
    else for (const channel of channels) channel.fill(0);
    this.distance.process(first, second);
    this.stall.process(first, second);
    return true;
  }
}

registerProcessor('music-siren', SirenProcessor);

/// <reference path="./worklet-globals.d.ts" />
// AudioWorklet 側。メインスレッドから機構の状態（モーター回転数、各カバーの開度）を受け取り、
// SirenSynth で毎サンプル合成する。設定（サイレンの構成）と音色のパラメータも message で受け取る。
// 合成のあとに、聴く位置までの距離（DistanceProcessor）を掛ける。
import { DEFAULT_DISTANCE, DistanceProcessor, sourcePan, type DistanceParams } from './distance';
import { SirenSynth, type SynthConfig, type SynthParams, type SynthTarget } from './synth';

export type ProcessorMessage =
  | { readonly type: 'config'; readonly config: Omit<SynthConfig, 'sampleRate'>; /** サイレンごとの左右の位置 [m]（聴く人から見て右が正）。 */ readonly positions: readonly number[] }
  | { readonly type: 'params'; readonly params: SynthParams }
  | { readonly type: 'distance'; readonly params: DistanceParams }
  | { readonly type: 'target'; readonly target: SynthTarget };

class SirenProcessor extends AudioWorkletProcessor {
  private synth: SirenSynth | null = null;
  private readonly distance = new DistanceProcessor(sampleRate);
  private distanceParams: DistanceParams = DEFAULT_DISTANCE;
  private positions: readonly number[] = [];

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
      } else if (msg.type === 'target') this.synth?.setTarget(msg.target);
    };
  }

  private updatePans(): void {
    this.synth?.setPans(this.positions.map((x) => sourcePan(x, this.distanceParams)));
  }

  override process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const channels = outputs[0];
    const first = channels?.[0];
    if (!first) return true;
    const second = channels[1];
    if (this.synth) this.synth.render(first, second);
    else for (const channel of channels) channel.fill(0);
    this.distance.process(first, second);
    return true;
  }
}

registerProcessor('music-siren', SirenProcessor);

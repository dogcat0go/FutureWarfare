import { INTERP_DELAY_MS, type Snapshot } from '@fw/sim';

export interface RenderSample {
  renderTick: number;
  alpha: number;
  from: Snapshot;
  to: Snapshot;
  state: Snapshot;
  /** 快照迟到时，沿速度外推的秒数。正常插值时为 0，这样弹道仍停在延迟时间轴上。 */
  extrapolateSec: number;
}

export class InterpBuffer {
  private items: { recv: number; snap: Snapshot }[] = [];

  push(snap: Snapshot): void {
    const recv = performance.now();
    const last = this.items[this.items.length - 1];
    if (last && snap.tick < last.snap.tick) return;
    if (last && snap.tick === last.snap.tick) {
      this.items[this.items.length - 1] = { recv: last.recv, snap };
      return;
    }
    this.items.push({ recv, snap });
    const min = recv - 4000;
    while (this.items.length > 2 && this.items[0].recv < min) this.items.shift();
  }

  sample(now = performance.now()): RenderSample | null {
    if (this.items.length === 0) return null;
    const renderAt = now - INTERP_DELAY_MS;
    let index = 0;
    while (index < this.items.length - 1 && this.items[index + 1].recv <= renderAt) index += 1;
    const left = this.items[index];
    const right = this.items[Math.min(index + 1, this.items.length - 1)];
    let alpha = 0;
    if (right !== left && right.recv > left.recv && renderAt > left.recv) {
      alpha = Math.min(1, (renderAt - left.recv) / (right.recv - left.recv));
    }
    const renderTick = left.snap.tick + (right.snap.tick - left.snap.tick) * alpha;
    const state = renderTick + 1e-4 >= right.snap.tick ? right.snap : left.snap;
    const lateMs = right === left && renderAt > left.recv ? renderAt - left.recv : 0;
    const extrapolateSec = Math.min(INTERP_DELAY_MS, lateMs) / 1000;
    return { renderTick, alpha, from: left.snap, to: right.snap, state, extrapolateSec };
  }
}

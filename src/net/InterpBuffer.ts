import { INTERP_DELAY_MS, type Snapshot } from '@fw/sim';

export interface RenderSample {
  renderTick: number;
  alpha: number;
  from: Snapshot;
  to: Snapshot;
  state: Snapshot;
  /** 最新快照之后、允许外推的毫秒数。已经封顶。 */
  extrapolateMs: number;
  delayMs: number;
}

const MIN_DELAY = 70;
const MAX_DELAY = 260;
const EXTRAP_CAP_MS = 120;

/**
 * 按到达间隔估计抖动，把渲染时间放在最新快照之前。
 * 快照断档时只外推一小段，然后停住，避免越猜越远。
 */
export class InterpBuffer {
  private items: { recv: number; snap: Snapshot }[] = [];
  private delay = INTERP_DELAY_MS;
  private jitter = 0;
  private lastGap = 0;

  clear(): void {
    this.items = [];
    this.delay = INTERP_DELAY_MS;
    this.jitter = 0;
    this.lastGap = 0;
  }

  push(snap: Snapshot): void {
    const recv = performance.now();
    const last = this.items[this.items.length - 1];
    if (last && snap.tick < last.snap.tick) return;
    if (last && snap.tick === last.snap.tick) {
      this.items[this.items.length - 1] = { recv: last.recv, snap };
      return;
    }
    if (last) {
      const dt = recv - last.recv;
      const tickDt = Math.max(1, snap.tick - last.snap.tick);
      const expected = (tickDt / snap.tickHz) * 1000;
      const err = Math.abs(dt - expected);
      this.jitter = this.jitter * 0.85 + err * 0.15;
      if (dt > expected + 45) this.lastGap = recv;
    }
    let delay = INTERP_DELAY_MS + this.jitter * 1.25;
    if (recv - this.lastGap < 1200) delay += 35;
    this.delay = Math.max(MIN_DELAY, Math.min(MAX_DELAY, delay));
    this.items.push({ recv, snap });
    const min = recv - 5000;
    while (this.items.length > 2 && this.items[0].recv < min) this.items.shift();
  }

  sample(now = performance.now()): RenderSample | null {
    if (this.items.length === 0) return null;
    const renderAt = now - this.delay;
    let index = 0;
    while (index < this.items.length - 1 && this.items[index + 1].recv <= renderAt) index += 1;
    const latest = this.items[this.items.length - 1];
    const left = this.items[index];
    const right = this.items[Math.min(index + 1, this.items.length - 1)];
    let alpha = 0;
    if (right !== left && right.recv > left.recv && renderAt > left.recv) {
      alpha = Math.min(1, (renderAt - left.recv) / (right.recv - left.recv));
    }
    let extrapolateMs = 0;
    let from = left.snap;
    let to = right.snap;
    if (renderAt > latest.recv) {
      extrapolateMs = Math.min(EXTRAP_CAP_MS, renderAt - latest.recv);
      const prev = this.items.length > 1 ? this.items[this.items.length - 2].snap : latest.snap;
      from = prev;
      to = latest.snap;
      alpha = 1;
    }
    const renderTick = from.tick + (to.tick - from.tick) * alpha + (extrapolateMs / 1000) * to.tickHz;
    const state = to;
    return { renderTick, alpha, from, to, state, extrapolateMs, delayMs: this.delay };
  }
}

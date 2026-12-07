import { COMMAND_MEMORY, COMMANDS_PER_SEC } from './constants';
import type { CommandResult } from './protocol';

export interface LoggedCommand extends CommandResult {
  tick: number;
  clientTick: number;
}

/** 按序号去重，并限制每个连接的指令频率。重连后同一 seq 不会再次执行。 */
export class CommandLog {
  private results = new Map<number, LoggedCommand>();
  private order: number[] = [];
  private stamps: number[] = [];

  recall(seq: number): LoggedCommand | null {
    return this.results.get(seq) ?? null;
  }

  allow(now: number): boolean {
    const cutoff = now - 1000;
    while (this.stamps.length > 0 && this.stamps[0] < cutoff) this.stamps.shift();
    return this.stamps.length < COMMANDS_PER_SEC;
  }

  note(seq: number, tick: number, clientTick: number, result: CommandResult, now: number): void {
    this.results.set(seq, { ok: result.ok, reason: result.reason, tick, clientTick });
    this.order.push(seq);
    this.stamps.push(now);
    while (this.order.length > COMMAND_MEMORY) {
      const old = this.order.shift();
      if (old != null) this.results.delete(old);
    }
  }
}

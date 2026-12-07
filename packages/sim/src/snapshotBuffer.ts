import { decodePacket, peekPacket } from './codec';
import type { ProjectileSpawn, Snapshot } from './protocol';

export type PacketStatus =
  | { status: 'applied'; snapshot: Snapshot; keyframe: boolean }
  | { status: 'stale' }
  | { status: 'missing-base' }
  | { status: 'corrupt' };

/**
 * 留下大约 5 秒的已解码快照。服务器的增量基准是「已确认的 tick」，
 * 往返时间长过快照间隔时，这个 tick 会落后于最新一帧，但仍然在缓冲里。
 * 比最新一帧更旧的包直接丢掉，不把缓冲清掉。
 * 在途弹道由这里按 id 累计，到 impactTick 移除；增量里只应出现新发射的。
 */
export class SnapshotBuffer {
  private snaps = new Map<number, Snapshot>();
  private order: number[] = [];
  private newest = -1;
  private inflight = new Map<number, ProjectileSpawn>();
  private seen = new Set<number>();
  /** 同一发被写进实时列表第二次。正常应一直是 0。 */
  duplicateDraws = 0;

  get shotIds(): ReadonlySet<number> {
    return this.seen;
  }

  reset(snapshot: Snapshot): void {
    this.snaps.clear();
    this.order = [];
    this.newest = -1;
    this.inflight.clear();
    this.seen.clear();
    this.duplicateDraws = 0;
    this.store(this.adoptKeyframe(snapshot));
  }

  apply(buf: Uint8Array): PacketStatus {
    const head = peekPacket(buf);
    if (!head) return { status: 'corrupt' };
    if (this.newest >= 0 && head.tick <= this.newest) return { status: 'stale' };
    if (!head.keyframe && !this.snaps.has(head.baseTick)) return { status: 'missing-base' };
    const base = head.keyframe ? null : this.snaps.get(head.baseTick) ?? null;
    const decoded = decodePacket(buf, base);
    if (!decoded || decoded.snapshot.tick <= this.newest) {
      return decoded ? { status: 'stale' } : { status: 'corrupt' };
    }
    const snapshot = decoded.keyframe ? this.adoptKeyframe(decoded.snapshot) : this.adoptDelta(decoded.snapshot);
    this.store(snapshot);
    return { status: 'applied', snapshot, keyframe: decoded.keyframe };
  }

  private adoptKeyframe(snap: Snapshot): Snapshot {
    this.inflight.clear();
    for (const shot of snap.projectiles) this.keep(shot, snap.tick, true);
    for (const shot of snap.events) this.seen.add(shot.id);
    snap.projectiles = [...this.inflight.values()];
    return snap;
  }

  private adoptDelta(snap: Snapshot): Snapshot {
    const incoming = [...snap.projectiles, ...snap.events];
    const events: ProjectileSpawn[] = [];
    const seenHere = new Set<number>();
    for (const shot of incoming) {
      if (seenHere.has(shot.id)) continue;
      seenHere.add(shot.id);
      if (this.seen.has(shot.id)) continue;
      this.seen.add(shot.id);
      events.push(shot);
      this.keep(shot, snap.tick, false);
    }
    for (const [id, shot] of this.inflight) {
      if (shot.impactTick <= snap.tick) this.inflight.delete(id);
    }
    snap.projectiles = [...this.inflight.values()];
    snap.events = events;
    return snap;
  }

  private keep(shot: ProjectileSpawn, tick: number, authoritative: boolean): void {
    this.seen.add(shot.id);
    if (shot.impactTick <= tick) {
      this.inflight.delete(shot.id);
      return;
    }
    if (!authoritative && this.inflight.has(shot.id)) {
      this.duplicateDraws += 1;
      return;
    }
    this.inflight.set(shot.id, { ...shot });
  }

  private store(snap: Snapshot): void {
    if (!this.snaps.has(snap.tick)) this.order.push(snap.tick);
    this.snaps.set(snap.tick, snap);
    if (snap.tick > this.newest) this.newest = snap.tick;
    const min = this.newest - (snap.tickHz || 20) * 5;
    while (this.order.length > 0 && this.order[0] < min) {
      const old = this.order.shift();
      if (old != null) this.snaps.delete(old);
    }
  }
}

import { randomBytes } from 'node:crypto';

/** 进房票有效期。过期后必须重新领取。 */
export const TICKET_TTL_MS = Number(process.env.TICKET_TTL_MS ?? 30_000);

/** 对局中只有心跳、没有操作时，超过此时长视为挂机。 */
export const IDLE_MS = Number(process.env.IDLE_MS ?? 90_000);

/** 同一座位两次生产之间的最短间隔。 */
export const PRODUCE_COOLDOWN_MS = Number(process.env.PRODUCE_COOLDOWN_MS ?? 400);

/** 同一座位两条指令之间的最短间隔。 */
export const COMMAND_GAP_MS = Number(process.env.COMMAND_GAP_MS ?? 40);

const ACCOUNT_ID_MAX = 64;
const ACCOUNT_ID_RE = /^[A-Za-z0-9_-]+$/;

export interface IssuedTicket {
  ticket: string;
  accountId: string;
  expiresAt: number;
}

interface TicketRecord {
  accountId: string;
  expiresAt: number;
}

export function normalizeAccountId(raw: unknown): string {
  if (typeof raw !== 'string') return randomBytes(12).toString('hex');
  const id = raw.trim();
  if (!id || id.length > ACCOUNT_ID_MAX || !ACCOUNT_ID_RE.test(id)) {
    return randomBytes(12).toString('hex');
  }
  return id;
}

/** 短时进房票。一张票只能用一次。 */
export class TicketBook {
  private tickets = new Map<string, TicketRecord>();

  issue(accountId: string, now = Date.now()): IssuedTicket {
    const ticket = randomBytes(16).toString('hex');
    const expiresAt = now + TICKET_TTL_MS;
    this.tickets.set(ticket, { accountId, expiresAt });
    return { ticket, accountId, expiresAt };
  }

  consume(ticket: unknown, now = Date.now()): { ok: true; accountId: string } | { ok: false; reason: string } {
    if (typeof ticket !== 'string' || !ticket) {
      return { ok: false, reason: '缺少进房凭证' };
    }
    const record = this.tickets.get(ticket);
    if (!record) return { ok: false, reason: '进房凭证无效' };
    this.tickets.delete(ticket);
    if (now > record.expiresAt) return { ok: false, reason: '进房凭证已过期' };
    return { ok: true, accountId: record.accountId };
  }

  sweep(now = Date.now()): void {
    for (const [ticket, record] of this.tickets) {
      if (now > record.expiresAt) this.tickets.delete(ticket);
    }
  }
}

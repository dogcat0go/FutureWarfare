export { createHealth, type Health } from '@fw/sim';

import type { Health } from '@fw/sim';

export function healthRatio(h: Health): number {
  return h.max > 0 ? h.current / h.max : 0;
}

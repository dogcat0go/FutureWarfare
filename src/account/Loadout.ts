import { DEFAULT_LOADOUT, sanitizeLoadout, type ProductionKind } from '@fw/sim';

const STORAGE_KEY = 'fw-loadout';

export function loadLoadout(): ProductionKind[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [...DEFAULT_LOADOUT];
    return sanitizeLoadout(JSON.parse(raw));
  } catch {
    return [...DEFAULT_LOADOUT];
  }
}

export function saveLoadout(kinds: ProductionKind[]): ProductionKind[] {
  const next = sanitizeLoadout(kinds);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

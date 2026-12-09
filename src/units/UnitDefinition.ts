import { getUnitDefinition as getSimUnit, type UnitDefinition as SimUnitDefinition } from '@fw/sim';
import { UNIT_VISUALS } from './unitVisuals';
import type { UnitVisualProfile } from './UnitVisualProfile';

export interface UnitDefinition extends SimUnitDefinition {
  visual: UnitVisualProfile;
  color: [number, number, number];
}

export function getUnitDefinition(id: string): UnitDefinition {
  const sim = getSimUnit(id);
  const visual = UNIT_VISUALS[id];
  if (!visual) throw new Error(`Missing visual for ${id}`);
  return { ...sim, visual, color: visual.color };
}

export { unitCapsuleHalfHeight } from '@fw/sim';

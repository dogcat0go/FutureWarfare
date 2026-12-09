import type { UnitVisualProfile } from './UnitVisualProfile';

export const UNIT_VISUALS: Record<string, UnitVisualProfile> = {
  infantry: {
    meshKind: 'cylinder',
    heightScale: 0.35,
    widthScale: 1,
    color: [0.2, 0.85, 0.9],
  },
  tank: {
    meshKind: 'box',
    heightScale: 1.4,
    widthScale: 1.1,
    color: [0.25, 0.72, 0.35],
  },
  helicopter: {
    meshKind: 'cylinder',
    heightScale: 0.7,
    widthScale: 1.3,
    color: [0.35, 0.75, 0.45],
    visualAltitudeOffset: 1.5,
  },
  aircraft: {
    meshKind: 'triangle',
    heightScale: 0.8,
    widthScale: 1.2,
    color: [0.92, 0.94, 0.98],
    visualAltitudeOffset: 1.5,
  },
  enemy_infantry: {
    meshKind: 'cylinder',
    heightScale: 0.35,
    widthScale: 1,
    color: [0.9, 0.3, 0.25],
  },
  enemy_tank: {
    meshKind: 'box',
    heightScale: 1.4,
    widthScale: 1.1,
    color: [0.82, 0.22, 0.18],
  },
  bomber: {
    meshKind: 'box',
    heightScale: 0.9,
    widthScale: 2.6,
    color: [0.98, 0.78, 0.12],
  },
  enemy_helicopter: {
    meshKind: 'cylinder',
    heightScale: 0.7,
    widthScale: 1.3,
    color: [0.72, 0.42, 0.28],
    visualAltitudeOffset: 1.5,
  },
  enemy_aircraft: {
    meshKind: 'triangle',
    heightScale: 0.8,
    widthScale: 1.2,
    color: [0.95, 0.75, 0.7],
    visualAltitudeOffset: 5,
  },
  enemy_bomber: {
    meshKind: 'box',
    heightScale: 0.9,
    widthScale: 2.6,
    color: [0.85, 0.35, 0.15],
  },
};

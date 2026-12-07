import { MOVE_LIMIT } from './constants';
import { clamp, normalizeAngle } from './math';

export interface FormBody {
  id: number;
  x: number;
  z: number;
  radius: number;
  yaw?: number;
}

export interface FormSlot {
  id: number;
  x: number;
  z: number;
}

/**
 * 把一群单位铺到目标点附近。
 * 队形还紧凑时保留相对形状并转向行进方向；已经散掉或挤在一点上时改用网格或环形。
 */
export function planFormation(units: FormBody[], target: { x: number; z: number }): FormSlot[] {
  if (units.length === 0) return [];
  const goal = {
    x: clamp(target.x, -MOVE_LIMIT, MOVE_LIMIT),
    z: clamp(target.z, -MOVE_LIMIT, MOVE_LIMIT),
  };
  if (units.length === 1) return [{ id: units[0].id, x: goal.x, z: goal.z }];

  let cx = 0;
  let cz = 0;
  let spacing = 2.2;
  for (const unit of units) {
    cx += unit.x;
    cz += unit.z;
    spacing = Math.max(spacing, unit.radius * 2 + 0.7);
  }
  cx /= units.length;
  cz /= units.length;

  const dx = goal.x - cx;
  const dz = goal.z - cz;
  const dist = Math.hypot(dx, dz);
  let maxR = 0;
  for (const unit of units) maxR = Math.max(maxR, Math.hypot(unit.x - cx, unit.z - cz));

  const keepShape = maxR > 0.5 && maxR <= 26;
  let slots: FormSlot[];
  if (keepShape) {
    let sin = 0;
    let cos = 0;
    for (const unit of units) {
      sin += Math.sin(unit.yaw ?? 0);
      cos += Math.cos(unit.yaw ?? 0);
    }
    const avgYaw = Math.atan2(sin, cos);
    const moveYaw = dist > 1.5 ? Math.atan2(dx, dz) : avgYaw;
    const rot = normalizeAngle(moveYaw - avgYaw);
    const cosR = Math.cos(rot);
    const sinR = Math.sin(rot);
    slots = units.map((unit) => {
      const ox = unit.x - cx;
      const oz = unit.z - cz;
      return {
        id: unit.id,
        x: goal.x + ox * cosR + oz * sinR,
        z: goal.z - ox * sinR + oz * cosR,
      };
    });
  } else {
    const points = units.length >= 7 ? ringPoints(units.length, goal, spacing) : gridPoints(units.length, goal, spacing);
    slots = assignNearest(units, points);
  }

  separateSlots(slots, units, spacing);
  let sx = 0;
  let sz = 0;
  for (const slot of slots) {
    sx += slot.x;
    sz += slot.z;
  }
  const shiftX = goal.x - sx / slots.length;
  const shiftZ = goal.z - sz / slots.length;
  for (const slot of slots) {
    slot.x = clamp(slot.x + shiftX, -MOVE_LIMIT, MOVE_LIMIT);
    slot.z = clamp(slot.z + shiftZ, -MOVE_LIMIT, MOVE_LIMIT);
  }
  return slots;
}

function gridPoints(count: number, goal: { x: number; z: number }, spacing: number): { x: number; z: number }[] {
  const cols = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / cols);
  const points: { x: number; z: number }[] = [];
  for (let i = 0; i < count; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    points.push({
      x: goal.x + (col - (cols - 1) / 2) * spacing,
      z: goal.z + (row - (rows - 1) / 2) * spacing,
    });
  }
  return points;
}

function ringPoints(count: number, goal: { x: number; z: number }, spacing: number): { x: number; z: number }[] {
  const points: { x: number; z: number }[] = [];
  const center = count >= 8;
  if (center) points.push({ x: goal.x, z: goal.z });
  const ring = count - points.length;
  const radius = Math.max(spacing, (spacing * ring) / (2 * Math.PI));
  for (let i = 0; i < ring; i++) {
    const angle = (i / ring) * Math.PI * 2;
    points.push({
      x: goal.x + Math.sin(angle) * radius,
      z: goal.z + Math.cos(angle) * radius,
    });
  }
  return points;
}

function assignNearest(units: FormBody[], points: { x: number; z: number }[]): FormSlot[] {
  const left = points.map((point) => ({ ...point }));
  const slots: FormSlot[] = [];
  for (const unit of units) {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < left.length; i++) {
      const d = (left[i].x - unit.x) ** 2 + (left[i].z - unit.z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    const point = left.splice(best, 1)[0];
    slots.push({ id: unit.id, x: point.x, z: point.z });
  }
  return slots;
}

function separateSlots(slots: FormSlot[], units: FormBody[], spacing: number): void {
  const radius = new Map(units.map((unit) => [unit.id, unit.radius]));
  for (let pass = 0; pass < 8; pass++) {
    for (let i = 0; i < slots.length; i++) {
      for (let j = i + 1; j < slots.length; j++) {
        const min = Math.max(spacing * 0.85, (radius.get(slots[i].id) ?? 0.5) + (radius.get(slots[j].id) ?? 0.5) + 0.45);
        let dx = slots[j].x - slots[i].x;
        let dz = slots[j].z - slots[i].z;
        let dist = Math.hypot(dx, dz);
        if (dist >= min) continue;
        if (dist < 1e-4) {
          const angle = (i + 1) * 1.7;
          dx = Math.cos(angle);
          dz = Math.sin(angle);
          dist = 1;
        }
        const push = (min - dist) / 2;
        slots[i].x -= (dx / dist) * push;
        slots[i].z -= (dz / dist) * push;
        slots[j].x += (dx / dist) * push;
        slots[j].z += (dz / dist) * push;
      }
    }
  }
}

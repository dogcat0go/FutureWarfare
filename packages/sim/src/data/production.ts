export interface ProductionOption {
  id: 'infantry' | 'tank' | 'helicopter' | 'fighter' | 'bomber';
  displayName: string;
  cost: number;
  /** 没有兵营时不能生产。 */
  requiresBarracks: boolean;
  role: string;
  blurb: string;
}

export const PRODUCTION_CATALOG: ProductionOption[] = [
  { id: 'infantry', displayName: '步兵', cost: 30, requiresBarracks: true, role: '地面', blurb: '便宜，只能打地面' },
  { id: 'tank', displayName: '坦克', cost: 100, requiresBarracks: false, role: '地面', blurb: '厚甲炮弹，陡坡过不去' },
  { id: 'helicopter', displayName: '武装直升机', cost: 120, requiresBarracks: false, role: '低空', blurb: '贴地火箭，只打地面' },
  { id: 'fighter', displayName: '高空战机', cost: 150, requiresBarracks: false, role: '高空', blurb: '电磁波，地对空都能打' },
  { id: 'bomber', displayName: '高空轰炸机', cost: 220, requiresBarracks: false, role: '高空', blurb: '飞得最高，体型大，大范围轰炸' },
];

export type ProductionKind = ProductionOption['id'];

export const DEFAULT_LOADOUT: ProductionKind[] = PRODUCTION_CATALOG.map((option) => option.id);

export const PRODUCTION_COSTS: Record<ProductionKind, number> = {
  infantry: 30,
  tank: 100,
  helicopter: 120,
  fighter: 150,
  bomber: 220,
};

export function productionOption(id: ProductionKind): ProductionOption {
  const option = PRODUCTION_CATALOG.find((item) => item.id === id);
  if (!option) throw new Error(`Unknown production kind: ${id}`);
  return option;
}

export function normalizeProductionKind(kind: string): ProductionKind | null {
  if (kind === 'aircraft') return 'fighter';
  return PRODUCTION_CATALOG.some((option) => option.id === kind) ? kind as ProductionKind : null;
}

/** 只保留目录里有的兵种，空列表回退到默认出战。 */
export function sanitizeLoadout(raw: unknown): ProductionKind[] {
  if (!Array.isArray(raw)) return [...DEFAULT_LOADOUT];
  const kinds: ProductionKind[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const kind = normalizeProductionKind(item);
    if (kind && !kinds.includes(kind)) kinds.push(kind);
  }
  return kinds.length > 0 ? kinds : [...DEFAULT_LOADOUT];
}

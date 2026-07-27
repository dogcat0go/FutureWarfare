import type { EntityId } from '../core/types';
import { Faction } from '../core/types';

export type GameOutcome = 'playing' | 'victory' | 'defeat';

export interface ProductionCosts {
  tank: number;
  infantry: number;
  aircraft: number;
}

export const PRODUCTION_COSTS: ProductionCosts = {
  tank: 100,
  infantry: 30,
  aircraft: 150,
};

export const INITIAL_RESOURCES = 200;
export const RESOURCE_INCOME_PER_SEC = 8;

export class GameSession {
  outcome: GameOutcome = 'playing';
  paused = false;

  playerResources = INITIAL_RESOURCES;
  enemyResources = INITIAL_RESOURCES;

  playerHqId: EntityId | null = null;
  enemyHqId: EntityId | null = null;
  playerBarracksId: EntityId | null = null;
  enemyBarracksId: EntityId | null = null;

  playerBarracksAlive = true;
  enemyBarracksAlive = true;

  private enemyProductionTimer = 0;

  tickResources(dt: number): void {
    if (this.paused || this.outcome !== 'playing') return;
    this.playerResources += RESOURCE_INCOME_PER_SEC * dt;
    this.enemyResources += RESOURCE_INCOME_PER_SEC * dt;
  }

  canAfford(faction: Faction, cost: number): boolean {
    return faction === Faction.Player
      ? this.playerResources >= cost
      : this.enemyResources >= cost;
  }

  spend(faction: Faction, cost: number): boolean {
    if (!this.canAfford(faction, cost)) return false;
    if (faction === Faction.Player) {
      this.playerResources -= cost;
    } else {
      this.enemyResources -= cost;
    }
    return true;
  }

  onBuildingDestroyed(buildingId: EntityId, type: import('../components/Building').BuildingType, faction: Faction): void {
    if (type === 'hq') {
      if (faction === Faction.Player) {
        this.outcome = 'defeat';
      } else {
        this.outcome = 'victory';
      }
      return;
    }
    if (type === 'barracks') {
      if (faction === Faction.Player) {
        this.playerBarracksAlive = false;
        this.playerBarracksId = null;
      } else {
        this.enemyBarracksAlive = false;
        this.enemyBarracksId = null;
      }
    }
  }

  tickEnemyProduction(dt: number, produce: (kind: 'tank' | 'infantry' | 'aircraft') => void): void {
    if (this.paused || this.outcome !== 'playing') return;

    this.enemyProductionTimer += dt;
    if (this.enemyProductionTimer < 12) return;
    this.enemyProductionTimer = 0;

    const options: Array<'tank' | 'infantry' | 'aircraft'> = ['tank', 'aircraft'];
    if (this.enemyBarracksAlive) options.push('infantry');

    const pick = options[Math.floor(Math.random() * options.length)];
    const cost = PRODUCTION_COSTS[pick];
    if (pick === 'infantry' && !this.enemyBarracksAlive) return;
    if (!this.canAfford(Faction.Enemy, cost)) return;

    if (this.spend(Faction.Enemy, cost)) {
      produce(pick);
    }
  }
}

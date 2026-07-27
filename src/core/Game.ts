import { ECSWorld } from '../ecs/ECSWorld';

import { GameModeType, Faction } from './types';

import { GameConfig } from '../core/GameConfig';

import { SceneManager } from '../rendering/SceneManager';

import { ChunkManager } from '../world/ChunkManager';

import { TerrainProvider } from '../world/TerrainProvider';

import { UnitFactory } from '../units/UnitFactory';

import { BuildingFactory } from '../buildings/BuildingFactory';

import { MovementSystem } from '../systems/MovementSystem';

import { CombatSystem } from '../systems/CombatSystem';

import { AISystem } from '../systems/AISystem';

import { AutoTargetSystem } from '../systems/AutoTargetSystem';

import { ProjectileSystem } from '../systems/ProjectileSystem';

import { RenderSyncSystem } from '../systems/RenderSyncSystem';

import { HealthBarSystem } from '../rendering/HealthBarSystem';

import { SelectionRingSystem } from '../rendering/SelectionRingSystem';

import { InputManager, SelectionManager } from '../input/InputManager';

import { GameToast } from '../ui/GameToast';

import { FpsHud } from '../ui/FpsHud';

import { ProductionPanel } from '../ui/ProductionPanel';

import { GameOverOverlay } from '../ui/GameOverOverlay';

import { RTSMode } from '../modes/RTSMode';

import { FPSMode } from '../modes/FPSMode';

import { CombatOrderSystem } from '../systems/CombatOrderSystem';

import { GameSession, PRODUCTION_COSTS } from '../game/GameSession';

import type { ProductionKind } from '../ui/ProductionPanel';

import type { EntityId } from './types';



export class Game {

  readonly world = new ECSWorld();

  readonly sceneManager: SceneManager;

  readonly chunkManager: ChunkManager;

  readonly terrain: TerrainProvider;

  readonly input: InputManager;

  readonly selection = new SelectionManager();

  readonly session = new GameSession();



  private movementSystem: MovementSystem;

  private projectileSystem: ProjectileSystem;

  private combatSystem: CombatSystem;

  private aiSystem = new AISystem();

  private autoTargetSystem = new AutoTargetSystem();

  private renderSyncSystem = new RenderSyncSystem();

  private healthBarSystem: HealthBarSystem;

  private selectionRingSystem: SelectionRingSystem;

  private toast: GameToast;

  private unitFactory: UnitFactory;

  private buildingFactory: BuildingFactory;

  private rtsMode: RTSMode;

  private fpsMode: FPSMode;

  private combatOrderSystem = new CombatOrderSystem();

  private productionPanel: ProductionPanel;

  private gameOverOverlay: GameOverOverlay;



  private mode: GameModeType = GameModeType.RTS;

  private hudModeBadge: HTMLElement;

  private hudControls: HTMLElement;

  private fpsHud: FpsHud;

  private running = false;

  private deadBuildings = new Set<EntityId>();



  constructor(canvas: HTMLCanvasElement) {

    this.sceneManager = new SceneManager(canvas);

    this.chunkManager = new ChunkManager(this.sceneManager.scene);

    this.terrain = new TerrainProvider(this.chunkManager);

    this.input = new InputManager(canvas);

    this.unitFactory = new UnitFactory(this.world, this.sceneManager.scene, this.terrain);

    this.buildingFactory = new BuildingFactory(this.world, this.sceneManager.scene, this.terrain);

    this.movementSystem = new MovementSystem(this.terrain);

    this.projectileSystem = new ProjectileSystem(this.sceneManager.scene, this.terrain);

    this.combatSystem = new CombatSystem(this.projectileSystem);



    const selectionBox = document.getElementById('selection-box')!;

    this.hudModeBadge = document.getElementById('mode-badge')!;

    this.hudControls = document.querySelector('#hud .controls') as HTMLElement;

    this.fpsHud = new FpsHud();

    this.toast = new GameToast();

    this.healthBarSystem = new HealthBarSystem(this.sceneManager.scene);

    this.selectionRingSystem = new SelectionRingSystem(
      this.sceneManager.scene,
      this.terrain,
    );

    this.productionPanel = new ProductionPanel();

    this.gameOverOverlay = new GameOverOverlay();



    this.rtsMode = new RTSMode(

      this.world,

      this.sceneManager,

      this.input,

      this.selection,

      this.terrain,

      this.toast,

      selectionBox,

    );

    this.fpsMode = new FPSMode(

      this.world,

      this.sceneManager,

      this.input,

      this.combatSystem,

      this.terrain,

    );



    this.productionPanel.setProduceHandler((kind) => this.produceUnit(kind, Faction.Player));

    this.gameOverOverlay.setRestartHandler(() => window.location.reload());



    window.addEventListener('resize', () => this.sceneManager.resize());

  }



  async init(): Promise<void> {

    await this.spawnWorld();

    this.snapAllUnitsToTerrain();

    this.chunkManager.updateLoadedChunks(0, 0);

    this.syncAllUnitVisuals();

    this.rtsMode.selectPlayerFormation();

    this.sceneManager.resetRTSView(0, 0, this.terrain.getSurfaceHeight(0, 0));

    this.toast.info('空格暂停 · 下方面板生产单位 · 摧毁敌方基地获胜');

  }



  private syncAllUnitVisuals(): void {

    this.renderSyncSystem.update(this.world, {

      mode: GameModeType.RTS,

      possessedId: null,

    });

  }



  private async spawnWorld(): Promise<void> {

    this.session.playerHqId = this.buildingFactory.spawn('hq', Faction.Player, -35, 0);

    this.session.playerBarracksId = this.buildingFactory.spawn('barracks', Faction.Player, -30, -8);

    this.buildingFactory.spawn('anti_air', Faction.Player, -32, 7);

    this.buildingFactory.spawn('anti_air', Faction.Player, -32, -7);



    this.session.enemyHqId = this.buildingFactory.spawn('hq', Faction.Enemy, 35, 0);

    this.session.enemyBarracksId = this.buildingFactory.spawn('barracks', Faction.Enemy, 30, 8);

    this.buildingFactory.spawn('anti_air', Faction.Enemy, 32, 7);

    this.buildingFactory.spawn('anti_air', Faction.Enemy, 32, -7);



    await this.unitFactory.spawn('tank', Faction.Player, -28, 3);

    await this.unitFactory.spawn('infantry', Faction.Player, -26, -2);

    await this.unitFactory.spawn('tank', Faction.Enemy, 28, -3);

    await this.unitFactory.spawn('enemy_infantry', Faction.Enemy, 26, 2);

  }



  private snapAllUnitsToTerrain(): void {

    const entities = this.world.query('transform', 'unit');

    for (const id of entities) {

      const transform = this.world.getComponent(id, 'transform')!;

      const unit = this.world.getComponent(id, 'unit')!;

      if (unit.targetDomain === 'air') {

        transform.position.y = this.terrain.getSurfaceHeight(

          transform.position.x,

          transform.position.z,

        ) + unit.flightAltitude;

      } else {

        transform.position.y = this.terrain.getStandHeight(

          transform.position.x,

          transform.position.z,

          unit.capsuleHalfHeight,

        );

      }

    }

  }



  private async produceUnit(kind: ProductionKind, faction: Faction): Promise<void> {

    if (this.session.outcome !== 'playing') return;

    if (faction === Faction.Player && this.session.paused) return;



    if (kind === 'infantry') {

      const barracksAlive = faction === Faction.Player

        ? this.session.playerBarracksAlive

        : this.session.enemyBarracksAlive;

      if (!barracksAlive) {

        if (faction === Faction.Player) {

          this.toast.error('兵营已被摧毁，无法生产步兵');

        }

        return;

      }

    }



    const cost = PRODUCTION_COSTS[kind];

    if (!this.session.spend(faction, cost)) {

      if (faction === Faction.Player) {

        this.toast.error(`资源不足（需要 ${cost}）`);

      }

      return;

    }



    const defId = this.productionDefId(kind, faction);

    const basePos = this.getBaseSpawnPos(faction);

    const offsetX = (Math.random() - 0.5) * 8;

    const offsetZ = (Math.random() - 0.5) * 8;



    await this.unitFactory.spawn(defId, faction, basePos.x + offsetX, basePos.z + offsetZ);



    if (faction === Faction.Player) {

      const names = { tank: '坦克', infantry: '步兵', aircraft: '战机' };

      this.toast.success(`已生产 ${names[kind]}`);

    }

  }



  private productionDefId(kind: ProductionKind, faction: Faction): string {

    if (faction === Faction.Player) return kind;

    return kind === 'tank' ? 'enemy_tank'

      : kind === 'infantry' ? 'enemy_infantry'

      : 'enemy_aircraft';

  }



  private getBaseSpawnPos(faction: Faction): { x: number; z: number } {

    return faction === Faction.Player ? { x: -33, z: 0 } : { x: 33, z: 0 };

  }



  start(): void {

    if (this.running) return;

    this.running = true;



    this.sceneManager.engine.runRenderLoop(() => {

      const dt = this.sceneManager.engine.getDeltaTime() / 1000;

      const now = performance.now();

      this.update(Math.min(dt, 0.05), now);

      this.sceneManager.render();

    });

  }



  private update(dt: number, now: number): void {

    this.handlePause();

    if (this.session.outcome !== 'playing') {
      this.updateHUD();
      this.input.endFrame();
      return;
    }

    const effectiveDt = this.session.paused ? 0 : dt;



    this.handleModeSwitch();



    if (this.mode === GameModeType.RTS) {

      this.rtsMode.update();

      this.session.tickResources(effectiveDt);

      this.session.tickEnemyProduction(effectiveDt, (kind) => {

        void this.produceUnit(kind, Faction.Enemy);

      });

      this.aiSystem.update(this.world);

    } else {

      this.fpsMode.update(effectiveDt, now);

    }



    this.autoTargetSystem.update(this.world);

    this.combatOrderSystem.update(this.world);

    this.movementSystem.update(this.world, effectiveDt);

    this.projectileSystem.setVisualMode(this.mode);

    this.combatSystem.update(this.world, effectiveDt, now);

    this.projectileSystem.update(this.world, effectiveDt);

    this.renderSyncSystem.update(this.world, {

      mode: this.mode,

      possessedId: this.fpsMode.possessedId,

    });

    this.healthBarSystem.update(this.world, {

      mode: this.mode,

      possessedId: this.fpsMode.possessedId,

    });

    this.selectionRingSystem.update(this.world);

    this.checkBuildingDeaths();

    this.pruneDeadFromSelection();



    const focus = this.getWorldFocus();

    this.chunkManager.updateLoadedChunks(focus.x, focus.z);



    this.updateHUD();

    this.input.endFrame();

  }



  private handlePause(): void {
    if (this.mode !== GameModeType.RTS) return;
    if (!this.input.wasKeyPressed('Space')) return;
    const ctrl = this.input.isKeyDown('ControlLeft') || this.input.isKeyDown('ControlRight');
    const alt = this.input.isKeyDown('AltLeft') || this.input.isKeyDown('AltRight');
    if (ctrl && alt) return;
    this.session.paused = !this.session.paused;
    this.toast.info(this.session.paused ? '已暂停' : '继续游戏');
  }



  private checkBuildingDeaths(): void {

    const buildings = this.world.query('building', 'health');

    for (const id of buildings) {

      if (this.deadBuildings.has(id)) continue;

      const health = this.world.getComponent(id, 'health')!;

      if (!health.isDead) continue;



      this.deadBuildings.add(id);

      const building = this.world.getComponent(id, 'building')!;

      this.session.onBuildingDestroyed(id, building.type, building.faction);



      const renderable = this.world.getComponent(id, 'renderable');

      renderable?.root?.setEnabled(false);



      if (this.session.outcome !== 'playing') {

        this.gameOverOverlay.show(this.session.outcome === 'victory');

      }

    }

  }



  private getWorldFocus(): { x: number; z: number } {

    if (this.mode === GameModeType.FPS && this.fpsMode.possessedId != null) {

      const t = this.world.getComponent(this.fpsMode.possessedId, 'transform');

      if (t) return { x: t.position.x, z: t.position.z };

    }

    return this.sceneManager.getCameraFocus();

  }



  private handleModeSwitch(): void {

    const canvas = this.sceneManager.engine.getRenderingCanvas()!;



    if (this.input.wasKeyPressed('KeyF') && this.mode === GameModeType.RTS) {

      const target = this.selection.getFirst();

      if (target == null) {

        this.toast.error('未选中单位：请先框选编队再按 F');

        return;

      }

      if (this.fpsMode.possess(target, canvas)) {

        this.mode = GameModeType.FPS;

      }

    }



    if (this.input.wasExitFPSComboPressed() && this.mode === GameModeType.FPS) {

      const releasedId = this.fpsMode.possessedId;

      this.fpsMode.release(canvas, releasedId ?? undefined);

      this.mode = GameModeType.RTS;

      if (releasedId != null) {

        this.rtsMode.selectUnits([releasedId]);

      }

    }

  }



  private pruneDeadFromSelection(): void {

    for (const id of this.selection.getAll()) {

      const health = this.world.getComponent(id, 'health');

      if (!health || health.isDead) {

        const unit = this.world.getComponent(id, 'unit');

        if (unit) unit.selected = false;

        this.selection.selected.delete(id);

      }

    }

  }



  private updateHUD(): void {

    const chunks = this.chunkManager.getLoadedChunkCount();

    const possessed = this.fpsMode.possessedId;

    let unitInfo = '';



    if (possessed != null) {

      const unit = this.world.getComponent(possessed, 'unit');

      const health = this.world.getComponent(possessed, 'health');

      const movement = this.world.getComponent(possessed, 'movement');

      if (unit && health && movement) {

        const speed = Math.sqrt(

          movement.velocity.x ** 2 + movement.velocity.z ** 2,

        ).toFixed(1);

        unitInfo = ` | ${unit.displayName} HP ${health.current}/${health.max} 速度 ${speed}/${movement.maxSpeed} m/s`;

      }

    }



    if (this.mode === GameModeType.FPS) {

      this.hudModeBadge.textContent = `战术模式 (FPS)${unitInfo}`;

      this.hudModeBadge.className = 'mode-badge fps';

      this.hudControls.classList.add('hidden');

      this.fpsHud.setActive(true);

    } else {

      const sel = this.selection.getAll().length;

      const combatLabel = GameConfig.autoCombatEnabled ? '开' : '关';

      const pauseLabel = this.session.paused ? '暂停' : '运行';

      const attackInfo = this.getAttackOrderSummary();

      this.hudModeBadge.textContent =

        `战略模式 [${pauseLabel}] | 资源 ${Math.floor(this.session.playerResources)} | 编队 ${sel} | 自动战斗 ${combatLabel}${attackInfo} | 区块 ${chunks}${unitInfo}`;

      this.hudModeBadge.className = 'mode-badge';

      this.hudControls.classList.remove('hidden');

      this.fpsHud.setActive(false);



      this.productionPanel.update(

        this.session.playerResources,

        this.session.playerBarracksAlive,

        this.session.paused,

      );

    }

  }



  private getAttackOrderSummary(): string {

    const selected = this.selection.getAll();

    if (selected.length === 0) return '';



    let targetId: number | null = null;

    for (const id of selected) {

      const combat = this.world.getComponent(id, 'combat');

      if (combat?.targetId != null) {

        targetId = combat.targetId;

        break;

      }

    }

    if (targetId == null) return '';



    const targetUnit = this.world.getComponent(targetId, 'unit');

    const targetBuilding = this.world.getComponent(targetId, 'building');

    const targetHealth = this.world.getComponent(targetId, 'health');

    const name = targetUnit?.displayName ?? targetBuilding?.displayName;

    if (!name || !targetHealth || targetHealth.isDead) return '';



    return ` | 攻击 ${name} ${targetHealth.current}/${targetHealth.max} HP`;

  }



  dispose(): void {

    this.healthBarSystem.dispose();

    this.selectionRingSystem.dispose();

    this.projectileSystem.dispose();

    this.input.dispose();

    this.sceneManager.dispose();

  }

}



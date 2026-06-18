import { ECSWorld } from '../ecs/ECSWorld';
import { GameModeType, Faction } from './types';
import { GameConfig } from '../core/GameConfig';
import { SceneManager } from '../rendering/SceneManager';
import { ChunkManager } from '../world/ChunkManager';
import { TerrainProvider } from '../world/TerrainProvider';
import { UnitFactory } from '../units/UnitFactory';
import { MovementSystem } from '../systems/MovementSystem';
import { CombatSystem } from '../systems/CombatSystem';
import { AISystem } from '../systems/AISystem';
import { ProjectileSystem } from '../systems/ProjectileSystem';
import { RenderSyncSystem } from '../systems/RenderSyncSystem';
import { SelectionRingSystem } from '../rendering/SelectionRingSystem';
import { SelectionAreaSystem } from '../rendering/SelectionAreaSystem';
import { HealthBarSystem } from '../rendering/HealthBarSystem';
import { InputManager, SelectionManager } from '../input/InputManager';
import { GameToast } from '../ui/GameToast';
import { FpsHud } from '../ui/FpsHud';
import { RTSMode } from '../modes/RTSMode';
import { FPSMode } from '../modes/FPSMode';
import { CombatOrderSystem } from '../systems/CombatOrderSystem';
import { measureWorldExtents } from '../units/UnitModelLoader';
import { UNIT_DEFINITIONS } from '../units/UnitDefinition';

export class Game {
  readonly world = new ECSWorld();
  readonly sceneManager: SceneManager;
  readonly chunkManager: ChunkManager;
  readonly terrain: TerrainProvider;
  readonly input: InputManager;
  readonly selection = new SelectionManager();

  private movementSystem: MovementSystem;
  private projectileSystem: ProjectileSystem;
  private combatSystem: CombatSystem;
  private aiSystem = new AISystem();
  private renderSyncSystem = new RenderSyncSystem();
  private selectionRingSystem: SelectionRingSystem;
  private selectionAreaSystem: SelectionAreaSystem;
  private healthBarSystem: HealthBarSystem;
  private toast: GameToast;
  private unitFactory: UnitFactory;
  private rtsMode: RTSMode;
  private fpsMode: FPSMode;
  private combatOrderSystem = new CombatOrderSystem();

  private mode: GameModeType = GameModeType.RTS;
  private hudModeBadge: HTMLElement;
  private hudControls: HTMLElement;
  private fpsHud: FpsHud;
  private running = false;

  constructor(canvas: HTMLCanvasElement) {
    this.sceneManager = new SceneManager(canvas);
    this.chunkManager = new ChunkManager(this.sceneManager.scene);
    this.terrain = new TerrainProvider(this.chunkManager);
    this.input = new InputManager(canvas);
    this.unitFactory = new UnitFactory(this.world, this.sceneManager.scene, this.terrain);
    this.movementSystem = new MovementSystem(this.terrain);
    this.projectileSystem = new ProjectileSystem(this.sceneManager.scene);
    this.combatSystem = new CombatSystem(this.projectileSystem);

    const selectionBox = document.getElementById('selection-box')!;
    this.hudModeBadge = document.getElementById('mode-badge')!;
    this.hudControls = document.querySelector('#hud .controls') as HTMLElement;
    this.fpsHud = new FpsHud();
    this.toast = new GameToast();
    this.selectionRingSystem = new SelectionRingSystem(
      this.sceneManager.scene,
      this.terrain,
    );
    this.selectionAreaSystem = new SelectionAreaSystem(
      this.sceneManager.scene,
      this.terrain,
    );
    this.healthBarSystem = new HealthBarSystem(this.sceneManager.scene);

    this.rtsMode = new RTSMode(
      this.world,
      this.sceneManager,
      this.input,
      this.selection,
      this.terrain,
      this.toast,
      this.selectionAreaSystem,
      selectionBox,
    );
    this.fpsMode = new FPSMode(
      this.world,
      this.sceneManager,
      this.input,
      this.combatSystem,
      this.terrain,
    );

    window.addEventListener('resize', () => this.sceneManager.resize());
  }

  /** 预加载 glTF 并生成初始单位 */
  async init(): Promise<void> {
    const modelPaths = [
      ...new Set(
        Object.values(UNIT_DEFINITIONS)
          .map((d) => d.visual.modelPath)
          .filter((p): p is string => Boolean(p)),
      ),
    ];

    const { loaded, failed } = await this.unitFactory.preloadModels(modelPaths);
    if (failed.length > 0) {
      this.toast.error(
        `模型加载失败: ${failed.map((p) => p.split('/').pop()).join(', ')}。请确认 public/models 下文件存在`,
      );
    } else if (loaded.length > 0) {
      this.toast.info(`已加载 ${loaded.length} 个单位模型`);
    }

    await this.spawnInitialUnits();
    this.snapAllUnitsToTerrain();
    this.chunkManager.updateLoadedChunks(0, 0);
    this.syncAllUnitVisuals();
    this.logUnitVisualDiagnostics();
    this.rtsMode.selectPlayerFormation();
    this.sceneManager.resetRTSView(0, 0, this.terrain.getSurfaceHeight(0, 0));
  }

  /** 初始化后立即同步一次模型位置/缩放，避免首帧不可见 */
  private syncAllUnitVisuals(): void {
    const cam = this.sceneManager.rtsCamera.globalPosition;
    this.renderSyncSystem.update(this.world, {
      mode: GameModeType.RTS,
      possessedId: null,
      cameraPosition: { x: cam.x, y: cam.y, z: cam.z },
    });
  }

  private logUnitVisualDiagnostics(): void {
    const ids = this.world.query('transform', 'renderable', 'unit');
    let external = 0;
    for (const id of ids) {
      const renderable = this.world.getComponent(id, 'renderable')!;
      if (!renderable.usesExternalModel || !renderable.root) continue;
      external++;
      if (external > 2) continue;
      const unit = this.world.getComponent(id, 'unit')!;
      const pos = renderable.root.getAbsolutePosition();
      const meshCount = renderable.root.getChildMeshes(true).length;
      const scaleY = renderable.root.scaling.y;
      const ext = measureWorldExtents(renderable.root);
      console.info(
        `[Game] ${unit.displayName} mesh=${meshCount} 位置=(${pos.x.toFixed(1)}, ${pos.y.toFixed(2)}, ${pos.z.toFixed(1)}) scale=${scaleY.toFixed(3)} 显示尺寸≈${ext.maxAxis.toFixed(2)}m`,
      );
    }
    console.info(`[Game] 已挂载 glTF 的单位: ${external}/${ids.length}`);
  }

  private snapAllUnitsToTerrain(): void {
    const entities = this.world.query('transform', 'unit');
    for (const id of entities) {
      const transform = this.world.getComponent(id, 'transform')!;
      const unit = this.world.getComponent(id, 'unit')!;
      transform.position.y = this.terrain.getStandHeight(
        transform.position.x,
        transform.position.z,
        unit.radius,
      );
    }
  }

  private async spawnInitialUnits(): Promise<void> {
    const playerFormation = [
      { id: 'infantry', x: -4, z: 0 },
      { id: 'infantry', x: -2, z: 0 },
      { id: 'heavy_infantry', x: 0, z: 0 },
      { id: 'scout', x: 2, z: 0 },
      { id: 'infantry', x: 4, z: 0 },
    ];
    for (const u of playerFormation) {
      await this.unitFactory.spawn(u.id, Faction.Player, u.x, u.z);
    }

    const enemyFormation = [
      { x: 55, z: 45 },
      { x: 57, z: 45 },
      { x: 59, z: 47 },
      { x: 56, z: 49 },
      { x: 60, z: 43 },
    ];
    for (const u of enemyFormation) {
      await this.unitFactory.spawn('enemy_soldier', Faction.Enemy, u.x, u.z, Math.PI);
    }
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
    this.handleModeSwitch();

    if (this.mode === GameModeType.RTS) {
      this.rtsMode.update();
      this.aiSystem.update(this.world);
    } else {
      this.fpsMode.update(dt, now);
    }

    this.combatOrderSystem.update(this.world);
    this.movementSystem.update(this.world, dt);
    this.projectileSystem.setVisualMode(this.mode);
    this.combatSystem.update(this.world, dt, now);
    this.projectileSystem.update(this.world, dt);
    const camPos =
      this.mode === GameModeType.RTS
        ? this.sceneManager.rtsCamera.globalPosition
        : this.sceneManager.fpsCamera.globalPosition;
    this.renderSyncSystem.update(this.world, {
      mode: this.mode,
      possessedId: this.fpsMode.possessedId,
      cameraPosition: { x: camPos.x, y: camPos.y, z: camPos.z },
    });
    this.selectionRingSystem.update(this.world);
    this.selectionAreaSystem.updateFormationBounds(this.world);
    this.healthBarSystem.update(this.world);
    this.pruneDeadFromSelection();

    const focus = this.getWorldFocus();
    this.chunkManager.updateLoadedChunks(focus.x, focus.z);

    this.updateHUD();
    this.input.endFrame();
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
      const attackInfo = this.getAttackOrderSummary();
      this.hudModeBadge.textContent = `战略模式 | 编队 ${sel} 单位已选 | 自动战斗：${combatLabel}${attackInfo} | 区块 ${chunks}${unitInfo}`;
      this.hudModeBadge.className = 'mode-badge';
      this.hudControls.classList.remove('hidden');
      this.fpsHud.setActive(false);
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
    const targetHealth = this.world.getComponent(targetId, 'health');
    if (!targetUnit || !targetHealth || targetHealth.isDead) return '';

    return ` | 攻击 ${targetUnit.displayName} ${targetHealth.current}/${targetHealth.max} HP`;
  }

  dispose(): void {
    this.selectionRingSystem.dispose();
    this.selectionAreaSystem.dispose();
    this.healthBarSystem.dispose();
    this.projectileSystem.dispose();
    this.input.dispose();
    this.sceneManager.dispose();
  }
}

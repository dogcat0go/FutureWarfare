import { Matrix, type AbstractMesh, type TransformNode } from '@babylonjs/core';
import type { ECSWorld } from '../ecs/ECSWorld';
import type { EntityId } from '../core/types';
import { Faction, GameModeType } from '../core/types';
import type { InputManager, SelectionManager } from '../input/InputManager';
import type { SceneManager } from '../rendering/SceneManager';
import type { TerrainProvider } from '../world/TerrainProvider';
import { FormationPlanner } from '../formation/FormationPlanner';
import { clientToPickCoords } from '../utils/canvasCoords';
import {
  getMeshScreenBounds,
  getNodeScreenBounds,
  normalizeScreenRect,
  screenRectsOverlap,
} from '../utils/screenProjection';
import type { GameToast } from '../ui/GameToast';
import type { SelectionAreaSystem } from '../rendering/SelectionAreaSystem';

export type FormationMoveResult =
  | { ok: true; unitCount: number }
  | { ok: false; reason: string };

export type AttackOrderResult =
  | { ok: true; unitCount: number; targetName: string }
  | { ok: false; reason: string };

const DRAG_THRESHOLD_PX = 5;

/**
 * 战略模式：框选、点选、编队选择与移动
 */
export class RTSMode {
  private dragStart: { clientX: number; clientY: number } | null = null;
  private isDragging = false;
  private activePointerId: number | null = null;
  private selectionBox: HTMLElement;

  constructor(
    private world: ECSWorld,
    private sceneManager: SceneManager,
    private input: InputManager,
    private selection: SelectionManager,
    private terrain: TerrainProvider,
    private toast: GameToast,
    private selectionArea: SelectionAreaSystem,
    selectionBoxEl: HTMLElement,
  ) {
    this.selectionBox = selectionBoxEl;
    this.setupPointerEvents();
  }

  selectPlayerFormation(): void {
    this.clearSelection();
    const entities = this.world.query('unit');
    for (const id of entities) {
      const unit = this.world.getComponent(id, 'unit')!;
      const health = this.world.getComponent(id, 'health');
      if (unit.faction === Faction.Player && !health?.isDead) {
        this.selectEntity(id);
      }
    }
  }

  selectUnits(ids: EntityId[], additive = false): void {
    if (!additive) this.clearSelection();
    for (const id of ids) {
      const unit = this.world.getComponent(id, 'unit');
      if (unit?.faction === Faction.Player) {
        this.selectEntity(id);
      }
    }
  }

  private getCanvas(): HTMLCanvasElement {
    return this.sceneManager.engine.getRenderingCanvas()!;
  }

  private toPick(clientX: number, clientY: number): { x: number; y: number } {
    return clientToPickCoords(
      this.getCanvas(),
      this.sceneManager.engine,
      clientX,
      clientY,
    );
  }

  private setupPointerEvents(): void {
    const canvas = this.getCanvas();

    canvas.addEventListener('pointerdown', (e) => {
      if (this.sceneManager.getActiveMode() !== GameModeType.RTS) return;
      if (e.button !== 0) return;

      this.activePointerId = e.pointerId;
      this.isDragging = false;
      this.dragStart = { clientX: e.clientX, clientY: e.clientY };
      canvas.setPointerCapture(e.pointerId);
      e.preventDefault();
    });

    canvas.addEventListener('pointermove', (e) => {
      if (this.activePointerId !== e.pointerId || !this.dragStart) return;
      if (this.sceneManager.getActiveMode() !== GameModeType.RTS) return;

      const dx = Math.abs(e.clientX - this.dragStart.clientX);
      const dy = Math.abs(e.clientY - this.dragStart.clientY);
      if (dx > DRAG_THRESHOLD_PX || dy > DRAG_THRESHOLD_PX) {
        this.isDragging = true;
      }

      if (!this.isDragging) return;

      const x1 = Math.min(this.dragStart.clientX, e.clientX);
      const y1 = Math.min(this.dragStart.clientY, e.clientY);
      const x2 = Math.max(this.dragStart.clientX, e.clientX);
      const y2 = Math.max(this.dragStart.clientY, e.clientY);
      this.selectionBox.style.display = 'block';
      this.selectionBox.style.left = `${x1}px`;
      this.selectionBox.style.top = `${y1}px`;
      this.selectionBox.style.width = `${x2 - x1}px`;
      this.selectionBox.style.height = `${y2 - y1}px`;

      this.updateDragAreaPreview(e.clientX, e.clientY);
    });

    const finishPointer = (e: PointerEvent): void => {
      if (this.activePointerId !== e.pointerId) return;
      if (this.sceneManager.getActiveMode() !== GameModeType.RTS) {
        this.resetDragState(canvas);
        return;
      }

      if (this.dragStart) {
        const additive = e.shiftKey;
        const startPick = this.toPick(this.dragStart.clientX, this.dragStart.clientY);
        const endPick = this.toPick(e.clientX, e.clientY);

        if (this.isDragging) {
          this.boxSelect(startPick.x, startPick.y, endPick.x, endPick.y, additive);
        } else {
          this.pickSelect(startPick.x, startPick.y, additive);
        }
      }

      this.resetDragState(canvas);
    };

    canvas.addEventListener('pointerup', finishPointer);
    canvas.addEventListener('pointercancel', finishPointer);

    canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.sceneManager.getActiveMode() !== GameModeType.RTS) return;
      const pick = this.toPick(e.clientX, e.clientY);
      const enemyId = this.pickEnemyUnit(pick.x, pick.y);
      if (enemyId != null) {
        this.issueAttackCommand(enemyId);
      } else {
        this.issueFormationMoveCommand(pick.x, pick.y);
      }
    });
  }

  private resetDragState(canvas: HTMLCanvasElement): void {
    if (this.activePointerId != null) {
      try {
        canvas.releasePointerCapture(this.activePointerId);
      } catch {
        // 已释放
      }
    }
    this.activePointerId = null;
    this.dragStart = null;
    this.isDragging = false;
    this.selectionBox.style.display = 'none';
    this.selectionArea.hideDragArea();
  }

  private pickSelect(pickX: number, pickY: number, additive: boolean): void {
    const pick = this.sceneManager.scene.pick(
      pickX,
      pickY,
      (mesh) => this.isPlayerUnitMesh(mesh),
    );

    if (!pick?.hit || !pick.pickedMesh) {
      if (!additive) this.clearSelection();
      return;
    }

    const entityId = this.meshToEntity(pick.pickedMesh);
    if (entityId == null) {
      if (!additive) this.clearSelection();
      return;
    }

    const health = this.world.getComponent(entityId, 'health');
    if (health?.isDead) {
      if (!additive) this.clearSelection();
      this.toast.info('该单位已阵亡，无法选中');
      return;
    }

    if (!additive) this.clearSelection();
    this.selectEntity(entityId);
    this.toast.info('已选中 1 个单位');
  }

  private boxSelect(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    additive: boolean,
  ): void {
    const scene = this.sceneManager.scene;
    const engine = this.sceneManager.engine;
    const camera = this.sceneManager.rtsCamera;
    const selectRect = normalizeScreenRect(x1, y1, x2, y2);

    const selected: EntityId[] = [];
    const entities = this.world.query('transform', 'renderable', 'unit');

    for (const id of entities) {
      const unit = this.world.getComponent(id, 'unit')!;
      if (unit.faction !== Faction.Player) continue;
      const health = this.world.getComponent(id, 'health');
      if (health?.isDead) continue;

      const renderable = this.world.getComponent(id, 'renderable')!;
      const visualMesh = renderable.root;
      if (!visualMesh) continue;

      const bounds = getNodeScreenBounds(visualMesh, scene, camera, engine);
      if (!bounds) continue;

      if (screenRectsOverlap(selectRect, bounds)) {
        selected.push(id);
      }
    }

    if (!additive) this.clearSelection();
    for (const id of selected) this.selectEntity(id);

    if (selected.length > 0) {
      this.toast.success(`已框选 ${selected.length} 个单位`);
    } else {
      this.toast.info('框选区域内没有己方单位');
    }
  }

  private updateDragAreaPreview(clientX: number, clientY: number): void {
    if (!this.dragStart) return;

    const corners = [
      this.toPick(this.dragStart.clientX, this.dragStart.clientY),
      this.toPick(clientX, this.dragStart.clientY),
      this.toPick(clientX, clientY),
      this.toPick(this.dragStart.clientX, clientY),
    ];

    const worldPts: { x: number; z: number }[] = [];
    for (const c of corners) {
      const w = this.pickTerrain(c.x, c.y);
      if (w) worldPts.push(w);
    }

    if (worldPts.length < 2) {
      this.selectionArea.hideDragArea();
      return;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of worldPts) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);
    }

    this.selectionArea.showDragArea(minX, maxX, minZ, maxZ);
  }

  private pruneDeadFromSelection(selected: EntityId[], alive: EntityId[]): void {
    const aliveSet = new Set(alive);
    for (const id of selected) {
      if (!aliveSet.has(id)) {
        const unit = this.world.getComponent(id, 'unit');
        if (unit) unit.selected = false;
        this.selection.selected.delete(id);
      }
    }
  }

  issueFormationMoveCommand(pickX: number, pickY: number): FormationMoveResult {
    if (this.sceneManager.getActiveMode() !== GameModeType.RTS) {
      const reason = '当前为战术模式，请先 Ctrl+Alt+Space 退出 FPS';
      this.toast.error(reason);
      return { ok: false, reason };
    }

    const selected = this.selection.getAll();
    if (selected.length === 0) {
      const reason = '未选中编队：请左键框选或点击己方单位';
      this.toast.error(reason);
      return { ok: false, reason };
    }

    const alive = selected.filter((id) => {
      const health = this.world.getComponent(id, 'health');
      return health && !health.isDead;
    });
    if (alive.length === 0) {
      const reason =
        '选中的单位均已阵亡。请刷新页面重新开始';
      this.toast.error(reason);
      return { ok: false, reason };
    }

    const deadCount = selected.length - alive.length;
    if (deadCount > 0) {
      this.toast.info(`${deadCount} 个阵亡单位已跳过，${alive.length} 个单位继续移动`);
      this.pruneDeadFromSelection(selected, alive);
    }

    const pick = this.pickTerrain(pickX, pickY);
    if (!pick) {
      const reason = '无法识别地面位置：请将鼠标指向地形（绿色地面）再右键';
      this.toast.error(reason);
      return { ok: false, reason };
    }

    const slots = FormationPlanner.planMove(this.world, alive, pick, this.terrain);
    if (slots.length === 0) {
      const reason = '编队指令生成失败';
      this.toast.error(reason);
      return { ok: false, reason };
    }

    let assigned = 0;
    for (const slot of slots) {
      const movement = this.world.getComponent(slot.entityId, 'movement');
      if (!movement) continue;
      movement.moveTarget = { ...slot.moveTarget };
      movement.faceTarget = { ...slot.faceTarget };
      movement.velocity = { x: 0, y: 0, z: 0 };
      const combat = this.world.getComponent(slot.entityId, 'combat');
      if (combat) combat.targetId = null;
      assigned++;
    }

    if (assigned === 0) {
      const reason = '单位缺少移动组件，无法执行编队移动';
      this.toast.error(reason);
      return { ok: false, reason };
    }

    this.toast.success(`编队移动：${assigned} 个单位前往目标`);
    return { ok: true, unitCount: assigned };
  }

  issueAttackCommand(targetId: EntityId): AttackOrderResult {
    if (this.sceneManager.getActiveMode() !== GameModeType.RTS) {
      const reason = '当前为战术模式，请先 Ctrl+Alt+Space 退出 FPS';
      this.toast.error(reason);
      return { ok: false, reason };
    }

    const targetUnit = this.world.getComponent(targetId, 'unit');
    const targetHealth = this.world.getComponent(targetId, 'health');
    if (!targetUnit || targetUnit.faction !== Faction.Enemy) {
      const reason = '只能攻击敌方单位';
      this.toast.error(reason);
      return { ok: false, reason };
    }
    if (!targetHealth || targetHealth.isDead) {
      const reason = '目标已阵亡';
      this.toast.error(reason);
      return { ok: false, reason };
    }

    const selected = this.selection.getAll();
    if (selected.length === 0) {
      const reason = '未选中编队：请先框选己方单位再右键点击敌人';
      this.toast.error(reason);
      return { ok: false, reason };
    }

    const alive = selected.filter((id) => {
      const health = this.world.getComponent(id, 'health');
      const unit = this.world.getComponent(id, 'unit');
      return health && !health.isDead && unit?.faction === Faction.Player;
    });
    if (alive.length === 0) {
      const reason = '选中的单位均已阵亡，无法攻击';
      this.toast.error(reason);
      return { ok: false, reason };
    }

    let assigned = 0;
    for (const id of alive) {
      const combat = this.world.getComponent(id, 'combat');
      const movement = this.world.getComponent(id, 'movement');
      if (!combat || !movement) continue;
      combat.targetId = targetId;
      movement.moveTarget = null;
      movement.faceTarget = null;
      assigned++;
    }

    if (assigned === 0) {
      const reason = '单位缺少战斗组件，无法下达攻击指令';
      this.toast.error(reason);
      return { ok: false, reason };
    }

    this.toast.success(
      `${assigned} 个单位正在攻击 ${targetUnit.displayName}（${targetHealth.current}/${targetHealth.max} HP）`,
    );
    return { ok: true, unitCount: assigned, targetName: targetUnit.displayName };
  }

  private pickEnemyUnit(pickX: number, pickY: number): EntityId | null {
    const pick = this.sceneManager.scene.pick(
      pickX,
      pickY,
      (mesh) => this.isEnemyUnitMesh(mesh),
    );
    if (!pick?.hit || !pick.pickedMesh) return null;
    return this.meshToEntity(pick.pickedMesh);
  }

  private isEnemyUnitMesh(mesh: AbstractMesh): boolean {
    const entityId = this.meshToEntity(mesh);
    if (entityId == null) return false;
    const unit = this.world.getComponent(entityId, 'unit');
    const health = this.world.getComponent(entityId, 'health');
    return unit?.faction === Faction.Enemy && !health?.isDead;
  }

  private pickTerrain(pickX: number, pickY: number): { x: number; z: number } | null {
    const scene = this.sceneManager.scene;

    const chunkPick = scene.pick(pickX, pickY, (mesh) =>
      mesh.name.startsWith('chunk_'),
    );
    if (chunkPick?.hit && chunkPick.pickedPoint) {
      return { x: chunkPick.pickedPoint.x, z: chunkPick.pickedPoint.z };
    }

    const anyGroundPick = scene.pick(pickX, pickY, (mesh) =>
      !this.isPlayerUnitMesh(mesh) &&
      !mesh.name.startsWith('selection_ring_') &&
      !mesh.name.startsWith('selection_'),
    );
    if (anyGroundPick?.hit && anyGroundPick.pickedPoint) {
      return { x: anyGroundPick.pickedPoint.x, z: anyGroundPick.pickedPoint.z };
    }

    const ray = scene.createPickingRay(
      pickX,
      pickY,
      Matrix.Identity(),
      this.sceneManager.rtsCamera,
    );

    return this.raycastHeightField(ray.origin, ray.direction);
  }

  private raycastHeightField(
    origin: { x: number; y: number; z: number },
    direction: { x: number; y: number; z: number },
  ): { x: number; z: number } | null {
    const maxDist = 800;
    const steps = 200;
    let prevDiff = origin.y - this.terrain.getSurfaceHeight(origin.x, origin.z);

    for (let i = 1; i <= steps; i++) {
      const t = (i / steps) * maxDist;
      const x = origin.x + direction.x * t;
      const z = origin.z + direction.z * t;
      const y = origin.y + direction.y * t;
      const surface = this.terrain.getSurfaceHeight(x, z);
      const diff = y - surface;

      if (prevDiff > 0 && diff <= 0) {
        return { x, z };
      }
      prevDiff = diff;
    }

    return null;
  }

  private isPlayerUnitMesh(mesh: AbstractMesh): boolean {
    const entityId = this.meshToEntity(mesh);
    if (entityId == null) return false;
    const unit = this.world.getComponent(entityId, 'unit');
    return unit?.faction === Faction.Player;
  }

  private meshToEntity(mesh: AbstractMesh): EntityId | null {
    const metaId = mesh.metadata?.entityId;
    if (typeof metaId === 'number') return metaId;

    let node = mesh.parent;
    while (node) {
      const id = node.metadata?.entityId;
      if (typeof id === 'number') return id;
      node = node.parent;
    }

    for (const id of this.world.query('renderable')) {
      const root = this.world.getComponent(id, 'renderable')!.root;
      if (!root) continue;
      if (root === mesh) return id;
      if (root.getChildMeshes(false).includes(mesh)) return id;
    }
    return null;
  }

  clearSelection(): void {
    for (const id of this.selection.getAll()) {
      const unit = this.world.getComponent(id, 'unit');
      if (unit) unit.selected = false;
    }
    this.selection.clear();
  }

  private selectEntity(id: EntityId): void {
    const unit = this.world.getComponent(id, 'unit');
    if (unit) unit.selected = true;
    this.selection.add(id);
  }

  update(): void {}
}

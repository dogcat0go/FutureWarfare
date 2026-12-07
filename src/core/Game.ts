import { ECSWorld } from '../ecs/ECSWorld';
import { Faction } from './types';
import { SceneManager } from '../rendering/SceneManager';
import { ChunkManager } from '../world/ChunkManager';
import { TerrainProvider } from '../world/TerrainProvider';
import { UnitFactory } from '../units/UnitFactory';
import { BuildingFactory } from '../buildings/BuildingFactory';
import { RenderSyncSystem } from '../systems/RenderSyncSystem';
import { HealthBarSystem } from '../rendering/HealthBarSystem';
import { SelectionRingSystem } from '../rendering/SelectionRingSystem';
import { InputManager, SelectionManager } from '../input/InputManager';
import { GameToast } from '../ui/GameToast';
import { ProductionPanel } from '../ui/ProductionPanel';
import { GameOverOverlay } from '../ui/GameOverOverlay';
import { RTSMode } from '../modes/RTSMode';
import { InterpBuffer } from '../net/InterpBuffer';
import { NetClient, defaultWsUrl } from '../net/NetClient';
import { WorldView } from '../view/WorldView';
import { ProjectileView } from '../view/ProjectileView';
import { OrderMarkers } from '../view/OrderMarkers';
import { getUnitDefinition, planFormation, type ProductionKind, type Snapshot } from '@fw/sim';

export class Game {
  readonly world = new ECSWorld();
  readonly sceneManager: SceneManager;
  readonly chunkManager: ChunkManager;
  readonly terrain: TerrainProvider;
  readonly input: InputManager;
  readonly selection = new SelectionManager();

  private renderSync = new RenderSyncSystem();
  private healthBars: HealthBarSystem;
  private rings: SelectionRingSystem;
  private toast: GameToast;
  private unitFactory: UnitFactory;
  private buildingFactory: BuildingFactory;
  private rtsMode: RTSMode;
  private productionPanel: ProductionPanel;
  private gameOverOverlay: GameOverOverlay;
  private net = new NetClient();
  private interp = new InterpBuffer();
  private view: WorldView;
  private projectiles: ProjectileView;
  private markers: OrderMarkers;
  private hudBadge: HTMLElement;
  private lobby: HTMLElement;
  private lobbyStatus: HTMLElement;
  private roomLabel: HTMLElement;
  private latest: Snapshot | null = null;
  private running = false;
  private outcomeShown = false;
  private focused = false;
  private commandUnits = new Map<number, number[]>();

  constructor(canvas: HTMLCanvasElement) {
    this.sceneManager = new SceneManager(canvas);
    this.chunkManager = new ChunkManager(this.sceneManager.scene);
    this.terrain = new TerrainProvider(this.chunkManager);
    this.input = new InputManager(canvas);
    this.unitFactory = new UnitFactory(this.world, this.sceneManager.scene, this.terrain);
    this.buildingFactory = new BuildingFactory(this.world, this.sceneManager.scene);
    this.toast = new GameToast();
    this.healthBars = new HealthBarSystem(this.sceneManager.scene);
    this.rings = new SelectionRingSystem(this.sceneManager.scene, this.terrain);
    this.productionPanel = new ProductionPanel();
    this.gameOverOverlay = new GameOverOverlay();
    this.view = new WorldView(this.world, this.unitFactory, this.buildingFactory, this.selection);
    this.projectiles = new ProjectileView(this.sceneManager.scene, this.terrain);
    this.markers = new OrderMarkers(this.sceneManager.scene, this.terrain);
    this.hudBadge = document.getElementById('mode-badge')!;
    this.lobby = document.getElementById('lobby')!;
    this.lobbyStatus = document.getElementById('lobby-status')!;
    this.roomLabel = document.getElementById('room-label')!;

    const selectionBox = document.getElementById('selection-box')!;
    this.rtsMode = new RTSMode(
      this.world,
      this.sceneManager,
      this.input,
      this.selection,
      this.terrain,
      this.toast,
      selectionBox,
    );
    this.rtsMode.onMove = (ids, x, z, queue) => {
      this.orderMove(ids, x, z, queue, false);
    };
    this.rtsMode.onAttackMove = (ids, x, z, queue) => {
      this.orderMove(ids, x, z, queue, true);
    };
    this.rtsMode.onStop = (ids) => {
      this.view.dropOrder(ids);
      this.markers.hideMove();
      const seq = this.net.sendCommand({ type: 'stop', unitIds: ids });
      this.commandUnits.set(seq, ids);
    };
    this.rtsMode.onAttack = (entityIds, targetId) => {
      this.view.dropOrder(entityIds);
      this.markers.showAttack(targetId);
      const seq = this.net.sendCommand({ type: 'attack', entityIds, targetId });
      this.commandUnits.set(seq, entityIds);
    };

    this.productionPanel.setProduceHandler((kind) => this.produce(kind));
    this.gameOverOverlay.setRestartHandler(() => {
      NetClient.clearSaved();
      window.location.reload();
    });

    this.net.onStatus = (text) => {
      this.lobbyStatus.textContent = text;
    };
    this.net.onSystem = (text) => this.toast.info(text);
    this.net.onReject = (reason) => {
      this.toast.error(reason);
      this.lobbyStatus.textContent = reason;
      this.lobby.classList.remove('hidden');
    };
    this.net.onAck = (seq) => {
      this.commandUnits.delete(seq);
    };
    this.net.onNack = (seq, _tick, reason) => {
      const ids = this.commandUnits.get(seq);
      if (ids) this.view.dropOrder(ids);
      this.commandUnits.delete(seq);
      this.toast.error(reason);
    };
    this.net.onWelcome = (message) => {
      this.outcomeShown = false;
      this.focused = false;
      this.rtsMode.localFaction = message.seat === 'enemy' ? Faction.Enemy : Faction.Player;
      this.roomLabel.textContent = `房间 ${message.roomId} · ${message.seat === 'player' ? '蓝方' : '红方'}`;
      this.lobby.classList.add('hidden');
      this.toast.info(message.seat === 'player' ? '你是蓝方（西侧）' : '你是红方（东侧）');
    };
    this.net.onSnapshot = (snapshot) => {
      this.latest = snapshot;
      this.interp.push(snapshot);
    };

    document.getElementById('quick-match')!.addEventListener('click', () => {
      this.lobbyStatus.textContent = '正在匹配…';
      this.net.join();
    });
    document.getElementById('join-room')!.addEventListener('click', () => {
      const code = (document.getElementById('room-code') as HTMLInputElement).value;
      if (!code.trim()) {
        this.toast.error('请输入房间号');
        return;
      }
      this.lobbyStatus.textContent = `正在加入 ${code.trim().toUpperCase()}…`;
      this.net.join(code);
    });

    window.addEventListener('resize', () => this.sceneManager.resize());
    this.chunkManager.updateLoadedChunks(0, 0);
    this.sceneManager.resetRTSView(0, 0, this.terrain.getSurfaceHeight(0, 0));
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.net.connect(defaultWsUrl());
    const saved = NetClient.loadSaved();
    if (saved) {
      this.lobbyStatus.textContent = `正在重连房间 ${saved.roomId}…`;
      this.net.join(saved.roomId, saved.token);
    }

    this.sceneManager.engine.runRenderLoop(() => {
      const now = performance.now();
      const sample = this.interp.sample(now);
      if (sample) {
        this.view.apply(sample, now);
        this.projectiles.sync(sample.state.events, sample.state.projectiles);
        this.projectiles.update(sample.renderTick, now);
        this.maybeFocus(sample.state);
        this.updateOutcome(sample.state);
        this.updateHud(sample.state);
      }
      this.rtsMode.update();
      this.markers.update(this.world);
      this.renderSync.update(this.world);
      this.healthBars.update(this.world);
      this.rings.update(this.world);
      const focus = this.sceneManager.getCameraFocus();
      this.chunkManager.updateLoadedChunks(focus.x, focus.z);
      this.input.endFrame();
      this.sceneManager.render();
    });
  }

  private orderMove(ids: number[], x: number, z: number, queue: boolean, attackMove: boolean): void {
    if (!queue) {
      const bodies = ids.flatMap((id) => {
        const transform = this.world.getComponent(id, 'transform');
        const unit = this.world.getComponent(id, 'unit');
        if (!transform || !unit) return [];
        return [{ id, x: transform.position.x, z: transform.position.z, radius: unit.radius, yaw: transform.yaw }];
      });
      const slots = planFormation(bodies, { x, z });
      this.view.noteOrder(slots.map((slot) => {
        const unit = this.world.getComponent(slot.id, 'unit');
        const speed = unit ? getUnitDefinition(unit.definitionId).movement.maxSpeed : 4;
        return { id: slot.id, x: slot.x, z: slot.z, speed };
      }));
    }
    if (attackMove) this.markers.showAttackMove(x, z);
    else this.markers.showMove(x, z);
    const seq = this.net.sendCommand({
      type: attackMove ? 'attackMove' : 'move',
      unitIds: ids,
      x,
      z,
      queue,
    });
    this.commandUnits.set(seq, ids);
  }

  private produce(kind: ProductionKind): void {
    if (!this.latest || this.latest.phase !== 'playing') return;
    this.net.sendCommand({ type: 'produce', kind });
  }

  private maybeFocus(snapshot: Snapshot): void {
    if (this.focused || snapshot.phase === 'waiting') return;
    const home = this.rtsMode.localFaction === Faction.Enemy ? 30 : -30;
    this.sceneManager.resetRTSView(home, 0, this.terrain.getSurfaceHeight(home, 0));
    this.rtsMode.selectPlayerFormation();
    this.focused = true;
  }

  private updateOutcome(snapshot: Snapshot): void {
    if (snapshot.phase !== 'finished' || this.outcomeShown) return;
    this.outcomeShown = true;
    const mine = this.rtsMode.localFaction;
    this.gameOverOverlay.show(snapshot.winner === mine);
  }

  private updateHud(snapshot: Snapshot): void {
    const mine = this.rtsMode.localFaction === Faction.Enemy ? 'enemy' : 'player';
    const resources = snapshot.resources[mine];
    const barracks = snapshot.barracks[mine];
    const phase = snapshot.phase === 'waiting' ? '等待对手' : snapshot.phase === 'finished' ? '对局结束' : '交战中';
    const selected = this.selection.getAll().length;
    this.hudBadge.textContent = `${phase} | 资源 ${Math.floor(resources)} | 选中 ${selected} | tick ${snapshot.tick}`;
    this.productionPanel.update(resources, barracks, snapshot.phase !== 'playing');
  }

  dispose(): void {
    this.net.close();
    this.projectiles.dispose();
    this.healthBars.dispose();
    this.rings.dispose();
    this.input.dispose();
    this.sceneManager.dispose();
  }
}

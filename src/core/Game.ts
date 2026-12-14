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
import { CapturePointView } from '../view/CapturePointView';
import { SceneInstrumentation } from '@babylonjs/core';
import {
  CAPTURE_POINTS,
  RESOURCE_INCOME_PER_SEC,
  Simulation,
  createCombat,
  createHealth,
  createMovement,
  createOrders,
  createTransform,
  createUnit,
  getUnitDefinition,
  planFormation,
  type ClientCommand,
  sampleTerrainHeight,
  unitCapsuleHalfHeight,
  type MatchSummary,
  type ProductionKind,
  type Snapshot,
} from '@fw/sim';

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
  private capturePoints: CapturePointView;
  private hudBadge: HTMLElement;
  private lobby: HTMLElement;
  private lobbyStatus: HTMLElement;
  private roomLabel: HTMLElement;
  private latest: Snapshot | null = null;
  private running = false;
  private outcomeShown = false;
  private focused = false;
  private commandUnits = new Map<number, number[]>();
  private mode: { kind: 'ai'; difficulty: 'easy' | 'normal' } | { kind: 'pvp' } | null = null;
  private queueSince = 0;
  private summary: MatchSummary | null = null;
  private surrenderArmed = 0;
  private crowdSim: Simulation | null = null;
  private fillAiButton: HTMLButtonElement;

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
    this.capturePoints = new CapturePointView(this.sceneManager.scene, this.terrain);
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
      this.dispatch({ type: 'stop', unitIds: ids }, ids);
    };
    this.rtsMode.onAttack = (entityIds, targetId) => {
      this.view.dropOrder(entityIds);
      this.markers.showAttack(targetId);
      this.dispatch({ type: 'attack', entityIds, targetId }, entityIds);
    };

    this.productionPanel.setProduceHandler((kind) => this.produce(kind));
    this.gameOverOverlay.setRestartHandler(() => this.rematch());
    this.gameOverOverlay.setMenuHandler(() => this.returnToMenu());
    this.fillAiButton = document.getElementById('fill-ai') as HTMLButtonElement;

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
      this.resetView();
      this.outcomeShown = false;
      this.focused = false;
      this.summary = null;
      this.gameOverOverlay.hide();
      this.rtsMode.localFaction = message.seat === 'enemy' ? Faction.Enemy : Faction.Player;
      const side = message.seat === 'player' ? '蓝方' : '红方';
      this.roomLabel.textContent = `房间 ${message.roomId} · ${side}`;
      this.toast.info(message.seat === 'player' ? '你是蓝方（西侧）' : '你是红方（东侧）');
    };
    this.net.onSummary = (summary) => {
      this.summary = summary;
      if (this.latest?.phase === 'finished') {
        this.outcomeShown = false;
        this.presentOutcome();
      }
    };
    this.net.onSnapshot = (snapshot) => {
      this.latest = snapshot;
      this.interp.push(snapshot);
    };

    document.getElementById('ai-easy')!.addEventListener('click', () => this.startAi('easy'));
    document.getElementById('ai-normal')!.addEventListener('click', () => this.startAi('normal'));
    document.getElementById('quick-match')!.addEventListener('click', () => {
      this.mode = { kind: 'pvp' };
      this.queueSince = performance.now();
      this.fillAiButton.hidden = true;
      this.lobbyStatus.textContent = '正在匹配…';
      this.net.join();
    });
    this.fillAiButton.addEventListener('click', () => {
      this.mode = { kind: 'ai', difficulty: 'normal' };
      this.fillAiButton.hidden = true;
      this.lobbyStatus.textContent = '改为和电脑打（普通）…';
      this.net.fillAi('normal');
    });
    document.getElementById('surrender-btn')!.addEventListener('click', () => this.surrender());
    document.getElementById('join-room')!.addEventListener('click', () => {
      const code = (document.getElementById('room-code') as HTMLInputElement).value;
      if (!code.trim()) {
        this.toast.error('请输入房间号');
        return;
      }
      this.mode = { kind: 'pvp' };
      this.queueSince = performance.now();
      this.fillAiButton.hidden = true;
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
        this.capturePoints.sync(sample.state.points);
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

  /** 本地把 60 对 60 的交战画出来，并记下绘制耗时。打开 /?crowd=1 。 */
  startCrowd(): void {
    if (this.running) return;
    this.running = true;
    this.focused = true;
    this.lobby.classList.add('hidden');
    this.roomLabel.textContent = '60 对 60 交战。左键框选蓝方，右键地面移动';
    const sim = new Simulation(7);
    this.crowdSim = sim;
    sim.setupMatch();
    sim.startMatch();
    for (const faction of [Faction.Player, Faction.Enemy]) {
      const have = sim.world.query('unit').filter((id) => sim.world.getComponent(id, 'unit')!.faction === faction).length;
      const sign = faction === Faction.Player ? -1 : 1;
      for (let i = have; i < 60; i++) {
        const def = getUnitDefinition(faction === Faction.Enemy ? 'enemy_infantry' : 'infantry');
        const x = sign * (8 + (i % 10) * 2.2);
        const z = -10 + Math.floor(i / 10) * 2.2;
        const id = sim.world.createEntity();
        const capsule = unitCapsuleHalfHeight(def.radius, def.heightScale);
        const weapon = { ...def.weapon, damageMultipliers: def.weapon.damageMultipliers ? { ...def.weapon.damageMultipliers } : undefined };
        sim.world.addComponent(id, 'transform', createTransform(x, sampleTerrainHeight(x, z) + capsule, z, faction === Faction.Player ? Math.PI / 2 : -Math.PI / 2));
        sim.world.addComponent(id, 'movement', createMovement(def.movement));
        sim.world.addComponent(id, 'health', createHealth(def.health, def.armor));
        sim.world.addComponent(id, 'combat', createCombat(weapon));
        sim.world.addComponent(id, 'unit', createUnit(def.id, def.displayName, faction, def.radius, def.mass, capsule, def.category, def.targetDomain, def.flightAltitude, def.aggroRange));
        sim.world.addComponent(id, 'orders', createOrders());
      }
    }
    const alive = (faction: Faction) => sim.world.query('unit', 'health').filter((id) => {
      const unit = sim.world.getComponent(id, 'unit')!;
      const health = sim.world.getComponent(id, 'health')!;
      return unit.faction === faction && !health.isDead;
    });
    sim.submit(Faction.Player, { type: 'attackMove', unitIds: alive(Faction.Player), x: 10, z: 0 });
    sim.submit(Faction.Enemy, { type: 'attackMove', unitIds: alive(Faction.Enemy), x: -10, z: 0 });
    this.latest = sim.snapshot();
    this.interp.push(this.latest);
    this.sceneManager.resetRTSView(0, -2, this.terrain.getSurfaceHeight(0, -2));
    this.sceneManager.rtsCamera.radius = 96;

    const instrumentation = new SceneInstrumentation(this.sceneManager.scene);
    instrumentation.captureFrameTime = true;
    const renderMs: number[] = [];
    const viewMs: number[] = [];
    const simMs: number[] = [];
    const frameMs: number[] = [];
    let drawCalls = 0;
    let meshes = 0;
    let units = 0;
    let shots = 0;
    let acc = 0;
    let last = performance.now();
    const warmupUntil = last + 2000;
    const measureUntil = warmupUntil + 8000;
    let reported = false;

    this.sceneManager.engine.runRenderLoop(() => {
      const now = performance.now();
      const frameStart = now;
      acc += Math.min(0.1, (now - last) / 1000);
      last = now;
      const simStarted = performance.now();
      while (acc >= 0.05 && sim.phase === 'playing') {
        sim.step();
        acc -= 0.05;
        if (sim.tick % 2 === 0) {
          this.latest = sim.snapshot();
          this.interp.push(this.latest);
        }
      }
      const simCost = performance.now() - simStarted;
      const sample = this.interp.sample(now);
      const viewStarted = performance.now();
      if (sample) {
        this.view.apply(sample, now);
        this.projectiles.sync(sample.state.events, sample.state.projectiles);
        this.projectiles.update(sample.renderTick, now);
        this.capturePoints.sync(sample.state.points);
        this.productionPanel.update(
          sample.state.resources.player,
          sample.state.barracks.player,
          false,
          incomePerSec(sample.state, 'player'),
          (sample.state.points ?? []).filter((point) => point.owner === 'player' && point.progress >= 1).length,
        );
        units = sample.state.entities.filter((entity) => entity.kind === 'unit' && entity.hp > 0).length;
        shots = sample.state.projectiles.length;
      }
      this.rtsMode.update();
      this.markers.update(this.world);
      this.renderSync.update(this.world);
      this.healthBars.update(this.world);
      this.rings.update(this.world);
      const focus = this.sceneManager.getCameraFocus();
      this.chunkManager.updateLoadedChunks(focus.x, focus.z);
      this.input.endFrame();
      const viewCost = performance.now() - viewStarted;
      const renderStarted = performance.now();
      this.sceneManager.render();
      const renderCost = performance.now() - renderStarted;
      drawCalls = instrumentation.drawCallsCounter.current;
      meshes = this.sceneManager.scene.getActiveMeshes().length;
      const whole = performance.now() - frameStart;
      if (now >= warmupUntil && now < measureUntil) {
        renderMs.push(renderCost);
        viewMs.push(viewCost);
        simMs.push(simCost);
        frameMs.push(whole);
      }
      const fps = frameMs.length ? Math.round(1000 / (frameMs.reduce((sum, n) => sum + n, 0) / frameMs.length)) : Math.round(1000 / Math.max(whole, 1));
      this.hudBadge.textContent = `60对60 | ${fps} 帧/秒 | 绘制 ${renderCost.toFixed(1)} ms | 调用 ${drawCalls} | 网格 ${meshes} | 单位 ${units} | 弹 ${shots}`;
      if (!reported && now >= measureUntil && frameMs.length > 0) {
        reported = true;
        const avg = (list: number[]) => list.reduce((sum, n) => sum + n, 0) / list.length;
        const p95 = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length * 0.95)];
        const report = {
          seconds: 8,
          frames: frameMs.length,
          fps: Math.round(1000 / avg(frameMs)),
          frameAvgMs: Number(avg(frameMs).toFixed(2)),
          frameP95Ms: Number(p95(frameMs).toFixed(2)),
          renderAvgMs: Number(avg(renderMs).toFixed(2)),
          renderP95Ms: Number(p95(renderMs).toFixed(2)),
          viewAvgMs: Number(avg(viewMs).toFixed(2)),
          simAvgMs: Number(avg(simMs).toFixed(2)),
          drawCalls,
          meshes,
          units,
          projectiles: shots,
        };
        (window as unknown as { __crowdReport?: typeof report }).__crowdReport = report;
        this.roomLabel.textContent = `8秒均值 ${report.fps}帧/秒，整帧 ${report.frameAvgMs}ms（绘制 ${report.renderAvgMs} / 视图 ${report.viewAvgMs} / 模拟 ${report.simAvgMs}），绘制调用 ${report.drawCalls}，网格 ${report.meshes}`;
        console.log(JSON.stringify(report));
      }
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
    this.dispatch({
      type: attackMove ? 'attackMove' : 'move',
      unitIds: ids,
      x,
      z,
      queue,
    }, ids);
  }

  private dispatch(command: ClientCommand, ids: number[]): boolean {
    if (!this.crowdSim) {
      const seq = this.net.sendCommand(command);
      this.commandUnits.set(seq, ids);
      return true;
    }
    const result = this.crowdSim.submit(Faction.Player, command);
    if (!result.ok) {
      if (ids.length) this.view.dropOrder(ids);
      this.toast.error(result.reason ?? '指令被拒绝');
    }
    return result.ok;
  }

  private startAi(difficulty: 'easy' | 'normal'): void {
    this.mode = { kind: 'ai', difficulty };
    this.queueSince = 0;
    this.fillAiButton.hidden = true;
    this.lobbyStatus.textContent = `正在进入人机对战（${difficulty === 'easy' ? '简单' : '普通'}）…`;
    this.lobby.classList.add('hidden');
    this.net.joinAi(difficulty);
  }

  private surrender(): void {
    if (!this.latest || this.latest.phase !== 'playing') return;
    const now = performance.now();
    if (now - this.surrenderArmed > 2500) {
      this.surrenderArmed = now;
      this.toast.info('再点一次确认投降');
      return;
    }
    this.surrenderArmed = 0;
    this.dispatch({ type: 'surrender' }, []);
  }

  private rematch(): void {
    this.gameOverOverlay.hide();
    this.outcomeShown = false;
    this.summary = null;
    NetClient.clearSaved();
    if (this.mode?.kind === 'ai') this.startAi(this.mode.difficulty);
    else {
      this.mode = { kind: 'pvp' };
      this.queueSince = performance.now();
      this.lobby.classList.remove('hidden');
      this.lobbyStatus.textContent = '正在匹配…';
      this.net.join();
    }
  }

  private returnToMenu(): void {
    this.net.close();
    NetClient.clearSaved();
    this.resetView();
    this.outcomeShown = false;
    this.summary = null;
    this.focused = false;
    this.latest = null;
    this.mode = null;
    this.queueSince = 0;
    this.fillAiButton.hidden = true;
    this.gameOverOverlay.hide();
    this.lobbyStatus.textContent = '选择匹配方式';
    this.roomLabel.textContent = '未加入房间';
    this.lobby.classList.remove('hidden');
  }

  private resetView(): void {
    this.view.clear();
    this.projectiles.reset();
    this.interp.clear();
    this.selection.clear();
    this.commandUnits.clear();
  }

  private produce(kind: ProductionKind): void {
    if (!this.latest || this.latest.phase !== 'playing') return;
    this.dispatch({ type: 'produce', kind }, []);
  }

  private maybeFocus(snapshot: Snapshot): void {
    if (this.focused || snapshot.phase === 'waiting') return;
    const home = this.rtsMode.localFaction === Faction.Enemy ? 30 : -30;
    this.sceneManager.resetRTSView(home, 0, this.terrain.getSurfaceHeight(home, 0));
    this.rtsMode.selectPlayerFormation();
    this.focused = true;
  }

  private updateOutcome(snapshot: Snapshot): void {
    if (snapshot.phase === 'playing') {
      this.lobby.classList.add('hidden');
      this.fillAiButton.hidden = true;
    }
    if (snapshot.phase === 'waiting' && this.queueSince && performance.now() - this.queueSince > 20_000) {
      this.fillAiButton.hidden = false;
      this.lobby.classList.remove('hidden');
      this.lobbyStatus.textContent = '20 秒还没有对手，可以改为和电脑打';
    }
    if (snapshot.phase !== 'finished') return;
    this.presentOutcome();
  }

  private presentOutcome(): void {
    if (this.outcomeShown || this.latest?.phase !== 'finished') return;
    this.outcomeShown = true;
    const seat = this.rtsMode.localFaction === Faction.Enemy ? 'enemy' : 'player';
    const mine = this.rtsMode.localFaction;
    this.gameOverOverlay.show(this.latest.winner === mine, this.summary, seat);
  }

  private updateHud(snapshot: Snapshot): void {
    const mine = this.rtsMode.localFaction === Faction.Enemy ? 'enemy' : 'player';
    const resources = snapshot.resources[mine];
    const barracks = snapshot.barracks[mine];
    const phase = snapshot.phase === 'waiting' ? '等待对手' : snapshot.phase === 'finished' ? '对局结束' : '交战中';
    const selected = this.selection.getAll().length;
    const seconds = Math.floor(snapshot.tick / snapshot.tickHz);
    const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    const income = incomePerSec(snapshot, mine);
    const owned = (snapshot.points ?? []).filter((point) => point.owner === mine && point.progress >= 1).length;
    this.hudBadge.textContent = `${phase} | ${clock} | +${income}/秒 | 矿 ${owned} | 选中 ${selected}`;
    this.productionPanel.update(resources, barracks, snapshot.phase !== 'playing', income, owned);
  }

  dispose(): void {
    this.net.close();
    this.projectiles.dispose();
    this.capturePoints.dispose();
    this.healthBars.dispose();
    this.rings.dispose();
    this.input.dispose();
    this.sceneManager.dispose();
  }
}

function incomePerSec(snapshot: Snapshot, seat: 'player' | 'enemy'): number {
  let income = RESOURCE_INCOME_PER_SEC;
  for (const point of snapshot.points ?? []) {
    if (point.owner === seat && point.progress >= 1) income += CAPTURE_POINTS[point.id]?.income ?? 0;
  }
  return income;
}

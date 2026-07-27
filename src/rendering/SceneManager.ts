import {
  ArcRotateCamera,
  ArcRotateCameraPointersInput,
  UniversalCamera,
  Vector3,
  HemisphericLight,
  DirectionalLight,
  Color3,
  Color4,
  Engine,
  Scene,
} from '@babylonjs/core';
import { FpsViewConfig } from '../core/FpsViewConfig';
import type { ECSWorld } from '../ecs/ECSWorld';
import { GameModeType } from '../core/types';

/** 战略模式默认相机：更近、更俯视，单位才看得清 */
const RTS_DEFAULT_ALPHA = -Math.PI / 2;
const RTS_DEFAULT_BETA = Math.PI / 3.8;
const RTS_DEFAULT_RADIUS = 38;

export class SceneManager {
  readonly engine: Engine;
  readonly scene: Scene;
  readonly rtsCamera: ArcRotateCamera;
  readonly fpsCamera: UniversalCamera;
  private activeMode: GameModeType = GameModeType.RTS;

  constructor(canvas: HTMLCanvasElement) {
    this.engine = new Engine(canvas, true, {
      preserveDrawingBuffer: true,
      stencil: true,
    });
    this.scene = new Scene(this.engine);
    this.scene.clearColor = new Color4(0.55, 0.7, 0.9, 1);

    this.rtsCamera = new ArcRotateCamera(
      'rtsCam',
      RTS_DEFAULT_ALPHA,
      RTS_DEFAULT_BETA,
      RTS_DEFAULT_RADIUS,
      new Vector3(0, 0, 0),
      this.scene,
    );
    this.rtsCamera.lowerRadiusLimit = 18;
    this.rtsCamera.upperRadiusLimit = 120;
    this.rtsCamera.wheelPrecision = 8;
    this.rtsCamera.panningSensibility = 60;

    // 锁定俯仰角与方位角 — 禁止鼠标拖拽旋转
    this.rtsCamera.lowerAlphaLimit = RTS_DEFAULT_ALPHA;
    this.rtsCamera.upperAlphaLimit = RTS_DEFAULT_ALPHA;
    this.rtsCamera.lowerBetaLimit = RTS_DEFAULT_BETA;
    this.rtsCamera.upperBetaLimit = RTS_DEFAULT_BETA;

    // 中键平移 · 滚轮缩放 · 左键留给框选
    this.rtsCamera.attachControl(canvas, true, false);
    this.rtsCamera._useCtrlForPanning = false;
    this.rtsCamera._panningMouseButton = 1;
    this.configureRTSCameraInputs();

    this.fpsCamera = new UniversalCamera('fpsCam', new Vector3(0, 2, 0), this.scene);
    this.fpsCamera.minZ = 0.1;
    this.fpsCamera.speed = 0;
    this.fpsCamera.fov = FpsViewConfig.fov;
    this.fpsCamera.detachControl();

    const hemi = new HemisphericLight('hemi', new Vector3(0.2, 1, 0.15), this.scene);
    hemi.intensity = 1.25;
    hemi.groundColor = new Color3(0.35, 0.38, 0.42);
    hemi.diffuse = new Color3(1, 0.98, 0.95);

    const sun = new DirectionalLight('sun', new Vector3(-0.25, -1, -0.35), this.scene);
    sun.intensity = 1.1;

    this.scene.createDefaultEnvironment({
      createSkybox: false,
      createGround: false,
      enableGroundShadow: false,
    });
    if (this.scene.environmentTexture) {
      this.scene.environmentIntensity = 0.6;
    }

    this.scene.activeCamera = this.rtsCamera;
  }

  /** 仅中键参与相机操作，左键完全留给框选 */
  private configureRTSCameraInputs(): void {
    const pointers = this.rtsCamera.inputs.attached
      .pointers as ArcRotateCameraPointersInput | undefined;
    if (pointers) {
      pointers.buttons = [1];
      pointers.panningSensibility = 60;
    }
  }

  setMode(mode: GameModeType, canvas: HTMLCanvasElement): void {
    this.activeMode = mode;
    if (mode === GameModeType.RTS) {
      this.fpsCamera.detachControl();
      this.rtsCamera.attachControl(canvas, true, false);
      this.rtsCamera._useCtrlForPanning = false;
      this.rtsCamera._panningMouseButton = 1;
      this.configureRTSCameraInputs();
      this.scene.activeCamera = this.rtsCamera;
    } else {
      this.rtsCamera.detachControl();
      this.scene.activeCamera = this.fpsCamera;
    }
  }

  getActiveMode(): GameModeType {
    return this.activeMode;
  }

  /**
   * 退出 FPS 后恢复默认战略视角
   * @param focusX 注视点 X
   * @param focusZ 注视点 Z
   */
  resetRTSView(focusX: number, focusZ: number, surfaceY = 0): void {
    this.rtsCamera.target = new Vector3(focusX, surfaceY, focusZ);
    this.rtsCamera.alpha = RTS_DEFAULT_ALPHA;
    this.rtsCamera.beta = RTS_DEFAULT_BETA;
    this.rtsCamera.radius = RTS_DEFAULT_RADIUS;
  }

  syncFPSCamera(
    world: ECSWorld,
    possessedId: number,
    yaw: number,
    pitch: number,
  ): void {
    const transform = world.getComponent(possessedId, 'transform');
    if (!transform) return;

    const pos = transform.position;
    const cfg = FpsViewConfig;
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);
    const forwardX = Math.sin(yaw);
    const forwardZ = Math.cos(yaw);

    if (cfg.viewMode === 'thirdPerson') {
      const pivotY = pos.y + cfg.thirdPersonPivotHeight;
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);
      this.fpsCamera.position.set(
        pos.x - forwardX * cfg.thirdPersonDistance + rightX * cfg.thirdPersonShoulder,
        pivotY + cfg.thirdPersonHeight,
        pos.z - forwardZ * cfg.thirdPersonDistance + rightZ * cfg.thirdPersonShoulder,
      );
      const aimDist = 30;
      this.fpsCamera.setTarget(
        new Vector3(
          pos.x + forwardX * cosP * aimDist,
          pivotY + sinP * aimDist,
          pos.z + forwardZ * cosP * aimDist,
        ),
      );
      return;
    }

    const eyeY = pos.y + cfg.eyeHeight;
    this.fpsCamera.position.set(pos.x, eyeY, pos.z);
    this.fpsCamera.setTarget(
      new Vector3(
        pos.x + forwardX * cosP,
        eyeY + sinP,
        pos.z + forwardZ * cosP,
      ),
    );
  }

  getCameraFocus(): { x: number; z: number } {
    const target = this.rtsCamera.target;
    return { x: target.x, z: target.z };
  }

  render(): void {
    this.scene.render();
  }

  resize(): void {
    this.engine.resize();
  }

  dispose(): void {
    this.scene.dispose();
    this.engine.dispose();
  }
}

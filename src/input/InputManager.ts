import type { EntityId } from '../core/types';

export interface InputState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  sprint: boolean;
  fire: boolean;
  pointerLocked: boolean;
  mouseDeltaX: number;
  mouseDeltaY: number;
}

export class InputManager {
  private keys = new Set<string>();
  private keysPressedThisFrame = new Set<string>();
  private mouseDown = false;
  private pointerLocked = false;
  private mouseDeltaX = 0;
  private mouseDeltaY = 0;

  private canvas: HTMLCanvasElement;
  private onPointerLockChange: () => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('mousemove', this.onMouseMove);

    this.onPointerLockChange = () => {
      this.pointerLocked = document.pointerLockElement === canvas;
    };
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.canvas.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    const ctrl = e.ctrlKey;
    const alt = e.altKey;
    if (e.code === 'Space' && ctrl && alt) {
      e.preventDefault();
    }
    if (!this.keys.has(e.code)) {
      this.keysPressedThisFrame.add(e.code);
    }
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (e.button === 0) this.mouseDown = true;
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) this.mouseDown = false;
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.pointerLocked) {
      this.mouseDeltaX += e.movementX;
      this.mouseDeltaY += e.movementY;
    }
  };

  /** 每帧末尾调用，清除「本帧刚按下」标记 */
  endFrame(): void {
    this.keysPressedThisFrame.clear();
  }

  isKeyDown(code: string): boolean {
    return this.keys.has(code);
  }

  wasKeyPressed(code: string): boolean {
    return this.keysPressedThisFrame.has(code);
  }

  /** Ctrl + Alt + Space：退出 FPS */
  wasExitFPSComboPressed(): boolean {
    const ctrl = this.keys.has('ControlLeft') || this.keys.has('ControlRight');
    const alt = this.keys.has('AltLeft') || this.keys.has('AltRight');
    const space = this.keysPressedThisFrame.has('Space');
    return ctrl && alt && space;
  }

  requestPointerLock(): void {
    this.canvas.requestPointerLock();
  }

  exitPointerLock(): void {
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
  }

  consumeMouseDelta(): { x: number; y: number } {
    const delta = { x: this.mouseDeltaX, y: this.mouseDeltaY };
    this.mouseDeltaX = 0;
    this.mouseDeltaY = 0;
    return delta;
  }

  isMouseDown(): boolean {
    return this.mouseDown;
  }

  isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  getFPSInput(): InputState {
    return {
      forward: this.keys.has('KeyW'),
      backward: this.keys.has('KeyS'),
      left: this.keys.has('KeyA'),
      right: this.keys.has('KeyD'),
      sprint: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
      fire: this.mouseDown,
      pointerLocked: this.pointerLocked,
      mouseDeltaX: 0,
      mouseDeltaY: 0,
    };
  }
}

export class SelectionManager {
  selected = new Set<EntityId>();

  clear(): void {
    this.selected.clear();
  }

  add(id: EntityId): void {
    this.selected.add(id);
  }

  set(ids: EntityId[]): void {
    this.selected.clear();
    for (const id of ids) this.selected.add(id);
  }

  getFirst(): EntityId | null {
    const iter = this.selected.values();
    const first = iter.next();
    return first.done ? null : first.value;
  }

  getAll(): EntityId[] {
    return [...this.selected];
  }
}

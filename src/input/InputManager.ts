import type { EntityId } from '../core/types';

export class InputManager {
  private keys = new Set<string>();
  private keysPressedThisFrame = new Set<string>();

  constructor(_canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.keys.has(e.code)) this.keysPressedThisFrame.add(e.code);
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  endFrame(): void {
    this.keysPressedThisFrame.clear();
  }

  isKeyDown(code: string): boolean {
    return this.keys.has(code);
  }

  wasKeyPressed(code: string): boolean {
    return this.keysPressedThisFrame.has(code);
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
    const first = this.selected.values().next();
    return first.done ? null : first.value;
  }

  getAll(): EntityId[] {
    return [...this.selected];
  }
}

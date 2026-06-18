/** FPS 屏幕 HUD：中心射击准心 */
export class FpsHud {
  private readonly crosshair: HTMLElement;
  private readonly hint: HTMLElement;
  private visible = false;

  constructor() {
    this.crosshair = document.getElementById('fps-crosshair')!;
    this.hint = document.getElementById('fps-hint')!;
  }

  setActive(active: boolean): void {
    if (this.visible === active) return;
    this.visible = active;
    this.crosshair.classList.toggle('active', active);
    this.hint.classList.toggle('active', active);
  }
}

/** FPS 屏幕 HUD：操作提示（不显示准星） */
export class FpsHud {
  private readonly hint: HTMLElement;
  private visible = false;

  constructor() {
    this.hint = document.getElementById('fps-hint')!;
    document.getElementById('fps-crosshair')?.classList.remove('active');
  }

  setActive(active: boolean): void {
    if (this.visible === active) return;
    this.visible = active;
    this.hint.classList.toggle('active', active);
  }
}

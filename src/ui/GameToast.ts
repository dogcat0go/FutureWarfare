export type ToastLevel = 'info' | 'success' | 'error';

/**
 * 屏幕底部短暂提示（移动失败原因等）
 */
export class GameToast {
  private el: HTMLElement;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(elementId = 'game-toast') {
    const el = document.getElementById(elementId);
    if (!el) {
      throw new Error(`Toast element #${elementId} not found`);
    }
    this.el = el;
  }

  show(message: string, level: ToastLevel = 'info', durationMs = 3500): void {
    this.el.textContent = message;
    this.el.className = `visible ${level}`;

    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.el.className = '';
      this.timer = null;
    }, durationMs);
  }

  success(message: string): void {
    this.show(message, 'success');
  }

  error(message: string): void {
    this.show(message, 'error', 4500);
  }

  info(message: string): void {
    this.show(message, 'info');
  }
}

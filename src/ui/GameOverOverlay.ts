export class GameOverOverlay {
  private root: HTMLElement;
  private titleEl: HTMLElement;
  private onRestart: (() => void) | null = null;

  constructor() {
    this.root = document.getElementById('game-over-overlay')!;
    this.titleEl = document.getElementById('game-over-title')!;

    const restartBtn = document.getElementById('game-restart-btn');
    restartBtn?.addEventListener('click', () => this.onRestart?.());
  }

  setRestartHandler(handler: () => void): void {
    this.onRestart = handler;
  }

  show(victory: boolean): void {
    this.titleEl.textContent = victory ? '胜利！' : '失败';
    this.titleEl.className = victory ? 'victory' : 'defeat';
    this.root.classList.add('visible');
  }

  hide(): void {
    this.root.classList.remove('visible');
  }
}

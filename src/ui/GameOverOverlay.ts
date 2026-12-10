import type { MatchSummary } from '@fw/sim';

export class GameOverOverlay {
  private root: HTMLElement;
  private titleEl: HTMLElement;
  private statsEl: HTMLElement;
  private onRestart: (() => void) | null = null;
  private onMenu: (() => void) | null = null;

  constructor() {
    this.root = document.getElementById('game-over-overlay')!;
    this.titleEl = document.getElementById('game-over-title')!;
    this.statsEl = document.getElementById('game-over-stats')!;
    document.getElementById('game-restart-btn')?.addEventListener('click', () => this.onRestart?.());
    document.getElementById('game-menu-btn')?.addEventListener('click', () => this.onMenu?.());
  }

  setRestartHandler(handler: () => void): void {
    this.onRestart = handler;
  }

  setMenuHandler(handler: () => void): void {
    this.onMenu = handler;
  }

  show(victory: boolean, summary: MatchSummary | null, seat: 'player' | 'enemy'): void {
    this.titleEl.textContent = victory ? '胜利' : '失败';
    this.titleEl.className = victory ? 'victory' : 'defeat';
    if (!summary) {
      this.statsEl.textContent = '对局结束';
      this.root.classList.add('visible');
      return;
    }
    const seconds = summary.seconds;
    const min = Math.floor(seconds / 60);
    const sec = String(seconds % 60).padStart(2, '0');
    this.statsEl.textContent = `${reasonText(summary.reason)} · 用时 ${min}:${sec} · 击杀 ${summary.kills[seat]} · 损失 ${summary.losses[seat]} · 生产 ${summary.produced[seat]} · 占点 ${summary.pointsOwned[seat]} · 采集 ${summary.gathered[seat]}`;
    this.root.classList.add('visible');
  }

  hide(): void {
    this.root.classList.remove('visible');
  }
}

function reasonText(reason: MatchSummary['reason']): string {
  if (reason === 'hq') return '主基地被摧毁';
  if (reason === 'wipe') return '部队被全歼';
  if (reason === 'surrender') return '一方投降';
  if (reason === 'disconnect') return '断线超时';
  return '对局结束';
}

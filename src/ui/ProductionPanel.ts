import { PRODUCTION_COSTS } from '@fw/sim';

export type ProductionKind = 'tank' | 'infantry' | 'aircraft';

export class ProductionPanel {
  private root: HTMLElement;
  private resourceEl: HTMLElement;
  private onProduce: ((kind: ProductionKind) => void) | null = null;

  constructor() {
    this.root = document.getElementById('production-panel')!;
    this.resourceEl = document.getElementById('resource-display')!;

    this.root.querySelectorAll<HTMLButtonElement>('[data-produce]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const kind = btn.dataset.produce as ProductionKind;
        this.onProduce?.(kind);
      });
    });
  }

  setProduceHandler(handler: (kind: ProductionKind) => void): void {
    this.onProduce = handler;
  }

  update(resources: number, barracksAlive: boolean, paused: boolean, incomePerSec = 0, ownedPoints = 0): void {
    this.resourceEl.textContent = `资源 ${Math.floor(resources)}  +${incomePerSec}/秒  矿 ${ownedPoints}`;
    this.root.classList.toggle('paused', paused);

    const infantryBtn = this.root.querySelector<HTMLButtonElement>('[data-produce="infantry"]');
    if (infantryBtn) {
      infantryBtn.disabled = !barracksAlive || resources < PRODUCTION_COSTS.infantry;
      infantryBtn.title = barracksAlive ? '' : '兵营已被摧毁';
    }

    for (const kind of ['tank', 'aircraft'] as const) {
      const btn = this.root.querySelector<HTMLButtonElement>(`[data-produce="${kind}"]`);
      if (btn) btn.disabled = resources < PRODUCTION_COSTS[kind];
    }
  }
}

import { PRODUCTION_COSTS } from '@fw/sim';

export type ProductionKind = 'tank' | 'infantry' | 'aircraft';

export class ProductionPanel {
  private root: HTMLElement;
  private resourceEl: HTMLElement;
  private onProduce: ((kind: ProductionKind) => void) | null = null;
  private busy = false;
  private lastResources = 0;
  private lastBarracks = true;
  private lastPaused = true;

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

  setBusy(busy: boolean): void {
    this.busy = busy;
    this.update(this.lastResources, this.lastBarracks, this.lastPaused);
  }

  update(resources: number, barracksAlive: boolean, paused: boolean): void {
    this.lastResources = resources;
    this.lastBarracks = barracksAlive;
    this.lastPaused = paused;
    this.resourceEl.textContent = `资源: ${Math.floor(resources)}`;
    this.root.classList.toggle('paused', paused);

    const locked = paused || this.busy;
    const infantryBtn = this.root.querySelector<HTMLButtonElement>('[data-produce="infantry"]');
    if (infantryBtn) {
      infantryBtn.disabled = locked || !barracksAlive || resources < PRODUCTION_COSTS.infantry;
      infantryBtn.title = barracksAlive ? '' : '兵营已被摧毁';
    }

    for (const kind of ['tank', 'aircraft'] as const) {
      const btn = this.root.querySelector<HTMLButtonElement>(`[data-produce="${kind}"]`);
      if (btn) btn.disabled = locked || resources < PRODUCTION_COSTS[kind];
    }
  }
}

import { PRODUCTION_CATALOG, type ProductionKind, type ProductionOption } from '@fw/sim';

export class ProductionPanel {
  private root: HTMLElement;
  private buttonsEl: HTMLElement;
  private resourceEl: HTMLElement;
  private loadoutEl: HTMLElement;
  private onProduce: ((kind: ProductionKind) => void) | null = null;
  private onLoadout: ((kinds: ProductionKind[]) => void) | null = null;
  private selected: ProductionKind[] = [];

  constructor() {
    this.root = document.getElementById('production-panel')!;
    this.buttonsEl = document.getElementById('production-buttons')!;
    this.resourceEl = document.getElementById('resource-display')!;
    this.loadoutEl = document.getElementById('loadout-panel')!;
    document.getElementById('loadout-toggle')!.addEventListener('click', () => {
      this.loadoutEl.classList.toggle('hidden');
    });
  }

  setProduceHandler(handler: (kind: ProductionKind) => void): void {
    this.onProduce = handler;
  }

  setLoadoutHandler(handler: (kinds: ProductionKind[]) => void): void {
    this.onLoadout = handler;
  }

  setLoadout(kinds: ProductionKind[]): void {
    this.selected = kinds;
    this.renderLoadout();
    this.renderButtons(PRODUCTION_CATALOG.filter((option) => this.selected.includes(option.id)));
  }

  update(resources: number, barracksAlive: boolean, locked: boolean): void {
    this.resourceEl.textContent = `资源: ${Math.floor(resources)}`;
    this.root.classList.toggle('paused', locked);
    const wanted = PRODUCTION_CATALOG.filter((option) => this.selected.includes(option.id));
    const existing = [...this.buttonsEl.querySelectorAll('button')];
    const same = existing.length === wanted.length
      && wanted.every((option, index) => existing[index]?.dataset.produce === option.id);
    if (!same) this.renderButtons(wanted);
    for (const option of wanted) {
      const button = this.buttonsEl.querySelector<HTMLButtonElement>(`[data-produce="${option.id}"]`);
      if (!button) continue;
      const needsBarracks = option.requiresBarracks && !barracksAlive;
      button.disabled = locked || needsBarracks || resources < option.cost;
      button.title = needsBarracks ? '兵营已被摧毁' : option.blurb;
    }
  }

  private renderButtons(wanted: ProductionOption[]): void {
    this.buttonsEl.replaceChildren();
    for (const option of wanted) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.produce = option.id;
      button.innerHTML = `<span class="role">${option.role}</span>${option.displayName}<small>${option.cost}</small>`;
      button.addEventListener('click', () => this.onProduce?.(option.id));
      this.buttonsEl.appendChild(button);
    }
  }

  private renderLoadout(): void {
    this.loadoutEl.replaceChildren();
    const title = document.createElement('div');
    title.className = 'loadout-title';
    title.textContent = '出战配置';
    this.loadoutEl.appendChild(title);
    for (const option of PRODUCTION_CATALOG) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = this.selected.includes(option.id);
      input.addEventListener('change', () => this.toggle(option));
      label.append(input, document.createTextNode(`${option.displayName} · ${option.role}`));
      this.loadoutEl.appendChild(label);
    }
  }

  private toggle(option: ProductionOption): void {
    const has = this.selected.includes(option.id);
    const next = has
      ? this.selected.filter((id) => id !== option.id)
      : [...this.selected, option.id];
    if (next.length === 0) return;
    this.selected = next;
    this.renderLoadout();
    this.onLoadout?.(next);
  }
}

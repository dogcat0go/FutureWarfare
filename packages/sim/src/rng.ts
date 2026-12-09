/** mulberry32。模拟内所有随机（散布、生产落点）都走它，禁止 Math.random。 */
export class SeededRng {
  constructor(private state: number) {
    this.state = state >>> 0;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  get seedState(): number {
    return this.state >>> 0;
  }
}

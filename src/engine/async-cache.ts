/** Deduplicated pending work plus a weighted LRU of completed resources.
 * Eviction never evicts pending promises (which would duplicate active work).
 * Rejections are deliberately not cached, so callers can retry. */
export class AsyncCache<K, V> {
  private pending = new Map<K, Promise<V>>();
  private completed = new Map<K, { value: V; weight: number }>();
  private queue: Array<(() => void) | undefined> = [];
  private cursor = 0;
  private active = 0;
  private weight = 0;
  constructor(private limits: { entries: number; weight: number; concurrency: number; weigh: (value: V) => number }) {}
  get(key: K, create: () => Promise<V>): Promise<V> {
    const hit = this.completed.get(key);
    if (hit) { this.completed.delete(key); this.completed.set(key, hit); return Promise.resolve(hit.value); }
    const pending = this.pending.get(key); if (pending) return pending;
    const promise = new Promise<V>((resolve, reject) => {
      this.queue.push(() => {
        this.active++;
        const finish = () => { this.pending.delete(key); this.active--; this.drain(); };
        Promise.resolve().then(create).then(value => {
          const weight = Math.max(1, this.limits.weigh(value));
          if (weight <= this.limits.weight) {
            this.completed.set(key, { value, weight }); this.weight += weight;
            while (this.completed.size > this.limits.entries || this.weight > this.limits.weight) {
              const oldest = this.completed.keys().next().value!;
              this.weight -= this.completed.get(oldest)!.weight; this.completed.delete(oldest);
            }
          }
          return value;
        }).then(value => { finish(); resolve(value); }, error => { finish(); reject(error); });
      });
    });
    this.pending.set(key, promise); this.drain(); return promise;
  }
  private drain() {
    while (this.active < this.limits.concurrency && this.cursor < this.queue.length) {
      const start = this.queue[this.cursor]!; this.queue[this.cursor++] = undefined; start();
    }
    if (this.cursor === this.queue.length) { this.queue = []; this.cursor = 0; }
  }
  get stats() { return { pending: this.pending.size, active: this.active, entries: this.completed.size, weight: this.weight }; }
}

import { memoryProfiles, type MemoryMode } from '../shared/memory-profiles';

interface Observation {
  contents: object;
  generation: number;
}

interface Deadline extends Observation {
  since: number;
  probe: () => Observation | undefined;
  expire: () => void;
}

const batchSize = 8;

export class TabInactivity {
  private readonly waiting = new Map<object, Deadline>();
  private timer: NodeJS.Timeout | undefined;
  private suspended = false;

  constructor(private mode: MemoryMode, private readonly now = () => performance.now()) {}

  observe(key: object, probe: Deadline['probe'], expire: Deadline['expire']): void {
    const evidence = this.suspended ? undefined : probe();
    const previous = this.waiting.get(key);
    if (!evidence) {
      this.remove(key);
      return;
    }
    if (previous?.contents === evidence.contents && previous.generation === evidence.generation) return;
    this.waiting.set(key, { ...evidence, since: this.now(), probe, expire });
    this.schedule();
  }

  remove(key: object): void {
    if (this.waiting.delete(key)) this.schedule();
  }

  setMode(mode: MemoryMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.schedule();
  }

  setSuspended(suspended: boolean): void {
    this.suspended = suspended;
    if (suspended) this.waiting.clear();
    this.schedule();
  }

  age(key: object): number | null {
    const deadline = this.waiting.get(key);
    return deadline ? Math.max(0, this.now() - deadline.since) : null;
  }

  drain(): void {
    const now = this.now();
    let processed = 0;
    for (const [key, deadline] of this.waiting) {
      if (now < deadline.since + memoryProfiles[this.mode].idleMs) continue;
      const current = deadline.probe();
      this.waiting.delete(key);
      if (current?.contents === deadline.contents && current.generation === deadline.generation) deadline.expire();
      else this.observe(key, deadline.probe, deadline.expire);
      if (++processed === batchSize) break;
    }
    this.schedule();
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.suspended || !this.waiting.size) return;
    let first = Infinity;
    for (const deadline of this.waiting.values()) first = Math.min(first, deadline.since);
    this.timer = setTimeout(() => this.drain(), Math.max(1, first + memoryProfiles[this.mode].idleMs - this.now()));
    this.timer.unref();
  }
}

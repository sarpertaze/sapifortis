import type { Workspace } from '../shared/contracts';

export const savedSlotKey = (workspace: string, tab: string) => `saved/${workspace}/${tab}`;

export function savedSlotKeys(workspaces: Workspace[]): Set<string> {
  return new Set(workspaces.flatMap((workspace) => workspace.tabs.filter((tab) => tab.url)
    .map((tab) => savedSlotKey(workspace.id, tab.id))));
}

export class KeepActiveSlots {
  private order: string[];

  constructor(saved: string[]) {
    this.order = [...saved];
  }

  get ordered(): readonly string[] { return this.order; }
  get saved(): string[] { return this.order.filter((key) => key.startsWith('saved/')); }

  restore(saved: string[]): void {
    this.order = [...saved, ...this.order.filter((key) => !key.startsWith('saved/'))];
  }

  state(key: string, capacity: number): 'none' | 'effective' | 'parked' {
    const index = this.order.indexOf(key);
    return index < 0 ? 'none' : index < capacity ? 'effective' : 'parked';
  }

  assign(key: string, capacity: number, replace?: string): boolean {
    if (this.state(key, capacity) === 'effective') return true;
    if (!capacity) return false;
    if (this.order.length >= capacity) {
      if (!replace || this.state(replace, capacity) !== 'effective') return false;
      const position = this.order.indexOf(replace);
      this.order[position] = key;
      const duplicate = this.order.lastIndexOf(key);
      if (duplicate !== position) this.order.splice(duplicate, 1);
    } else if (!this.order.includes(key)) this.order.push(key);
    return true;
  }

  release(key: string): boolean {
    const index = this.order.indexOf(key);
    if (index < 0) return false;
    this.order.splice(index, 1);
    return true;
  }

  prioritize(key: string): boolean {
    if (!this.release(key)) return false;
    this.order.unshift(key);
    return true;
  }
}

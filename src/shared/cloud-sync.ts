export type Provider = 'google' | 'microsoft' | 'local' | 'googleWeb' | 'microsoftWeb';
export const isWebProvider = (provider: Provider) => provider === 'googleWeb' || provider === 'microsoftWeb';
export const collections = ['bookmarks', 'history', 'passwords', 'addresses', 'tabs', 'appearance', 'zoom', 'reading'] as const;
export type Collection = typeof collections[number];
export type SyncRow = { id: string; value: Record<string, unknown> };
export type CloudFile = { name: string; id: string; version: string };
export type CloudStore = {
  identity(): Promise<string>;
  list(): Promise<CloudFile[]>;
  read(file: CloudFile): Promise<Buffer>;
  write(name: string, data: Buffer, previous?: CloudFile): Promise<CloudFile>;
};
export type SyncIssue = 'quota'|'network'|'retry'|'conflict'|'invalid'|'key'|'storage'|'cancelled'|'changed'|'missing'|'consent'|'verificationUnavailable';
export type SyncStatus = {
  local?: {
    minutes: number;
    saved?: number;
    checked?: number;
    failed?: boolean;
    versions: {id:string; time:number; categories:Collection[]}[];
    restoring?: boolean;
    restoredTabs?: boolean;
  };
  verification?: string;
  webFileName?: string;
  available: Collection[];
  provider?: Provider;
  selected: Collection[];
  phase: 'off'|'preview'|'active';
  busy: boolean;
  pending: boolean;
  last?: number;
  issue?: SyncIssue;
  preview?: { collection: Collection; local: number; incoming: number; removed?: number; conflicts: number }[];
  conflicts: Partial<Record<Collection, number>>;
  tabs?: { device: string; url: string; title: string }[];
};

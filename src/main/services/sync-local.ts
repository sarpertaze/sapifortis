import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { SyncRow } from '../../shared/cloud-sync';

export const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
export type Checkpoint = { bytes: Buffer; pending: boolean };
export type SavePoint = { name: string; bytes: Buffer; conflict?: Buffer };
export type LocalView = { rows: SyncRow[]; commit: (rows: SyncRow[], point: SavePoint | undefined, guard: () => void) => Promise<void> };

// The encrypted checkpoint doubles as the durable outbox. Store it in the
// same SQLite transaction as the corresponding library or vault mutation.
export function journal(db: DatabaseSync, profile: string) {
  db.exec(`CREATE TABLE IF NOT EXISTS sync_v1 (
    profile TEXT NOT NULL, name TEXT NOT NULL, bytes BLOB NOT NULL,
    pending INTEGER NOT NULL, conflict BLOB, PRIMARY KEY(profile,name)
  ) STRICT`);
  return {
    read(name: string): Checkpoint | undefined {
      const row = db.prepare('SELECT bytes,pending FROM sync_v1 WHERE profile=? AND name=?').get(profile, name);
      if (row) return { bytes: Buffer.from(row.bytes as Uint8Array), pending: !!row.pending };
    },
    save({name, bytes, conflict}: SavePoint) {
      db.prepare(`INSERT INTO sync_v1 VALUES (?,?,?,1,?)
        ON CONFLICT(profile,name) DO UPDATE SET bytes=excluded.bytes,pending=1,
        conflict=coalesce(excluded.conflict,sync_v1.conflict)`).run(profile, name, bytes, conflict ?? null);
    },
    ack(name: string, bytes: Buffer) {
      if (db.prepare('UPDATE sync_v1 SET pending=0 WHERE profile=? AND name=? AND bytes=?')
        .run(profile, name, bytes).changes !== 1) throw Error('changed');
    },
    forget(prefix: string) {
      db.prepare('DELETE FROM sync_v1 WHERE profile=? AND substr(name,1,?)=?').run(profile, prefix.length, prefix);
    },
  };
}

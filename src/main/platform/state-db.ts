import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const schemaVersion = 1;
const limit = 16 * 1024 * 1024;

export class PlatformState {
  private readonly database: DatabaseSync;

  constructor(dataRoot: string) {
    mkdirSync(dataRoot, { recursive: true });
    this.database = new DatabaseSync(join(dataRoot, 'browser-platform.sqlite'));
    try {
      const health = this.database.prepare('PRAGMA quick_check(1)').get();
      if (health?.quick_check !== 'ok') throw new Error('Browser platform database failed integrity checks.');
      const version = Number(this.database.prepare('PRAGMA user_version').get()?.user_version);
      if (version !== 0 && version !== schemaVersion) throw new Error('Unsupported browser platform database version.');
      this.database.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 1000;');
      if (version === 0) {
        this.database.exec(`BEGIN IMMEDIATE;
          CREATE TABLE state (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
          PRAGMA user_version = ${schemaVersion}; COMMIT;`);
      }
      const size = this.database.prepare('SELECT SUM(length(CAST(value AS BLOB))) AS total FROM state').get();
      if (Number(size?.total) > limit) throw new Error('Browser platform state exceeds its size limit.');
    } catch (error) {
      this.database.close();
      throw error;
    }
  }

  get(key: string): unknown {
    const row = this.database.prepare('SELECT value FROM state WHERE key = ?').get(key);
    return row ? JSON.parse(String(row.value)) : undefined;
  }

  set(key: string, value: unknown) {
    this.write([[key, value]]);
  }

  write(changes: [string, unknown][]) {
    this.database.exec('BEGIN IMMEDIATE;');
    try {
      const put = this.database.prepare('INSERT INTO state VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
      const remove = this.database.prepare('DELETE FROM state WHERE key = ?');
      for (const [key, value] of changes) {
        if (value === undefined) remove.run(key);
        else put.run(key, JSON.stringify(value));
      }
      const size = this.database.prepare('SELECT SUM(length(CAST(value AS BLOB))) AS total FROM state').get();
      if (Number(size?.total) > limit) throw new Error('Browser platform state exceeds its size limit.');
      this.database.exec('COMMIT;');
    } catch (error) {
      this.database.exec('ROLLBACK;');
      throw error;
    }
  }

  close() {
    this.database.close();
  }
}

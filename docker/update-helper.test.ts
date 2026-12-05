import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { getUpdateHelperSeenAt, updateUsageLimits } from '@liedmotif/db';
import {
  connectTestDb,
  TEST_DATABASE_URL,
  truncateTables,
  type TestDb,
} from '@liedmotif/db/testing';
import { UPDATE_HELPER } from './install-test-machine';

/**
 * `docker/update-helper.sh`, one tick of the Update helper as its systemd timer
 * starts it, run from an install folder against stubs of `docker` and `curl`.
 * The stubbed `docker` logs each call with the folder it ran in and keeps what
 * a `compose exec` read on stdin: the SQL the helper sent to the Compose
 * Postgres container. The database tests run that SQL against the test
 * database, so the key and format the app reads are proven against what the
 * helper writes.
 */
interface Host {
  installDir: string;
  run: () => Promise<{ code: number | null; output: string }>;
  calls: () => Promise<string[]>;
  /** What each `docker compose exec` read on stdin, in order. */
  sentSql: () => Promise<string[]>;
  /** Makes every `docker compose exec` fail like a stopped Postgres container. */
  stopDatabase: () => Promise<void>;
  /** The install folder's files and their contents. */
  files: () => Promise<Record<string, string>>;
}

async function host(): Promise<Host> {
  const root = await mkdtemp(join(tmpdir(), 'liedmotif-update-helper-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const bin = join(root, 'bin');
  const installDir = join(root, 'opt', 'liedmotif');
  const callsFile = join(root, 'calls');
  const sqlDir = join(root, 'sql');
  const databaseStopped = join(root, 'database-stopped');
  await Promise.all([
    mkdir(bin),
    mkdir(join(installDir, 'docker'), { recursive: true }),
    mkdir(sqlDir),
  ]);
  await copyFile(UPDATE_HELPER, join(installDir, 'docker', 'update-helper.sh'));
  await writeFile(join(installDir, '.env'), 'LIEDMOTIF_VERSION=1.4.0\n');
  await writeFile(join(installDir, 'docker-compose.yml'), 'name: liedmotif\n');

  await writeFile(
    join(bin, 'docker'),
    `#!/bin/sh
echo "docker $* (in $(pwd))" >>'${callsFile}'
if [ "$1 $2" = 'compose exec' ]; then
  if [ -f '${databaseStopped}' ]; then
    echo 'service "postgres" is not running' >&2
    exit 1
  fi
  cat >"${sqlDir}/$(ls '${sqlDir}' | wc -l | tr -d ' ')"
fi
exit 0
`,
    { mode: 0o755 },
  );
  await writeFile(
    join(bin, 'curl'),
    `#!/bin/sh
echo "curl $*" >>'${callsFile}'
exit 6
`,
    { mode: 0o755 },
  );

  async function files(dir = installDir, prefix = ''): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) Object.assign(out, await files(path, `${prefix}${entry.name}/`));
      else out[`${prefix}${entry.name}`] = await readFile(path, 'utf8');
    }
    return out;
  }

  return {
    installDir,
    run: () =>
      new Promise((resolve, reject) => {
        const child = spawn('bash', [join(installDir, 'docker', 'update-helper.sh')], {
          // systemd starts the service from `/`, with a bare environment.
          cwd: '/',
          env: { PATH: `${bin}:/usr/bin:/bin` },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let output = '';
        child.stdout.on('data', (chunk) => (output += chunk));
        child.stderr.on('data', (chunk) => (output += chunk));
        child.on('error', reject);
        child.on('close', (code) => resolve({ code, output }));
      }),
    calls: async () =>
      (await readFile(callsFile, 'utf8').catch(() => '')).split('\n').filter(Boolean),
    sentSql: async () => {
      const names = (await readdir(sqlDir)).sort((a, b) => Number(a) - Number(b));
      return Promise.all(names.map((name) => readFile(join(sqlDir, name), 'utf8')));
    },
    stopDatabase: () => writeFile(databaseStopped, ''),
    files: () => files(),
  };
}

describe('update helper: one tick', () => {
  it('reports to the database in the Compose Postgres container of its own install folder, and does nothing else', async () => {
    const box = await host();
    const before = await box.files();

    const { code, output } = await box.run();

    expect(code, output).toBe(0);
    expect(await box.calls()).toEqual([
      expect.stringMatching(
        new RegExp(`^docker compose exec -T postgres .*psql.* \\(in ${box.installDir}\\)$`),
      ),
    ]);
    expect(await box.sentSql()).toHaveLength(1);
    expect(await box.files()).toEqual(before);
  });

  it('fails with one line naming the database when the Postgres container is not running', async () => {
    const box = await host();
    await box.stopDatabase();

    const { code, output } = await box.run();

    expect(code).not.toBe(0);
    expect(output).toMatch(/could not report to the database/);
  });
});

describe.skipIf(!TEST_DATABASE_URL)('update helper: what a tick writes', () => {
  let ctx: TestDb;

  beforeAll(async () => {
    ctx = await connectTestDb('liedmotif-update-helper-test');
  }, 60_000);

  afterAll(async () => {
    await ctx?.pool.end();
  });

  beforeEach(async () => {
    await truncateTables(ctx.pool, ['app_settings']);
  });

  /** One tick of the helper, its SQL run against the test database. */
  async function tick(): Promise<void> {
    const box = await host();
    const { code, output } = await box.run();
    expect(code, output).toBe(0);
    for (const sql of await box.sentSql()) await ctx.pool.query(sql);
  }

  async function otherSettings(): Promise<unknown[]> {
    const { rows } = await ctx.pool.query(
      `select key, value from app_settings where key <> 'updateHelperSeenAt' order by key`,
    );
    return rows;
  }

  it('records that the helper is alive, as the app reads it, and changes no other setting', async () => {
    await updateUsageLimits(ctx.db, { resetTimezone: 'Europe/Berlin' });
    const others = await otherSettings();
    const before = Date.now();

    await tick();

    const seenAt = await getUpdateHelperSeenAt(ctx.db);
    expect(seenAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(Date.parse(seenAt!)).toBeGreaterThanOrEqual(Math.floor(before / 1000) * 1000 - 1000);
    expect(Date.parse(seenAt!)).toBeLessThanOrEqual(Date.now() + 1000);
    expect(await otherSettings()).toEqual(others);
  });

  it('moves the report forward on every tick', async () => {
    await ctx.pool.query(
      `insert into app_settings (key, value) values ('updateHelperSeenAt', '"2026-01-01T00:00:00Z"')`,
    );

    await tick();

    expect(Date.parse((await getUpdateHelperSeenAt(ctx.db))!)).toBeGreaterThan(
      Date.parse('2026-01-01T00:00:00Z'),
    );
  });
});

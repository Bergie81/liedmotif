import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import {
  getBackupRequest,
  getUpdateAttempt,
  getUpdateHelperSeenAt,
  requestUpdate,
  updateUsageLimits,
} from '@liedmotif/db';
import {
  connectTestDb,
  TEST_DATABASE_URL,
  truncateTables,
  type TestDb,
} from '@liedmotif/db/testing';
import { hasFlock, holdLock, UPDATE_HELPER } from './install-test-machine';

/**
 * `docker/update-helper.sh`, one tick of the Update helper as its systemd timer
 * starts it: root's copy outside the install folder, given the install folder,
 * against stubs of `docker` and `curl`.
 *
 * The stubbed `docker` logs each call with the folder it ran in. A
 * `compose exec` into `postgres` runs the helper's own `sh -c` command, whose
 * `psql` is a stand-in that runs the SQL against the test database, with
 * psql's `-v` variables filled in as psql fills them; so the keys and formats
 * the app reads are proven against what the helper writes, and the other way
 * round. A `compose exec` into `backup` reads the backup sidecar's
 * `status.json`, as the test sets the sidecar up. The stubbed `curl` answers
 * the newest-release lookup and serves a stand-in installer that logs how it
 * was started and exits as the test says.
 */
interface HostOptions {
  /** `LIEDMOTIF_VERSION` in the install's `.env`. */
  installed?: string;
  /** The tag `releases/latest` redirects to; `null`: GitHub cannot be reached. */
  newest?: string | null;
  /**
   * What the backup sidecar does once asked: `ok` / `failed` finish a Backup
   * right away; `never` keeps showing only an older one; `busy` first finishes
   * a scheduled Backup that started earlier, which takes longer than the
   * helper's patience, then makes a good one.
   */
  backup?: 'ok' | 'failed' | 'never' | 'busy';
  /** The stand-in installer's exit code. */
  installerExit?: number;
  /** The stand-in installer asks for another update while it runs. */
  requestDuringInstall?: boolean;
}

interface Host {
  installDir: string;
  run: () => Promise<{ code: number | null; output: string }>;
  calls: () => Promise<string[]>;
  /** Makes every `docker compose exec` fail like a stopped Postgres container. */
  stopDatabase: () => Promise<void>;
  /** The install folder's files and their contents. */
  files: () => Promise<Record<string, string>>;
}

/** Runs a psql script against the test database the way `psql -X -q -A -t` would answer it. */
const PSQL_STAND_IN = `
const pg = (await import(process.env.PG_MODULE)).default;
const args = process.argv.slice(2);
let sql = '';
for await (const chunk of process.stdin) sql += chunk;
for (let i = 0; i < args.length; i++) {
  if (args[i] !== '-v') continue;
  const [name, ...rest] = args[++i].split('=');
  sql = sql.replaceAll(":'" + name + "'", "'" + rest.join('=').replaceAll("'", "''") + "'");
}
const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
await client.connect();
try {
  for (const result of [].concat(await client.query(sql))) {
    for (const row of result.rows ?? []) {
      const cells = Object.values(row).map((v) => (v === true ? 't' : v === false ? 'f' : (v ?? '')));
      console.log(cells.join('|'));
    }
  }
} catch (error) {
  console.error('psql: ERROR:  ' + error.message);
  process.exitCode = 3;
} finally {
  await client.end();
}
`;

const PG_MODULE = pathToFileURL(createRequire(import.meta.url).resolve('pg')).href;

async function host(options: HostOptions = {}): Promise<Host> {
  const {
    installed = '1.4.0',
    newest = 'v1.5.0',
    backup = 'ok',
    installerExit = 0,
    requestDuringInstall = false,
  } = options;
  const root = await mkdtemp(join(tmpdir(), 'liedmotif-update-helper-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const bin = join(root, 'bin');
  const installDir = join(root, 'opt', 'liedmotif');
  const helper = join(root, 'etc', 'liedmotif-update-helper.sh');
  const callsFile = join(root, 'calls');
  const databaseStopped = join(root, 'database-stopped');
  const installer = join(root, 'install.sh');
  await Promise.all([mkdir(bin), mkdir(installDir, { recursive: true }), mkdir(join(root, 'etc'))]);
  await copyFile(UPDATE_HELPER, helper);
  await writeFile(join(installDir, '.env'), `LIEDMOTIF_VERSION=${installed}\n`);
  await writeFile(join(installDir, 'docker-compose.yml'), 'name: liedmotif\n');
  await writeFile(join(root, 'psql.mjs'), PSQL_STAND_IN);

  const status = (started: string, ok: boolean) => `{
  "checkedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "nextRunAt": null,
  "running": null,
  "lastAttempt": { "startedAt": "${started}", "finishedAt": "${started}", "ok": ${ok}${ok ? '' : ', "error": "dump-failed"'} },
  "lastSuccessAt": "2020-01-01T03:00:00Z",
  "overdue": false,
  "diskBytes": 1024,
  "freeBytes": 4294967296,
  "encrypted": true
}`;
  const reads = join(root, 'backup-status-reads');
  const backupStatus = {
    ok: status('$(date -u +%Y-%m-%dT%H:%M:%SZ)', true),
    failed: status('$(date -u +%Y-%m-%dT%H:%M:%SZ)', false),
    never: status('2020-01-01T03:00:00Z', true),
    // Each read is a minute of the sidecar's heartbeat, `checkedAt` moving on.
    busy: `$(echo . >>'${reads}'; if [ "$(wc -l <'${reads}')" -le 30 ]; then cat <<STATUS
{
  "checkedAt": "2020-01-01T03:$(printf '%02d' "$(wc -l <'${reads}')"):00Z",
  "nextRunAt": null,
  "running": { "startedAt": "2020-01-01T03:00:00Z", "trigger": "schedule" },
  "lastAttempt": null,
  "lastSuccessAt": null,
  "overdue": true,
  "diskBytes": 1024,
  "freeBytes": 4294967296,
  "encrypted": true
}
STATUS
else cat <<STATUS
${status('$(date -u +%Y-%m-%dT%H:%M:%SZ)', true)}
STATUS
fi)`,
  }[backup];

  await writeFile(
    join(bin, 'psql'),
    `#!/bin/sh
exec env PG_MODULE='${PG_MODULE}' TEST_DATABASE_URL='${TEST_DATABASE_URL ?? ''}' '${process.execPath}' '${join(root, 'psql.mjs')}' "$@"
`,
    { mode: 0o755 },
  );
  await writeFile(
    join(bin, 'docker'),
    `#!/bin/sh
echo "docker $* (in $(pwd))" >>'${callsFile}'
case "$1 $2 $3 $4" in
  'compose exec -T postgres')
    if [ -f '${databaseStopped}' ]; then
      echo 'service "postgres" is not running' >&2
      exit 1
    fi
    shift 4
    exec env POSTGRES_USER=liedmotif POSTGRES_DB=liedmotif "$@"
    ;;
  'compose exec -T backup')
    cat <<EOF
${backupStatus}
EOF
    ;;
esac
exit 0
`,
    { mode: 0o755 },
  );
  await writeFile(
    installer,
    `#!/bin/sh
echo "installer $*" >>'${callsFile}'
[ ! /dev/fd/9 -ef '${installDir}' ] || echo 'lock: the installer holds the install folder' >>'${callsFile}'
${
  requestDuringInstall
    ? `echo "insert into app_settings (key, value) values ('updateRequest', jsonb_build_object('requestedAt', to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD\\"T\\"HH24:MI:SS.MS\\"Z\\"'))) on conflict (key) do update set value = excluded.value" | psql`
    : ''
}
echo 'installer output'
exit ${installerExit}
`,
  );
  await writeFile(
    join(bin, 'curl'),
    `#!/bin/sh
echo "curl $*" >>'${callsFile}'
out='' url=''
while [ $# -gt 0 ]; do
  case $1 in
    -o) out=$2; shift ;;
    -w | --max-time) shift ;;
    http*) url=$1 ;;
  esac
  shift
done
case $url in
  https://github.com/bergie81/liedmotif/releases/latest)
    ${newest === null ? `echo 'curl: (6) Could not resolve host' >&2; exit 6` : `printf '%s' 'https://github.com/bergie81/liedmotif/releases/tag/${newest}'`} ;;
  https://github.com/bergie81/liedmotif/releases/download/*/install.sh) cp '${installer}' "$out" ;;
  *) echo 'curl: (6) Could not resolve host' >&2; exit 6 ;;
esac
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
        const child = spawn('bash', [helper, installDir], {
          // systemd starts the service from `/`, with a bare environment.
          cwd: '/',
          env: {
            PATH: `${bin}:/usr/local/bin:/usr/bin:/bin`,
            LIEDMOTIF_BACKUP_POLL: '0.1',
            LIEDMOTIF_BACKUP_PATIENCE: '1',
          },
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
    stopDatabase: () => writeFile(databaseStopped, ''),
    files: () => files(),
  };
}

const installerCalls = (calls: string[]) => calls.filter((call) => call.startsWith('installer '));
const backupCalls = (calls: string[]) =>
  calls.filter((call) => call.startsWith('docker compose exec -T backup '));

describe('update helper: without its database', () => {
  it('fails with one line naming the database when the Postgres container is not running', async () => {
    const box = await host();
    await box.stopDatabase();

    const { code, output } = await box.run();

    expect(code).not.toBe(0);
    expect(output).toMatch(/could not report to the database/);
    expect(installerCalls(await box.calls())).toEqual([]);
  });
});

describe.skipIf(!TEST_DATABASE_URL)('update helper: one tick', () => {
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

  async function tick(box: Host): Promise<string> {
    const { code, output } = await box.run();
    expect(code, output).toBe(0);
    return output;
  }

  async function otherSettings(): Promise<unknown[]> {
    const { rows } = await ctx.pool.query(
      `select key, value from app_settings where key <> 'updateHelperSeenAt' order by key`,
    );
    return rows;
  }

  describe('with nothing requested', () => {
    it('records that the helper is alive, as the app reads it, and changes nothing else', async () => {
      await updateUsageLimits(ctx.db, { resetTimezone: 'Europe/Berlin' });
      const others = await otherSettings();
      const box = await host();
      const files = await box.files();
      const before = Date.now();

      await tick(box);

      const seenAt = await getUpdateHelperSeenAt(ctx.db);
      expect(seenAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
      expect(Date.parse(seenAt!)).toBeGreaterThanOrEqual(Math.floor(before / 1000) * 1000 - 1000);
      expect(Date.parse(seenAt!)).toBeLessThanOrEqual(Date.now() + 1000);
      expect(await otherSettings()).toEqual(others);
      expect(await box.files()).toEqual(files);
      const calls = await box.calls();
      expect(calls).toEqual([
        expect.stringMatching(
          new RegExp(`^docker compose exec -T postgres .*psql.* \\(in ${box.installDir}\\)$`),
        ),
      ]);
    });

    it('moves the report forward on every tick', async () => {
      await ctx.pool.query(
        `insert into app_settings (key, value) values ('updateHelperSeenAt', '"2026-01-01T00:00:00Z"')`,
      );

      await tick(await host());

      expect(Date.parse((await getUpdateHelperSeenAt(ctx.db))!)).toBeGreaterThan(
        Date.parse('2026-01-01T00:00:00Z'),
      );
    });
  });

  describe('with an update requested', () => {
    it('makes a Backup, then runs the newest release installer for its own folder, and records `updated`', async () => {
      await requestUpdate(ctx.db);
      const box = await host({ installed: '1.4.0', newest: 'v1.5.0', backup: 'ok' });

      const output = await tick(box);

      const attempt = await getUpdateAttempt(ctx.db);
      expect(attempt).toEqual({
        startedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
        finishedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
        result: 'updated',
        fromVersion: '1.4.0',
        toVersion: '1.5.0',
      });
      const backupRequest = await getBackupRequest(ctx.db);
      expect(Date.parse(backupRequest!.requestedAt)).toBeGreaterThanOrEqual(
        Date.parse(attempt!.startedAt),
      );
      const calls = await box.calls();
      expect(installerCalls(calls)).toEqual([
        `installer --dir ${box.installDir} --version v1.5.0 --unattended`,
      ]);
      expect(calls).toContainEqual(
        expect.stringMatching(
          /^curl .*https:\/\/github\.com\/bergie81\/liedmotif\/releases\/download\/v1\.5\.0\/install\.sh$/,
        ),
      );
      const lastBackupRead = calls.lastIndexOf(backupCalls(calls).at(-1)!);
      expect(lastBackupRead).toBeGreaterThanOrEqual(0);
      expect(lastBackupRead).toBeLessThan(calls.findIndex((call) => call.startsWith('installer ')));
      // The installer's output goes to the journal, never to the report.
      expect(output).toContain('installer output');
    });

    it('handles a request once', async () => {
      await requestUpdate(ctx.db);
      const box = await host();
      await tick(box);
      const attempt = await getUpdateAttempt(ctx.db);

      await tick(box);

      expect(await getUpdateAttempt(ctx.db)).toEqual(attempt);
      expect(installerCalls(await box.calls())).toHaveLength(1);
    });

    it('takes nothing from the request but "please update"', async () => {
      await ctx.pool.query(
        `insert into app_settings (key, value) values ('updateRequest', $1::jsonb)`,
        [
          JSON.stringify({
            requestedAt: new Date().toISOString(),
            version: '0.1.0',
            flags: '--domain evil.example.com',
            command: 'rm -rf /',
          }),
        ],
      );
      const box = await host({ newest: 'v1.5.0' });

      await tick(box);

      expect(installerCalls(await box.calls())).toEqual([
        `installer --dir ${box.installDir} --version v1.5.0 --unattended`,
      ]);
      expect((await getUpdateAttempt(ctx.db))?.result).toBe('updated');
    });

    it('records `backup-failed` and never runs the installer when the Backup fails', async () => {
      await requestUpdate(ctx.db);
      const box = await host({ backup: 'failed' });

      await tick(box);

      expect(await getUpdateAttempt(ctx.db)).toMatchObject({
        result: 'backup-failed',
        fromVersion: '1.4.0',
        toVersion: '1.5.0',
        finishedAt: expect.any(String),
      });
      const calls = await box.calls();
      expect(installerCalls(calls)).toEqual([]);
      expect(calls.filter((call) => call.includes('install.sh'))).toEqual([]);
      expect(calls.filter((call) => /compose (stop|down|up|pull)/.test(call))).toEqual([]);
    });

    it('records `backup-failed` when no Backup newer than the attempt comes', async () => {
      await requestUpdate(ctx.db);
      const box = await host({ backup: 'never' });

      await tick(box);

      expect((await getUpdateAttempt(ctx.db))?.result).toBe('backup-failed');
      expect(installerCalls(await box.calls())).toEqual([]);
    });

    it('keeps waiting while the sidecar finishes a Backup it started earlier, then uses the next one', async () => {
      await requestUpdate(ctx.db);
      const box = await host({ backup: 'busy' });

      await tick(box);

      const attempt = await getUpdateAttempt(ctx.db);
      expect(attempt?.result).toBe('updated');
      expect(installerCalls(await box.calls())).toHaveLength(1);
      // The wait takes seconds, so only a report made with the result is later than the start.
      expect(Date.parse((await getUpdateHelperSeenAt(ctx.db))!)).toBeGreaterThan(
        Date.parse(attempt!.startedAt),
      );
    });

    it.each([
      ['the newest release is the installed one', '1.5.0', 'v1.5.0'],
      ['the newest release is older than the installed one', '1.6.0', 'v1.5.0'],
      ['the install is not a plain X.Y.Z release', 'local', 'v1.5.0'],
      ['the install is a prerelease', '1.5.0-rc.1', 'v1.5.0'],
    ])('records `up-to-date` and changes nothing when %s', async (_, installed, newest) => {
      await requestUpdate(ctx.db);
      const box = await host({ installed, newest });
      const files = await box.files();

      await tick(box);

      expect(await getUpdateAttempt(ctx.db)).toMatchObject({
        result: 'up-to-date',
        fromVersion: installed,
        finishedAt: expect.any(String),
      });
      const calls = await box.calls();
      expect(backupCalls(calls)).toEqual([]);
      expect(installerCalls(calls)).toEqual([]);
      expect(await getBackupRequest(ctx.db)).toBeNull();
      expect(await box.files()).toEqual(files);
    });

    it('records `update-failed` when the installer fails', async () => {
      await requestUpdate(ctx.db);
      const box = await host({ installerExit: 1 });

      await tick(box);

      expect(await getUpdateAttempt(ctx.db)).toMatchObject({
        result: 'update-failed',
        fromVersion: '1.4.0',
        toVersion: '1.5.0',
      });
      expect(installerCalls(await box.calls())).toHaveLength(1);
    });

    it('records `update-failed`, with no Backup, when the newest release cannot be looked up', async () => {
      await requestUpdate(ctx.db);
      const box = await host({ newest: null });

      await tick(box);

      expect(await getUpdateAttempt(ctx.db)).toMatchObject({
        result: 'update-failed',
        toVersion: null,
      });
      const calls = await box.calls();
      expect(backupCalls(calls)).toEqual([]);
      expect(installerCalls(calls)).toEqual([]);
    });

    it('closes an attempt a stopped helper left unfinished as `update-failed`, keeping what it found', async () => {
      const stale = {
        startedAt: '2026-01-01T00:00:00.000Z',
        finishedAt: null,
        result: null,
        fromVersion: '1.4.0',
        toVersion: '1.5.0',
      };
      await ctx.pool.query(
        `insert into app_settings (key, value) values
           ('updateRequest', '{"requestedAt": "2025-12-31T23:59:00.000Z"}'),
           ('updateAttempt', $1::jsonb)`,
        [JSON.stringify(stale)],
      );
      const box = await host();

      await tick(box);

      expect(await getUpdateAttempt(ctx.db)).toEqual({
        ...stale,
        finishedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
        result: 'update-failed',
      });
      expect(installerCalls(await box.calls())).toEqual([]);
    });

    it('still runs a request newer than the attempt a stopped helper left unfinished', async () => {
      await ctx.pool.query(
        `insert into app_settings (key, value) values ('updateAttempt', $1::jsonb)`,
        [
          JSON.stringify({
            startedAt: '2026-01-01T00:00:00.000Z',
            finishedAt: null,
            result: null,
            fromVersion: '1.4.0',
            toVersion: null,
          }),
        ],
      );
      await requestUpdate(ctx.db);
      const box = await host();

      await tick(box);

      expect((await getUpdateAttempt(ctx.db))?.result).toBe('updated');
      expect(installerCalls(await box.calls())).toHaveLength(1);
    });

    it('takes a request made while it runs as handled by that run', async () => {
      await requestUpdate(ctx.db);
      const box = await host({ requestDuringInstall: true });
      await tick(box);

      await tick(box);

      expect(installerCalls(await box.calls())).toHaveLength(1);
      expect((await getUpdateAttempt(ctx.db))?.result).toBe('updated');
    });

    it.skipIf(!hasFlock)(
      'hands its lock on the install folder to the installer it runs',
      async () => {
        await requestUpdate(ctx.db);
        const box = await host();

        await tick(box);

        const calls = await box.calls();
        expect(calls.indexOf('lock: the installer holds the install folder')).toBe(
          calls.findIndex((call) => call.startsWith('installer ')) + 1,
        );
      },
    );

    it.skipIf(!hasFlock)(
      'waits, starting nothing, while an installer run by hand holds the install folder',
      async () => {
        await requestUpdate(ctx.db);
        const box = await host();
        await holdLock(box.installDir);

        const output = await tick(box);

        expect(output).toMatch(/an install or update is running/);
        expect(await getUpdateAttempt(ctx.db)).toBeNull();
        const calls = await box.calls();
        expect(backupCalls(calls)).toEqual([]);
        expect(installerCalls(calls)).toEqual([]);
      },
    );
  });
});

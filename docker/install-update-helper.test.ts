import { chmod, readFile, stat, writeFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { machine, UPDATE_HELPER, type Machine } from './install-test-machine';

// One installer run spawns a few hundred short-lived processes, and some tests
// here run it twice: on a busy machine that passes Vitest's 5 s default.
vi.setConfig({ testTimeout: 30_000 });

const SERVICE = 'liedmotif-update-helper.service';
const TIMER = 'liedmotif-update-helper.timer';

const unitPath = (box: Machine, unit: string) => join(box.etcDir, 'systemd', 'system', unit);
const readUnit = (box: Machine, unit: string) => readFile(unitPath(box, unit), 'utf8');
/** Where the service runs the helper from: root's own copy, beside the units. */
const helperCopy = (box: Machine) => unitPath(box, 'liedmotif-update-helper.sh');

/** The root `systemctl` calls that name the update helper, after the first `since` calls. */
async function helperSystemctl(box: Machine, since = 0): Promise<string[]> {
  return (await box.calls())
    .slice(since)
    .filter((call) => call.startsWith('sudo systemctl') && call.includes('update-helper'));
}

describe('installer: the update helper', () => {
  it('writes the helper script, its service and a timer that runs it once a minute, and turns the timer on', async () => {
    const box = await machine();

    const { code, output } = await box.run();

    expect(code, output).toBe(0);
    const service = await readUnit(box, SERVICE);
    expect(service).toContain(`ExecStart=/bin/bash "${helperCopy(box)}" "${box.installDir}"`);
    const timer = await readUnit(box, TIMER);
    expect(timer).toMatch(/^OnCalendar=minutely$/m);
    expect(timer).toMatch(/^WantedBy=timers\.target$/m);
    expect(await helperSystemctl(box)).toEqual([
      `sudo systemctl enable ${TIMER}`,
      `sudo systemctl restart ${TIMER}`,
    ]);
    expect(await box.calls()).toContain('sudo systemctl daemon-reload');
    expect(output).toMatch(/==> Setting up the update helper/);
  });

  it("runs a root-owned copy of the release's helper from beside its units, never the one in the install folder", async () => {
    const box = await machine();

    const { code, output } = await box.run();

    expect(code, output).toBe(0);
    const copy = helperCopy(box);
    expect(copy.startsWith(`${box.installDir}/`)).toBe(false);
    expect(await readFile(copy, 'utf8')).toBe(await readFile(UPDATE_HELPER, 'utf8'));
    expect(await box.calls()).toEqual(
      expect.arrayContaining([`sudo chown root:root ${copy}`, `sudo chmod 644 ${copy}`]),
    );
    expect((await stat(copy)).mode & 0o777).toBe(0o644);
  });

  it('never overlaps a helper run, and never cuts a slow one short', async () => {
    const box = await machine();

    const { code, output } = await box.run();

    expect(code, output).toBe(0);
    const service = await readUnit(box, SERVICE);
    // A timer never starts a oneshot service that is still running.
    expect(service).toMatch(/^Type=oneshot$/m);
    expect(service).toMatch(/^TimeoutStartSec=infinity$/m);
  });

  it('sets the helper up on a VPS install too', async () => {
    const box = await machine();

    const { code, output } = await box.run('--domain', 'music.example.com');

    expect(code, output).toBe(0);
    await expect(stat(unitPath(box, SERVICE))).resolves.toBeTruthy();
    await expect(stat(unitPath(box, TIMER))).resolves.toBeTruthy();
    expect(await helperSystemctl(box)).toContain(`sudo systemctl enable ${TIMER}`);
  });

  it('refreshes the script, the service and the timer on an update, and never restarts a running helper', async () => {
    const box = await machine();
    await box.run('--version', '1.4.0');
    const service = await readUnit(box, SERVICE);
    const timer = await readUnit(box, TIMER);
    await writeFile(unitPath(box, SERVICE), '# an older service\n');
    await writeFile(unitPath(box, TIMER), '# an older timer\n');
    await writeFile(helperCopy(box), '# an older helper\n');
    const installCalls = (await box.calls()).length;

    const { code, output } = await box.run('--version', '1.5.0');

    expect(code, output).toBe(0);
    expect(await readUnit(box, SERVICE)).toBe(service);
    expect(await readUnit(box, TIMER)).toBe(timer);
    expect(await readFile(helperCopy(box), 'utf8')).toBe(await readFile(UPDATE_HELPER, 'utf8'));
    const calls = (await box.calls()).slice(installCalls);
    expect(calls).toContain('sudo systemctl daemon-reload');
    expect(await helperSystemctl(box, installCalls)).toEqual([
      `sudo systemctl enable ${TIMER}`,
      `sudo systemctl restart ${TIMER}`,
    ]);
    expect(calls.filter((call) => /systemctl/.test(call) && call.includes(SERVICE))).toEqual([]);
  });

  it('skips the helper on a machine without systemd, in one printed line, and installs the rest', async () => {
    const box = await machine({ systemd: false });

    const { code, output } = await box.run('--domain', 'music.example.com');

    expect(code, output).toBe(0);
    expect(output.split('\n').filter((line) => /update helper/i.test(line))).toEqual([
      expect.stringMatching(/^==> Skipping the update helper: .*systemd/),
    ]);
    await expect(stat(unitPath(box, SERVICE))).rejects.toThrow();
    await expect(stat(unitPath(box, TIMER))).rejects.toThrow();
    expect(await helperSystemctl(box)).toEqual([]);
    expect(output).toContain('Liedmotif 9.9.9 is running at https://music.example.com');
  });

  it('skips the helper for an install from a source checkout, in one printed line', async () => {
    const box = await machine({ fromCheckout: true });

    const { code, output } = await box.run('--domain', 'music.example.com');

    expect(code, output).toBe(0);
    expect(output.split('\n').filter((line) => /update helper/i.test(line))).toEqual([
      expect.stringMatching(/^==> Skipping the update helper: .*source checkout/),
    ]);
    await expect(stat(unitPath(box, SERVICE))).rejects.toThrow();
    await expect(stat(unitPath(box, TIMER))).rejects.toThrow();
    expect(await helperSystemctl(box)).toEqual([]);
  });

  it('turns the timer off when a release install moves to a source checkout', async () => {
    const box = await machine();
    await box.run('--domain', 'music.example.com');
    const since = (await box.calls()).length;

    const { code, output } = await box.runFromCheckout('--domain', 'music.example.com');

    expect(code, output).toBe(0);
    expect(await helperSystemctl(box, since)).toEqual([`sudo systemctl disable --now ${TIMER}`]);
  });

  it('only warns when the timer cannot be turned on: the app is already running', async () => {
    const box = await machine();
    await box.failSystemctl(TIMER);

    const { code, output } = await box.run('--domain', 'music.example.com');

    expect(code, output).toBe(0);
    expect(output).toMatch(/Warning: could not turn on the update helper/);
    expect(output).toContain('Liedmotif 9.9.9 is running at https://music.example.com');
  });

  it('only warns when the units cannot be written: an unattended run with no root for them', async () => {
    const box = await machine({ sudoNeedsPassword: true });

    const { code, output } = await box.run('--unattended', '--domain', 'music.example.com');

    expect(code, output).toBe(0);
    expect(output).toMatch(/Warning: could not turn on the update helper/);
    await expect(stat(unitPath(box, SERVICE))).rejects.toThrow();
    expect(await helperSystemctl(box)).toEqual([]);
    expect(output).toContain('Liedmotif 9.9.9 is running at https://music.example.com');
  });
});

describe('installer: an update the update helper runs, as root', () => {
  it.skipIf(process.getuid?.() === 0)(
    'keeps .env and the release files with the user who installed, so their next run by hand still works',
    async () => {
      const box = await machine();
      await box.run('--version', '1.4.0');
      const env = join(box.installDir, '.env');
      await chmod(env, 0o640);
      const owner = `${process.getuid?.()}:${process.getgid?.()}`;
      await box.becomeRoot();
      const since = (await box.calls()).length;

      const { code, output } = await box.run('--unattended', '--version', '1.5.0');

      expect(code, output).toBe(0);
      expect((await box.env()).LIEDMOTIF_VERSION).toBe('1.5.0');
      expect((await stat(env)).mode & 0o777).toBe(0o640);
      const chowns = (await box.calls()).slice(since).filter((call) => call.startsWith('chown '));
      expect(chowns).toContain(`chown -R ${owner} ${box.installDir}`);
      expect(chowns).toContainEqual(
        expect.stringMatching(new RegExp(`^chown ${owner} ${box.installDir}/\\.env\\.\\w+$`)),
      );
    },
  );
});

/** Locks the install folder `lock` as another installer or helper run would, until the test ends. */
async function holdLock(lock: string): Promise<void> {
  const holder = spawn('flock', ['-n', lock, '-c', 'echo locked && exec sleep 60'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  onTestFinished(() => {
    holder.kill();
  });
  await new Promise<void>((resolve, reject) => {
    holder.stdout.once('data', () => resolve());
    holder.once('exit', (code) => reject(new Error(`flock exited with ${code}`)));
  });
}

describe.skipIf(spawnSync('flock', ['--version']).error !== undefined)(
  'installer: never alongside another install or update of the same folder',
  () => {
    it('refuses to update while another installer or a helper run holds the folder, and changes nothing', async () => {
      const box = await machine();
      await box.run('--version', '1.4.0');
      const envBefore = await box.envFile();
      await holdLock(box.installDir);
      const since = (await box.calls()).length;

      const { code, output } = await box.run('--version', '1.5.0');

      expect(code).not.toBe(0);
      expect(output).toMatch(/another Liedmotif install or update is running in/);
      expect(await box.composeCalls(since)).toEqual([]);
      expect(await box.envFile()).toBe(envBefore);
    });

    it('runs when the update helper that started it holds the folder', async () => {
      const box = await machine();
      await box.run('--version', '1.4.0');

      const { code, output } = await box.runHoldingLock('--unattended', '--version', '1.5.0');

      expect(code, output).toBe(0);
      expect((await box.env()).LIEDMOTIF_VERSION).toBe('1.5.0');
    });
  },
);

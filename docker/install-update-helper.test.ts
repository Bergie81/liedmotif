import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { machine, UPDATE_HELPER, type Machine } from './install-test-machine';

// One installer run spawns a few hundred short-lived processes, and some tests
// here run it twice: on a busy machine that passes Vitest's 5 s default.
vi.setConfig({ testTimeout: 30_000 });

const SERVICE = 'liedmotif-update-helper.service';
const TIMER = 'liedmotif-update-helper.timer';

const unitPath = (box: Machine, unit: string) => join(box.etcDir, 'systemd', 'system', unit);
const readUnit = (box: Machine, unit: string) => readFile(unitPath(box, unit), 'utf8');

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
    const script = join(box.installDir, 'docker', 'update-helper.sh');
    expect(await readFile(script, 'utf8')).toBe(await readFile(UPDATE_HELPER, 'utf8'));
    const service = await readUnit(box, SERVICE);
    expect(service).toContain(`ExecStart=/bin/bash "${script}"`);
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
    const script = join(box.installDir, 'docker', 'update-helper.sh');
    await writeFile(unitPath(box, SERVICE), '# an older service\n');
    await writeFile(unitPath(box, TIMER), '# an older timer\n');
    await writeFile(script, '# an older helper\n');
    const installCalls = (await box.calls()).length;

    const { code, output } = await box.run('--version', '1.5.0');

    expect(code, output).toBe(0);
    expect(await readUnit(box, SERVICE)).toBe(service);
    expect(await readUnit(box, TIMER)).toBe(timer);
    expect(await readFile(script, 'utf8')).toBe(await readFile(UPDATE_HELPER, 'utf8'));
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

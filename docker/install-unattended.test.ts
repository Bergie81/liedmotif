import { describe, expect, it, vi } from 'vitest';
import { machine, TS_NAME, type Machine } from './install-test-machine';

// One installer run spawns a few hundred short-lived processes, and every test
// here runs it twice: on a busy machine that passes Vitest's 5 s default.
vi.setConfig({ testTimeout: 30_000 });

/** The update's steps after the first `since` calls: compose calls and health checks, in order. */
async function updateSteps(box: Machine, since: number): Promise<string[]> {
  return (await box.calls())
    .slice(since)
    .filter((call) => /^docker compose (?!version)/.test(call) || call.includes('/api/health'))
    .map((call) => (call.includes('/api/health') ? 'health check' : call));
}

describe('installer: unattended mode (--unattended)', () => {
  it('runs an update that needs no input with the same steps in the same order as a run by hand', async () => {
    const box = await machine();
    await box.run('--version', '1.4.0');
    const installCalls = (await box.calls()).length;

    const { code, output } = await box.run('--unattended', '--version', '1.5.0');

    expect(code, output).toBe(0);
    expect(await updateSteps(box, installCalls)).toEqual([
      `docker compose pull (in ${box.installDir})`,
      `docker compose stop web caddy (in ${box.installDir})`,
      `docker compose stop worker (in ${box.installDir})`,
      `docker compose up --no-build --exit-code-from migrate migrate (in ${box.installDir})`,
      `docker compose up -d --no-build (in ${box.installDir})`,
      'health check',
    ]);
    expect((await box.env()).LIEDMOTIF_VERSION).toBe('1.5.0');
    expect(output).toMatch(new RegExp(`Liedmotif 1\\.5\\.0 is running at https://${TS_NAME}\\n*$`));
  });

  it('fails an update that needs a Tailscale sign-in before stopping anything or touching .env', async () => {
    const box = await machine();
    await box.run('--version', '1.4.0');
    const before = await box.envFile();
    const installCalls = (await box.calls()).length;
    await box.signOutOfTailscale();

    const { code, output } = await box.run('--unattended', '--version', '1.5.0');

    expect(code).not.toBe(0);
    expect(output).toMatch(/Error during "Checking Tailscale"/);
    expect(output).toMatch(/not signed in to Tailscale/);
    expect(output).toMatch(/Nothing was stopped/);
    expect(output).toContain('sudo tailscale up');
    const calls = (await box.calls()).slice(installCalls);
    expect(calls.filter((call) => call.includes('tailscale up'))).toEqual([]);
    expect(await box.composeCalls(installCalls)).toEqual([]);
    expect(await box.envFile()).toBe(before);
  });

  it('fails instead of asking for a sudo password, before stopping anything or touching .env', async () => {
    const box = await machine({ sudoNeedsPassword: true });
    await box.run('--version', '1.4.0');
    const before = await box.envFile();
    const installCalls = (await box.calls()).length;

    const { code, output } = await box.run('--unattended', '--version', '1.5.0');

    expect(code).not.toBe(0);
    expect(output).toMatch(/needs root/);
    expect(output).toMatch(/sudo password/);
    const calls = (await box.calls()).slice(installCalls);
    expect(
      calls.filter((call) => call.startsWith('sudo ') && !call.startsWith('sudo -n ')),
    ).toEqual([]);
    expect(await box.composeCalls(installCalls)).toEqual([]);
    expect(await box.envFile()).toBe(before);
  });

  it('names the sudo password as the reason when Docker is reachable only through sudo', async () => {
    const box = await machine({ sudoNeedsPassword: true, dockerGroup: false });
    await box.run('--version', '1.4.0');
    const installCalls = (await box.calls()).length;

    const { code, output } = await box.run('--unattended', '--version', '1.5.0');

    expect(code).not.toBe(0);
    expect(output).toMatch(/Error during "Checking Docker"/);
    expect(output).toMatch(/sudo password/);
    expect(await box.composeCalls(installCalls)).toEqual([]);
  });
});

describe('installer: a run by hand (no --unattended)', () => {
  it('waits for the Tailscale sign-in on an update and then updates', async () => {
    const box = await machine();
    await box.run('--version', '1.4.0');
    const installCalls = (await box.calls()).length;
    await box.signOutOfTailscale();

    const { code, output } = await box.run('--version', '1.5.0');

    expect(code, output).toBe(0);
    expect((await box.calls()).slice(installCalls)).toContain('sudo tailscale up');
    expect(output).toContain('https://login.tailscale.com/a/1a2b3c4d5e');
    expect((await box.env()).LIEDMOTIF_VERSION).toBe('1.5.0');
  });

  it('uses plain sudo, never -n', async () => {
    const box = await machine({ sudoNeedsPassword: true });

    const { code, output } = await box.run();

    expect(code, output).toBe(0);
    const sudo = (await box.calls()).filter((call) => call.startsWith('sudo '));
    expect(sudo.length).toBeGreaterThan(0);
    expect(sudo.filter((call) => call.startsWith('sudo -n'))).toEqual([]);
  });
});

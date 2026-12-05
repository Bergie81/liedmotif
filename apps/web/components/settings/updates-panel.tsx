'use client';

// Settings → Updates, the live part: the running and the newest version, Check
// now, the update preference, whether the Update helper on the server reports,
// and how to update once a newer release is out: Update now while the helper
// reports, the commands otherwise.
// Whether the Instance is up to date, or could not check, whether an update
// runs and how the last one ended are states on the page; what one press of
// Check now or Update now did, or a saved preference, is a toast.

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ExternalLink } from 'lucide-react';
import {
  LIEDMOTIF_REPOSITORY,
  type FinishedUpdateAttempt,
  type UpdatePreference,
  type UpdatesOverview,
} from '@liedmotif/shared';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { DefinitionRows } from '@/components/settings/definition-rows';
import { segmentedListClass, segmentedTriggerClass } from '@/components/ui/design-system';
import { DocsLink } from '@/components/ui/docs-link';
import { largeSecondaryButtonClass, primaryButtonClass } from '@/components/ui/form-styles';
import { apiFetch, apiFetchJson } from '@/lib/http/api-fetch';
import { cn } from '@/lib/cn';
import { toast } from '@/lib/toast';
import type { SettingsStatus } from '@/lib/settings/settings-hub-model';
import { formatBackupTime } from './backups-form-model';
import {
  SettingsCard,
  SettingsFeedback,
  SettingsFootnote,
  SettingsSection,
  SettingsStatusBadge,
} from './settings-ui';

const CHECK_KEY = 'update-check';
const PREFERENCE_KEY = 'update-preference';
const UPDATE_KEY = 'update-now';
/**
 * How often the page asks while an update runs. The app goes offline during
 * it, so a failed ask only waits for the next one.
 */
const UPDATE_POLL_MS = 5_000;

/** The update preferences; Install automatically needs the update helper on the host. */
const PREFERENCE_CHOICES: {
  value: UpdatePreference;
  label: string;
  hint: string;
  saved: string;
}[] = [
  {
    value: 'off',
    label: 'Off',
    hint: 'The instance never asks GitHub by itself. Check Now still works.',
    saved: 'Update checks turned off.',
  },
  {
    value: 'notify',
    label: 'Notify me',
    hint: 'Once a day the instance asks GitHub for the newest release.',
    saved: 'Daily update checks turned on.',
  },
  {
    value: 'automatic',
    label: 'Install automatically',
    hint: 'Between 04:00 and 06:00 instance time, when nobody is listening and no music is being made, the instance makes a backup and installs the newest release. Each release is tried once. A failed database update leaves the instance stopped until you look at the server.',
    saved: 'Automatic updates turned on.',
  },
];

const INSTALLER_COMMAND = `curl -fsSL https://github.com/${LIEDMOTIF_REPOSITORY}/releases/latest/download/install.sh | bash`;
const SOURCE_COMMANDS = ['docker compose down', 'git pull', 'docker compose up -d --build'].join(
  '\n',
);

function statusSummary(overview: UpdatesOverview): { status: SettingsStatus; detail: string } {
  const { check, timezone } = overview;
  if (overview.checkFailed && check.failedAt) {
    const failed = formatBackupTime(check.failedAt, timezone);
    return {
      status: { label: 'Could not check', tone: 'warn' },
      detail: check.checkedAt
        ? `GitHub could not be reached on ${failed}. The last answer, from ${formatBackupTime(check.checkedAt, timezone)}, is shown.`
        : `GitHub could not be reached on ${failed}.`,
    };
  }
  if (overview.updateAvailable) {
    return {
      status: { label: 'Update available', tone: 'warn' },
      detail: `Liedmotif ${check.newestVersion} is available.`,
    };
  }
  if (check.checkedAt) {
    return {
      status: { label: 'Up to date', tone: 'ok' },
      detail: 'This instance runs the newest release.',
    };
  }
  return {
    status: { label: 'Not checked', tone: 'muted' },
    detail: 'Press Check Now to ask GitHub for the newest release.',
  };
}

function helperSummary(overview: UpdatesOverview): { status: SettingsStatus; detail: string } {
  if (overview.helper === 'present') {
    return {
      status: { label: 'Reporting', tone: 'ok' },
      detail: 'It runs on the server and reports every minute.',
    };
  }
  if (overview.helper === 'silent' && overview.helperSeenAt) {
    return {
      status: { label: 'Not reporting', tone: 'warn' },
      detail: `It last reported on ${formatBackupTime(overview.helperSeenAt, overview.timezone)}. Until it reports again, updates run with the installer command.`,
    };
  }
  return {
    status: { label: 'Not installed', tone: 'muted' },
    detail:
      'The installer sets it up on a server with systemd, and an existing install gets it the next time the installer command runs. Until then, updates run with the installer command.',
  };
}

/** How the last attempt ended, as one state line; `runningVersion` is the version that answers now. */
function LastAttempt({
  attempt,
  runningVersion,
  timezone,
}: {
  attempt: FinishedUpdateAttempt;
  runningVersion: string;
  timezone: string;
}) {
  const at = formatBackupTime(attempt.finishedAt, timezone);
  switch (attempt.result) {
    case 'updated':
      return (
        <SettingsFeedback kind="success">
          Updated to {attempt.toVersion ?? runningVersion} on {at}.
        </SettingsFeedback>
      );
    case 'up-to-date':
      return (
        <SettingsFeedback kind="info">
          The last update on {at} found nothing newer to install.
        </SettingsFeedback>
      );
    case 'backup-failed':
      return (
        <SettingsFeedback kind="error">
          The update on {at} did not start: the backup failed, so nothing changed. See{' '}
          <Link href="/settings/backups" className="underline underline-offset-2">
            Backups
          </Link>
          .
        </SettingsFeedback>
      );
    case 'update-failed':
      return (
        <SettingsFeedback kind="error">
          The update on {at} did not go through. Liedmotif {runningVersion} still runs. See{' '}
          <DocsLink path="updates">the update guide</DocsLink>.
        </SettingsFeedback>
      );
  }
}

function Command({ label, children }: { label: string; children: string }) {
  return (
    <div className="border-b border-line py-3 last:border-b-0">
      <div className="mb-2 text-[14px] font-semibold text-paper">{label}</div>
      <pre className="overflow-x-auto whitespace-pre rounded-card-sm border border-line-2 bg-paper/[0.03] px-3 py-2 font-mono text-[11.5px] leading-[1.6] text-muted">
        {children}
      </pre>
    </div>
  );
}

export function UpdatesPanel({ initial }: { initial: UpdatesOverview }) {
  const router = useRouter();
  const [overview, setOverview] = useState(initial);
  const [checking, setChecking] = useState(false);
  const [savingPreference, setSavingPreference] = useState(false);
  const [confirmingUpdate, setConfirmingUpdate] = useState(false);
  const loadedVersion = initial.runningVersion;

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const result = await apiFetch<UpdatesOverview>('/api/settings/updates', {
        cache: 'no-store',
        signal,
      });
      if (!result.ok || signal?.aborted) return;
      // The new release answers: load its page, not this one's code.
      if (result.data.runningVersion !== loadedVersion) {
        window.location.reload();
        return;
      }
      setOverview(result.data);
    },
    [loadedVersion],
  );

  const updateRunning = overview.offer.running;
  useEffect(() => {
    if (!updateRunning) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A poll still waiting when the page closes must neither reload nor poll on.
    const stop = new AbortController();
    const poll = () => {
      timer = setTimeout(async () => {
        await refresh(stop.signal);
        if (!stop.signal.aborted) poll();
      }, UPDATE_POLL_MS);
    };
    poll();
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, [updateRunning, refresh]);

  async function updateNow() {
    toast.dismiss(UPDATE_KEY);
    const result = await apiFetch<UpdatesOverview>('/api/settings/updates/run', {
      method: 'POST',
    });
    setConfirmingUpdate(false);
    if (!result.ok) {
      toast.error(result.message, { key: UPDATE_KEY });
      // A refused request shows the page as it stands: the update that runs, or the commands.
      void refresh();
      return;
    }
    setOverview(result.data);
    toast.success('Update requested.', { key: UPDATE_KEY });
  }

  async function savePreference(preference: UpdatePreference) {
    if (savingPreference || preference === overview.preference) return;
    setSavingPreference(true);
    toast.dismiss(PREFERENCE_KEY);
    const result = await apiFetchJson<UpdatesOverview>('/api/settings/updates', 'PUT', {
      preference,
    });
    setSavingPreference(false);
    if (!result.ok) {
      toast.error(result.message, { key: PREFERENCE_KEY });
      return;
    }
    // Only the preference: a Check now still on its way owns the check fields.
    setOverview((current) => ({ ...current, preference: result.data.preference }));
    router.refresh();
    const saved = PREFERENCE_CHOICES.find((choice) => choice.value === result.data.preference);
    if (saved) toast.success(saved.saved, { key: PREFERENCE_KEY });
  }

  async function checkNow() {
    if (checking) return;
    setChecking(true);
    toast.dismiss(CHECK_KEY);
    const result = await apiFetch<UpdatesOverview>('/api/settings/updates/check', {
      method: 'POST',
    });
    setChecking(false);
    if (!result.ok) {
      toast.error(result.message, { key: CHECK_KEY });
      return;
    }
    const checked = result.data;
    // Everything but the preference, which a save made meanwhile owns.
    setOverview((current) => ({ ...checked, preference: current.preference }));
    // The shell's Settings dot and the hub label read the stored check.
    router.refresh();
    if (checked.checkFailed) {
      toast.error('Could not reach GitHub. Try again later.', { key: CHECK_KEY });
    } else if (checked.updateAvailable) {
      toast.info(`Liedmotif ${checked.check.newestVersion} is available.`, { key: CHECK_KEY });
    } else {
      toast.success('Liedmotif is up to date.', { key: CHECK_KEY });
    }
  }

  const { check, timezone, offer } = overview;
  const summary = statusSummary(overview);
  const helper = helperSummary(overview);
  const preferenceHint = PREFERENCE_CHOICES.find(
    (choice) => choice.value === overview.preference,
  )?.hint;
  // Offered only while a helper can carry it out; kept while on, so the page shows the setting.
  const preferenceChoices = PREFERENCE_CHOICES.filter(
    (choice) =>
      choice.value !== 'automatic' ||
      overview.helper === 'present' ||
      overview.preference === 'automatic',
  );

  return (
    <div className="mt-6 @container">
      <div className="@split:grid @split:grid-cols-2 @split:items-start @split:gap-x-12">
        <SettingsSection title="Version">
          <SettingsCard>
            <div className="mb-1 flex items-center justify-between gap-3">
              <span className="text-[15px] font-semibold">Liedmotif</span>
              <SettingsStatusBadge status={summary.status} />
            </div>
            <p
              suppressHydrationWarning
              className={cn('mb-2 text-[12.5px]', overview.checkFailed ? 'text-warn' : 'text-dim')}
            >
              {summary.detail}
            </p>
            <DefinitionRows
              rows={[
                { label: 'Running version', value: overview.runningVersion, tone: 'muted' },
                {
                  label: 'Newest version',
                  value: check.newestVersion ?? 'Unknown',
                  tone: overview.updateAvailable ? 'warn' : 'muted',
                },
                {
                  label: 'Last checked',
                  value: check.checkedAt ? formatBackupTime(check.checkedAt, timezone) : 'Never',
                  tone: 'muted',
                },
              ]}
            />
            {overview.releaseNotesUrl ? (
              <a
                href={overview.releaseNotesUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 inline-flex items-center gap-1 text-[13px] font-semibold text-lamp underline underline-offset-2 hover:text-paper"
              >
                Release notes for {check.newestVersion}
                <ExternalLink className="h-3 w-3 flex-none" aria-hidden />
              </a>
            ) : null}
          </SettingsCard>
          <button
            type="button"
            onClick={() => void checkNow()}
            disabled={checking}
            className={`${largeSecondaryButtonClass} mt-4 w-full`}
          >
            {checking ? 'Checking…' : 'Check Now'}
          </button>
        </SettingsSection>

        <SettingsSection title="Update Checks">
          <SettingsCard>
            <div className="py-3">
              <div className={segmentedListClass} role="group" aria-label="Update checks">
                {preferenceChoices.map((choice) => {
                  const active = overview.preference === choice.value;
                  return (
                    <button
                      key={choice.value}
                      type="button"
                      data-state={active ? 'active' : 'inactive'}
                      aria-pressed={active}
                      disabled={savingPreference}
                      onClick={() => void savePreference(choice.value)}
                      className={segmentedTriggerClass}
                    >
                      {choice.label}
                    </button>
                  );
                })}
              </div>
              {preferenceHint ? (
                <p className="mt-2 text-[12.5px] text-dim">{preferenceHint}</p>
              ) : null}
            </div>
          </SettingsCard>
        </SettingsSection>

        <SettingsSection title="Update Helper">
          <SettingsCard>
            <div className="mb-1 flex items-center justify-between gap-3">
              <span className="text-[15px] font-semibold">Update helper</span>
              <SettingsStatusBadge status={helper.status} />
            </div>
            <p suppressHydrationWarning className="mb-2 text-[12.5px] text-dim">
              {helper.detail}
            </p>
          </SettingsCard>
        </SettingsSection>

        {offer.running || offer.lastAttempt || offer.updateNow ? (
          <SettingsSection title="Update">
            <div className="space-y-3">
              {offer.running ? (
                <SettingsFeedback kind="info">
                  An update is running. A backup is made first, then the app goes offline for about
                  a minute while the new release starts. This page comes back by itself.
                </SettingsFeedback>
              ) : null}
              {offer.lastAttempt ? (
                <LastAttempt
                  attempt={offer.lastAttempt}
                  runningVersion={overview.runningVersion}
                  timezone={timezone}
                />
              ) : null}
              {offer.updateNow ? (
                <>
                  <p className="text-[12.5px] text-dim">
                    Installs Liedmotif {check.newestVersion} on the server. A backup is made first.
                  </p>
                  <button
                    type="button"
                    onClick={() => setConfirmingUpdate(true)}
                    className={`${primaryButtonClass} w-full`}
                  >
                    Update Now
                  </button>
                </>
              ) : null}
            </div>
          </SettingsSection>
        ) : null}

        {offer.commands ? (
          <SettingsSection title="How to Update">
            <SettingsCard>
              <p className="mb-1 text-[12.5px] text-dim">
                Back up first in{' '}
                <Link href="/settings/backups" className="text-lamp hover:text-paper">
                  Backups
                </Link>
                . The music stops for about a minute, so pick a moment when nobody is listening.
              </p>
              <Command label="Installed with the installer">{INSTALLER_COMMAND}</Command>
              <Command label="Laptop or source install">{SOURCE_COMMANDS}</Command>
            </SettingsCard>
            <SettingsFootnote>
              Run the installer line on the server. Installed with --domain or --dir? End the line
              with bash -s -- and those flags instead of bash, for example bash -s -- --domain
              music.example.com. Run the laptop lines in your liedmotif folder.
            </SettingsFootnote>
            <p className="mt-3 text-[13px]">
              <DocsLink path="updates">The update guide</DocsLink>
            </p>
          </SettingsSection>
        ) : null}
      </div>
      {confirmingUpdate ? (
        <ConfirmDialog
          heading={`Update to ${check.newestVersion}?`}
          body="The music stops for about a minute for everybody listening. A backup is made first, and the update starts only when it succeeds."
          confirmLabel="Update Now"
          onConfirm={updateNow}
          onClose={() => setConfirmingUpdate(false)}
        />
      ) : null}
    </div>
  );
}

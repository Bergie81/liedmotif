'use client';

// Settings → Updates, the live part: the running and the newest version, Check
// now, and how to update once a newer release is out. Whether the Instance is
// up to date, or could not check, is a state on the page; what one press of
// Check now found is a toast.

import { useState } from 'react';
import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import type { UpdatesOverview } from '@liedmotif/shared';
import { DefinitionRows } from '@/components/settings/definition-rows';
import { DocsLink } from '@/components/ui/docs-link';
import { largeSecondaryButtonClass } from '@/components/ui/form-styles';
import { apiFetch } from '@/lib/http/api-fetch';
import { cn } from '@/lib/cn';
import { toast } from '@/lib/toast';
import type { SettingsStatus } from '@/lib/settings/settings-hub-model';
import { formatBackupTime } from './backups-form-model';
import {
  SettingsCard,
  SettingsFootnote,
  SettingsSection,
  SettingsStatusBadge,
} from './settings-ui';

const CHECK_KEY = 'update-check';

const INSTALLER_COMMAND =
  'curl -fsSL https://github.com/bergie81/liedmotif/releases/latest/download/install.sh | bash';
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
  const [overview, setOverview] = useState(initial);
  const [checking, setChecking] = useState(false);

  async function checkNow() {
    if (checking) return;
    setChecking(true);
    toast.dismiss(CHECK_KEY);
    const result = await apiFetch<UpdatesOverview>('/api/settings/updates/check', {
      method: 'POST',
    });
    if (result.ok) {
      setOverview(result.data);
      if (result.data.updateAvailable) {
        toast.info(`Liedmotif ${result.data.check.newestVersion} is available.`, {
          key: CHECK_KEY,
        });
      } else {
        toast.success('Liedmotif is up to date.', { key: CHECK_KEY });
      }
    } else {
      // The failure was recorded, so the page re-reads it to show the state.
      const current = await apiFetch<UpdatesOverview>('/api/settings/updates', {
        cache: 'no-store',
      });
      if (current.ok) setOverview(current.data);
      toast.error(result.message, { key: CHECK_KEY });
    }
    setChecking(false);
  }

  const { check, timezone } = overview;
  const summary = statusSummary(overview);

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
              className={cn(
                'mb-2 text-[12.5px]',
                summary.status.label === 'Could not check' ? 'text-warn' : 'text-dim',
              )}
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

        {overview.updateAvailable ? (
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
              Run the installer line on the server, with the --domain and --dir you installed with.
              Run the laptop lines in your liedmotif folder.
            </SettingsFootnote>
            <p className="mt-3 text-[13px]">
              <DocsLink path="updates">The update guide</DocsLink>
            </p>
          </SettingsSection>
        ) : null}
      </div>
    </div>
  );
}

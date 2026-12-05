import { SettingsPageHeader } from '@/components/settings/settings-ui';
import { UpdatesPanel } from '@/components/settings/updates-panel';
import { readUpdatesOverview } from '@/lib/admin/updates';
import { getDb } from '@/lib/db';
import { requireAdmin } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

export default async function UpdatesPage() {
  await requireAdmin();
  const overview = await readUpdatesOverview(getDb());

  return (
    <section>
      <SettingsPageHeader
        title="Updates"
        description="See which version this instance runs, check for a newer release, and how to install it."
        docs={{ path: 'updates', label: 'How updates work' }}
      />
      <UpdatesPanel initial={overview} />
    </section>
  );
}

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from 'graphile-worker';
import { moreLikeThisResponseSchema, MAX_USER_PROMPT_LENGTH } from '@liedmotif/shared';
import {
  addPlaylistTracks,
  createPerson,
  createPlaylist,
  ensureOwnerPerson,
  setPlaylistShared,
  updatePerson,
  updateUsageLimits,
} from '@liedmotif/db';
import { ProviderError } from '@liedmotif/providers';
import {
  connectTestDb,
  createGenerationRequest,
  createProviderJob,
  createSession,
  createTrack,
  createUser,
  GENERATION_FIXTURE_TABLES,
  TEST_DATABASE_URL,
  truncateTables,
  type TestDb,
} from '@liedmotif/db/testing';

// More Like This with a context ("for cooking"): the new Session's music is
// the seed's exactly, and everything written around it — Name, track titles,
// cover concept, activity, a vocal seed's lyric notes — is the seeded naming
// call's answer to the context. The context is the Session's prompt history.
// With a context the naming call is required: a refusal starts nothing. A
// language pick, or on Auto Detect the language the context is written in, is
// the one music field the call may change: the sung language.

/** The part of the naming call's input these tests read. */
type NamingInput = {
  context?: string | null;
  language?: string | null;
  snapshot: { lyricContext: string };
  listener?: {
    name?: string;
    about?: string;
    people?: { name: string; about: string }[];
  } | null;
  avoidTitles?: string[];
};

type NamingAnswer = {
  title: string;
  trackTitles: string[];
  lyricContext: string;
  coverConcept: string;
  autoCoverStyle: 'photographic' | null;
  activity?: string;
  includesListener?: boolean;
  language?: string;
};

const holder = vi.hoisted(() => ({
  db: null as unknown,
  viewerUserId: null as string | null,
  /** Whether a text LLM is configured. */
  llmConfigured: true,
  /** Every input the naming call was handed, oldest first. */
  namingCalls: [] as unknown[],
  /** The scripted naming answer; a function may throw to fail the call. */
  naming: null as null | ((input: unknown) => unknown),
}));
vi.mock('@/lib/db', () => ({ getDb: () => holder.db }));
vi.mock('@/lib/auth/session', () => ({
  getAdminSession: async () => (holder.viewerUserId ? { user: { id: holder.viewerUserId } } : null),
  getAppSession: async () => (holder.viewerUserId ? { user: { id: holder.viewerUserId } } : null),
}));
// Hermetic providers: the mock music provider, and the mock text LLM with a
// scripted naming call that records what reached it. No network, no spend.
vi.mock('@/lib/providers/providers', async () => {
  const { mockLlmProvider, mockMusicProvider } = await import('@liedmotif/providers');
  const music = mockMusicProvider();
  const llm = mockLlmProvider();
  const scripted: typeof llm = {
    ...llm,
    async createSessionMetadata(input) {
      holder.namingCalls.push(input);
      return holder.naming
        ? (holder.naming(input) as Awaited<ReturnType<typeof llm.createSessionMetadata>>)
        : llm.createSessionMetadata(input);
    },
  };
  return {
    getLlmProvider: async () => (holder.llmConfigured ? scripted : null),
    getMusicProvider: () => music,
    getStorageProvider: () => ({ stat: async () => null }),
  };
});

const { POST: moreLikeThis } = await import('@/app/api/sessions/more-like-this/route');

const skip = !TEST_DATABASE_URL;
let testDb: TestDb;

const SEED_NOTES = 'theme: night drive; people: Mira, my sister';
const VOCAL_SEED = {
  stylePrompt: 'warm synthwave, night drive',
  // As stored after the Guardrails stamped the avoid text into the negative terms.
  negativeTerms: ['country', 'country twang'],
  genreTags: ['synthwave'],
  mood: 'wistful',
  activity: 'running',
  vocalMode: 'vocal' as const,
  energy: 'high' as const,
  voiceGender: 'female',
  language: 'English',
  bpm: 112,
  key: 'F minor',
  styleStrength: 0.7,
  novelty: 0.3,
  userAvoid: 'country twang',
  useOwnVoice: false,
  title: 'Night Drive',
  trackTitles: ['Neon Exit', 'Tail Lights'],
  lyricContext: SEED_NOTES,
  seedParameters: { baseSeed: 7, rerollSalt: 0 },
};
const MUSIC_FIELDS = [
  'stylePrompt',
  'negativeTerms',
  'genreTags',
  'mood',
  'energy',
  'bpm',
  'key',
  'seedParameters',
  'styleStrength',
  'novelty',
  'userAvoid',
  'vocalMode',
  'voiceGender',
  'language',
  'useOwnVoice',
] as const;

const COOKING: NamingAnswer = {
  title: 'Kitchen Lights',
  trackTitles: ['Simmer', 'Zest', 'Garlic Moon'],
  lyricContext: 'theme: cooking dinner; people: Mira, my sister',
  coverConcept: 'A steaming pot under a warm kitchen lamp.',
  autoCoverStyle: 'photographic',
  activity: 'cooking',
};

/** A track of the viewer's own, made by a Session with `snapshot`; that Session is active. */
async function seedOwnTrack(snapshot: Record<string, unknown> = VOCAL_SEED) {
  const ownerUserId = holder.viewerUserId!;
  const sessionId = await createSession(testDb.db, {
    ownerUserId,
    styleSnapshot: snapshot,
    title: 'Night Drive',
  });
  const requestId = await createGenerationRequest(testDb.db, {
    ownerUserId,
    activitySessionId: sessionId,
  });
  const jobId = await createProviderJob(testDb.db, { generationRequestId: requestId });
  const trackId = await createTrack(testDb.db, {
    ownerUserId,
    generationRequestId: requestId,
    providerJobId: jobId,
  });
  return { sessionId, trackId };
}

/** A track of another user's, Lounge-audible to everyone through a shared Playlist. */
async function seedForeignTrack(sharerId: string) {
  const sharerSession = await createSession(testDb.db, {
    ownerUserId: sharerId,
    styleSnapshot: VOCAL_SEED,
  });
  const requestId = await createGenerationRequest(testDb.db, {
    ownerUserId: sharerId,
    activitySessionId: sharerSession,
  });
  const jobId = await createProviderJob(testDb.db, { generationRequestId: requestId });
  const trackId = await createTrack(testDb.db, {
    ownerUserId: sharerId,
    generationRequestId: requestId,
    providerJobId: jobId,
  });
  const playlist = await createPlaylist(testDb.db, { ownerUserId: sharerId, name: 'Shelf' });
  await addPlaylistTracks(testDb.db, {
    ownerUserId: sharerId,
    playlistId: playlist.id,
    trackIds: [trackId],
  });
  await setPlaylistShared(testDb.db, {
    ownerUserId: sharerId,
    playlistId: playlist.id,
    audience: { kind: 'everyone' },
  });
  return trackId;
}

/** Give `ownerUserId` an own About and the People Anna and Jonas, each with an About. */
async function seedPeople(ownerUserId: string, prefix = '') {
  const owner = await ensureOwnerPerson(testDb.db, ownerUserId);
  await updatePerson(testDb.db, {
    ownerUserId,
    personId: owner.id,
    name: owner.name,
    about: `${prefix}grew up by the sea`,
  });
  await createPerson(testDb.db, { ownerUserId, name: 'Anna', about: `${prefix}bakes sourdough` });
  await createPerson(testDb.db, { ownerUserId, name: 'Jonas', about: `${prefix}plays chess` });
}

function post(body: Record<string, unknown>) {
  return moreLikeThis(
    new Request('http://localhost/api/sessions/more-like-this', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ clientId: 'mlt-context-test', ...body }),
    }),
  );
}

async function createdSession(response: Response) {
  expect(response.status).toBe(200);
  const parsed = moreLikeThisResponseSchema.parse(await response.json());
  if (!parsed.ok) throw new Error(`expected a session, got ${parsed.error.code}`);
  const { rows } = await testDb.pool.query<{
    title: string;
    user_prompt: string | null;
    cover_concept: string | null;
    auto_cover_style: string | null;
    includes_listener: boolean;
    skip_profile: boolean;
    snapshot: Record<string, unknown>;
  }>(
    `select title, user_prompt, cover_concept, auto_cover_style, includes_listener, skip_profile,
            session_style_snapshot as snapshot
       from activity_sessions where id = $1`,
    [parsed.data.session.id],
  );
  return rows[0]!;
}

async function refusal(response: Response) {
  const parsed = moreLikeThisResponseSchema.parse(await response.json());
  if (parsed.ok) throw new Error('expected a refusal');
  return { status: response.status, ...parsed.error };
}

/** What a refused request must leave behind: no new row, nothing queued, the active Session active. */
async function expectNothingStarted(activeSessionId: string) {
  const sessions = await testDb.pool.query<{ id: string; status: string }>(
    'select id, status from activity_sessions where owner_user_id = $1',
    [holder.viewerUserId],
  );
  expect(sessions.rows).toEqual([{ id: activeSessionId, status: 'active' }]);
  const jobs = await testDb.pool.query('select 1 from graphile_worker._private_jobs');
  expect(jobs.rowCount).toBe(0);
}

beforeAll(async () => {
  if (skip) return;
  testDb = await connectTestDb('more-like-this-with-a-context-test');
  holder.db = testDb.db;
  await runMigrations({ connectionString: TEST_DATABASE_URL });
}, 60_000);
afterAll(async () => {
  if (skip) return;
  await testDb.pool.end();
});
beforeEach(async () => {
  if (skip) return;
  await truncateTables(testDb.pool, [...GENERATION_FIXTURE_TABLES, 'app_settings']);
  await testDb.pool.query('delete from graphile_worker._private_jobs');
  holder.viewerUserId = await createUser(testDb.db);
  holder.llmConfigured = true;
  holder.namingCalls = [];
  holder.naming = () => COOKING;
});

describe.skipIf(skip)('POST /api/sessions/more-like-this — with a context', () => {
  it('keeps the seed’s music and stores the naming call’s answer to the context', async () => {
    const { trackId } = await seedOwnTrack();

    const stored = await createdSession(
      await post({ seedTrackIds: [trackId], context: ' for cooking ' }),
    );

    for (const field of MUSIC_FIELDS) expect(stored.snapshot[field]).toEqual(VOCAL_SEED[field]);
    expect(stored.title).toBe('Kitchen Lights');
    expect(stored.snapshot.trackTitles).toEqual(COOKING.trackTitles);
    expect(stored.snapshot.lyricContext).toBe(COOKING.lyricContext);
    expect(stored.snapshot.activity).toBe('cooking');
    expect(stored.cover_concept).toBe(COOKING.coverConcept);
    expect(stored.auto_cover_style).toBe('photographic');
    expect(stored.user_prompt).toBe('for cooking');
  });

  it('hands the call the context, the seed’s lyric notes and the seed’s names as taken', async () => {
    const { trackId } = await seedOwnTrack();

    await createdSession(await post({ seedTrackIds: [trackId], context: 'for cooking' }));

    expect(holder.namingCalls).toHaveLength(1);
    const input = holder.namingCalls[0] as NamingInput;
    expect(input.context).toBe('for cooking');
    expect(input.snapshot.lyricContext).toBe(SEED_NOTES);
    expect(input.avoidTitles).toEqual(['Night Drive', 'Neon Exit', 'Tail Lights']);
  });

  it('stores lyric notes for a vocal seed when the listener has no profile', async () => {
    await testDb.pool.query(`update "user" set name = '' where id = $1`, [holder.viewerUserId]);
    const { trackId } = await seedOwnTrack();

    const stored = await createdSession(
      await post({ seedTrackIds: [trackId], context: 'for cooking' }),
    );

    expect(stored.snapshot.lyricContext).toBe(COOKING.lyricContext);
  });

  it('stores no lyric notes for an instrumental seed', async () => {
    const { trackId } = await seedOwnTrack({
      ...VOCAL_SEED,
      vocalMode: 'instrumental',
      lyricContext: '',
    });

    const stored = await createdSession(
      await post({ seedTrackIds: [trackId], context: 'for cooking' }),
    );

    expect(stored.snapshot.lyricContext).toBe('');
    expect(stored.title).toBe('Kitchen Lights');
  });

  it('clears the seed’s activity when the answer has none', async () => {
    const { trackId } = await seedOwnTrack();
    holder.naming = () => ({ ...COOKING, activity: undefined });

    const stored = await createdSession(
      await post({ seedTrackIds: [trackId], context: 'for cooking' }),
    );

    expect(stored.snapshot.activity).toBe('');
  });

  it('never hands the call a foreign seed’s lyric notes', async () => {
    const trackId = await seedForeignTrack(await createUser(testDb.db));

    await createdSession(await post({ seedTrackIds: [trackId], context: 'for cooking' }));

    expect(holder.namingCalls).toHaveLength(1);
    expect(JSON.stringify(holder.namingCalls[0])).not.toContain('Mira');
  });

  it('reads a blank context as none', async () => {
    const { trackId } = await seedOwnTrack();
    holder.naming = () => ({ ...COOKING, activity: 'ignored' });

    const stored = await createdSession(await post({ seedTrackIds: [trackId], context: '   ' }));

    expect(stored.user_prompt).toBeNull();
    expect(stored.snapshot.activity).toBe('running');
    expect((holder.namingCalls[0] as NamingInput).context ?? null).toBeNull();
  });

  it('refuses a context over the prompt limit', async () => {
    const { trackId } = await seedOwnTrack();

    const response = await post({
      seedTrackIds: [trackId],
      context: 'x'.repeat(MAX_USER_PROMPT_LENGTH + 1),
    });

    expect(response.status).toBe(400);
    expect(holder.namingCalls).toHaveLength(0);
  });
});

describe.skipIf(skip)(
  'POST /api/sessions/more-like-this — personal ingredients in a context',
  () => {
    it('hands the call the About of each Person the context names, and no one else’s', async () => {
      await seedPeople(holder.viewerUserId!);
      const { trackId } = await seedOwnTrack();

      await createdSession(await post({ seedTrackIds: [trackId], context: 'for Anna’s birthday' }));

      const input = holder.namingCalls[0] as NamingInput;
      expect(input.listener?.people).toEqual([{ name: 'Anna', about: 'bakes sourdough' }]);
      expect(JSON.stringify(input)).not.toContain('plays chess');
    });

    it('hands the call the listener’s profile and own About, as Start Session does', async () => {
      await seedPeople(holder.viewerUserId!);
      const { trackId } = await seedOwnTrack();

      await createdSession(await post({ seedTrackIds: [trackId], context: 'for cooking' }));

      expect((holder.namingCalls[0] as NamingInput).listener).toMatchObject({
        name: 'Test Admin',
        about: 'grew up by the sea',
      });
    });

    it('sends no About for an instrumental seed', async () => {
      await seedPeople(holder.viewerUserId!);
      const { trackId } = await seedOwnTrack({
        ...VOCAL_SEED,
        vocalMode: 'instrumental',
        lyricContext: '',
      });

      await createdSession(await post({ seedTrackIds: [trackId], context: 'for Anna’s birthday' }));

      const sent = JSON.stringify(holder.namingCalls[0]);
      expect(sent).not.toContain('bakes sourdough');
      expect(sent).not.toContain('grew up by the sea');
    });

    it('stores the call’s answer to whether the listener is in the scene', async () => {
      const { trackId } = await seedOwnTrack();
      holder.naming = () => ({ ...COOKING, includesListener: true });

      const stored = await createdSession(
        await post({ seedTrackIds: [trackId], context: 'me cooking with Anna' }),
      );

      expect(stored.includes_listener).toBe(true);
    });

    it('stores the listener as not in the scene when the answer has no flag', async () => {
      const { trackId } = await seedOwnTrack();

      const stored = await createdSession(
        await post({ seedTrackIds: [trackId], context: 'me cooking with Anna' }),
      );

      expect(stored.includes_listener).toBe(false);
    });

    it('gives a foreign seed’s call the Visitor’s People, never the sharer’s', async () => {
      const sharerId = await createUser(testDb.db);
      await seedPeople(sharerId, 'SHARER: ');
      await seedPeople(holder.viewerUserId!);
      const trackId = await seedForeignTrack(sharerId);

      await createdSession(await post({ seedTrackIds: [trackId], context: 'for Anna’s birthday' }));

      const input = holder.namingCalls[0] as NamingInput;
      expect(input.listener?.people).toEqual([{ name: 'Anna', about: 'bakes sourdough' }]);
      const sent = JSON.stringify(input);
      expect(sent).not.toContain('SHARER');
      expect(sent).not.toContain('Mira');
    });
  },
);

describe.skipIf(skip)('POST /api/sessions/more-like-this — a context refused', () => {
  it('refuses a context without a text AI, starting nothing', async () => {
    const { sessionId, trackId } = await seedOwnTrack();
    holder.llmConfigured = false;

    const error = await refusal(await post({ seedTrackIds: [trackId], context: 'for cooking' }));

    expect(error.code).toBe('validation_error');
    await expectNothingStarted(sessionId);
  });

  it.each([
    [
      'fails',
      () => {
        throw new ProviderError('The text AI took too long to respond. Try again.');
      },
    ],
    ['answers no Name', () => ({ ...COOKING, title: '' })],
    ['answers no title pool', () => ({ ...COOKING, trackTitles: [] })],
    ['answers no lyric notes for a vocal seed', () => ({ ...COOKING, lyricContext: '' })],
  ])(
    'answers a retryable error when the naming call %s, starting nothing',
    async (_case, answer) => {
      const { sessionId, trackId } = await seedOwnTrack();
      holder.naming = answer;

      const error = await refusal(await post({ seedTrackIds: [trackId], context: 'for cooking' }));

      expect(error.code).toBe('provider_error');
      expect(error.retryable).toBe(true);
      await expectNothingStarted(sessionId);
    },
  );

  it('refuses a context on a seed whose style cannot be read, starting nothing', async () => {
    const { sessionId, trackId } = await seedOwnTrack({ ...VOCAL_SEED, stylePrompt: '' });

    const error = await refusal(await post({ seedTrackIds: [trackId], context: 'for cooking' }));

    expect(error.code).toBe('validation_error');
    expect(holder.namingCalls).toHaveLength(0);
    await expectNothingStarted(sessionId);
  });

  it('answers the headroom refusal before the naming call', async () => {
    const { trackId } = await seedOwnTrack();
    await updateUsageLimits(testDb.db, {
      dailyGenerationTasks: 2,
      monthlyGenerationTasks: 400,
      minHeadroomTracksToStartSession: 2,
      resetTimezone: 'UTC',
    });
    for (let i = 0; i < 2; i += 1) {
      const generationRequestId = await createGenerationRequest(testDb.db, {
        ownerUserId: holder.viewerUserId!,
      });
      await createProviderJob(testDb.db, { generationRequestId, submitState: 'submitted' });
    }

    const error = await refusal(await post({ seedTrackIds: [trackId], context: 'for cooking' }));

    expect(error.code).toBe('session_headroom_blocked');
    expect(holder.namingCalls).toHaveLength(0);
  });

  it('answers an unreadable seed before the naming call', async () => {
    await seedOwnTrack();

    const error = await refusal(
      await post({
        seedTrackIds: ['00000000-0000-4000-8000-000000000000'],
        context: 'for cooking',
      }),
    );

    expect(error.code).toBe('not_found');
    expect(holder.namingCalls).toHaveLength(0);
  });
});

describe.skipIf(skip)('POST /api/sessions/more-like-this — without a context', () => {
  it('stores the seed’s activity and notes with no prompt history', async () => {
    const { trackId } = await seedOwnTrack();
    holder.naming = () => ({ ...COOKING, lyricContext: 'fresh notes', activity: 'ignored' });

    const stored = await createdSession(await post({ seedTrackIds: [trackId] }));

    expect(stored.user_prompt).toBeNull();
    expect(stored.title).toBe('Kitchen Lights');
    expect(stored.snapshot.activity).toBe('running');
    expect(stored.snapshot.lyricContext).toBe(SEED_NOTES);
    for (const field of MUSIC_FIELDS) expect(stored.snapshot[field]).toEqual(VOCAL_SEED[field]);
  });

  it('reads nobody into the scene', async () => {
    await seedPeople(holder.viewerUserId!);
    const { trackId } = await seedOwnTrack();
    holder.naming = () => ({ ...COOKING, includesListener: true });

    const stored = await createdSession(await post({ seedTrackIds: [trackId] }));

    const sent = JSON.stringify(holder.namingCalls[0]);
    expect(sent).not.toContain('grew up by the sea');
    expect(sent).not.toContain('bakes sourdough');
    expect(stored.includes_listener).toBe(false);
  });

  it('still creates the Session when the best-effort naming call fails', async () => {
    const { trackId } = await seedOwnTrack();
    holder.naming = () => {
      throw new ProviderError('naming failed');
    };

    const stored = await createdSession(await post({ seedTrackIds: [trackId] }));

    expect(stored.title.length).toBeGreaterThan(0);
    expect(stored.title).not.toBe('Night Drive');
    expect(stored.snapshot.lyricContext).toBe(SEED_NOTES);
  });
});

describe.skipIf(skip)('POST /api/sessions/more-like-this — without my profile details', () => {
  it('hands the call no listener and stores the Session as run without the profile', async () => {
    await seedPeople(holder.viewerUserId!);
    const { trackId } = await seedOwnTrack();

    const stored = await createdSession(await post({ seedTrackIds: [trackId], skipProfile: true }));

    expect((holder.namingCalls[0] as NamingInput).listener ?? null).toBeNull();
    expect(stored.skip_profile).toBe(true);
  });

  it('leaves the seed’s lyric notes out of the call and the stored Session', async () => {
    const { trackId } = await seedOwnTrack();
    holder.naming = () => ({ ...COOKING, lyricContext: 'theme: night drive' });

    const stored = await createdSession(await post({ seedTrackIds: [trackId], skipProfile: true }));

    expect((holder.namingCalls[0] as NamingInput).snapshot.lyricContext).toBe('');
    expect(JSON.stringify(stored.snapshot)).not.toContain('Mira');
  });

  it('leaves the lyric notes out of a seed whose style cannot be read', async () => {
    const { trackId } = await seedOwnTrack({ ...VOCAL_SEED, stylePrompt: '' });

    const stored = await createdSession(await post({ seedTrackIds: [trackId], skipProfile: true }));

    expect(stored.snapshot.lyricContext).toBe('');
  });

  it('with a context hands the call only the People it names, never the owner', async () => {
    await seedPeople(holder.viewerUserId!);
    const { trackId } = await seedOwnTrack();

    await createdSession(
      await post({ seedTrackIds: [trackId], context: 'for Anna’s birthday', skipProfile: true }),
    );

    const input = holder.namingCalls[0] as NamingInput;
    expect(input.listener?.people).toEqual([{ name: 'Anna', about: 'bakes sourdough' }]);
    const sent = JSON.stringify(input);
    expect(sent).not.toContain('Test Admin');
    expect(sent).not.toContain('grew up by the sea');
    expect(sent).not.toContain('Mira');
  });

  it('reads the owner’s own name as the owner, not as a Person whose name it contains', async () => {
    await seedPeople(holder.viewerUserId!);
    const owner = await ensureOwnerPerson(testDb.db, holder.viewerUserId!);
    await updatePerson(testDb.db, {
      ownerUserId: holder.viewerUserId!,
      personId: owner.id,
      name: 'Anna Maria',
      about: owner.about,
    });
    const { trackId } = await seedOwnTrack();

    await createdSession(
      await post({ seedTrackIds: [trackId], context: 'for Anna Maria', skipProfile: true }),
    );

    const sent = JSON.stringify(holder.namingCalls[0]);
    expect(sent).not.toContain('bakes sourdough');
    expect(sent).not.toContain('grew up by the sea');
  });

  it('never stores the listener as in the scene, whatever the call answers', async () => {
    const { trackId } = await seedOwnTrack();
    holder.naming = () => ({ ...COOKING, includesListener: true });

    const stored = await createdSession(
      await post({ seedTrackIds: [trackId], context: 'me cooking with Anna', skipProfile: true }),
    );

    expect(stored.includes_listener).toBe(false);
  });

  it('starts without a text AI, keeping the choice on the Session', async () => {
    const { trackId } = await seedOwnTrack();
    holder.llmConfigured = false;

    const stored = await createdSession(await post({ seedTrackIds: [trackId], skipProfile: true }));

    expect(stored.skip_profile).toBe(true);
  });
});

/** Every music field but the sung language, which a language may change. */
const MUSIC_FIELDS_BUT_LANGUAGE = MUSIC_FIELDS.filter((field) => field !== 'language');

describe.skipIf(skip)('POST /api/sessions/more-like-this — a language', () => {
  it('on Auto Detect stores the language the call read in the context', async () => {
    const { trackId } = await seedOwnTrack();
    holder.naming = () => ({ ...COOKING, language: 'German' });

    const stored = await createdSession(
      await post({ seedTrackIds: [trackId], context: 'fürs Kochen' }),
    );

    expect(stored.snapshot.language).toBe('German');
    for (const field of MUSIC_FIELDS_BUT_LANGUAGE) {
      expect(stored.snapshot[field]).toEqual(VOCAL_SEED[field]);
    }
    expect((holder.namingCalls[0] as NamingInput).language ?? null).toBeNull();
  });

  it('keeps the seed’s language when the answer has none', async () => {
    const { trackId } = await seedOwnTrack({ ...VOCAL_SEED, language: 'German' });

    const stored = await createdSession(
      await post({ seedTrackIds: [trackId], context: 'for cooking' }),
    );

    expect(stored.snapshot.language).toBe('German');
  });

  it('lets a picked language win over the context’s', async () => {
    const { trackId } = await seedOwnTrack();
    holder.naming = () => ({ ...COOKING, language: 'English' });

    const stored = await createdSession(
      await post({ seedTrackIds: [trackId], context: 'for cooking', language: 'German' }),
    );

    expect(stored.snapshot.language).toBe('German');
    expect(stored.user_prompt).toBe('for cooking');
    expect((holder.namingCalls[0] as NamingInput).language).toBe('German');
  });

  it('with a pick and no context names the Session and rewrites the seed’s notes in it', async () => {
    const { trackId } = await seedOwnTrack();
    holder.naming = () => ({
      title: 'Viaje Nocturno',
      trackTitles: ['Salida Neón', 'Luces Traseras'],
      lyricContext: 'tema: viaje nocturno; personas: Mira, mi hermana',
      coverConcept: 'A neon highway at night.',
      autoCoverStyle: 'photographic',
      activity: 'ignored',
      includesListener: true,
    });

    const stored = await createdSession(
      await post({ seedTrackIds: [trackId], language: 'Spanish' }),
    );

    const input = holder.namingCalls[0] as NamingInput;
    expect(input.language).toBe('Spanish');
    expect(input.context ?? null).toBeNull();
    expect(input.snapshot.lyricContext).toBe(SEED_NOTES);
    expect(stored.title).toBe('Viaje Nocturno');
    expect(stored.snapshot.trackTitles).toEqual(['Salida Neón', 'Luces Traseras']);
    expect(stored.snapshot.lyricContext).toBe('tema: viaje nocturno; personas: Mira, mi hermana');
    expect(stored.snapshot.language).toBe('Spanish');
    expect(stored.snapshot.activity).toBe('running');
    expect(stored.user_prompt).toBeNull();
    expect(stored.includes_listener).toBe(false);
    for (const field of MUSIC_FIELDS_BUT_LANGUAGE) {
      expect(stored.snapshot[field]).toEqual(VOCAL_SEED[field]);
    }
  });

  it('sets an instrumental seed’s language for its names', async () => {
    const { trackId } = await seedOwnTrack({
      ...VOCAL_SEED,
      vocalMode: 'instrumental',
      language: '',
      lyricContext: '',
    });

    const stored = await createdSession(
      await post({ seedTrackIds: [trackId], language: 'German' }),
    );

    expect(stored.snapshot.language).toBe('German');
    expect(stored.snapshot.lyricContext).toBe('');
  });

  it('sends no language on an empty field and Auto Detect', async () => {
    const { trackId } = await seedOwnTrack();

    const stored = await createdSession(await post({ seedTrackIds: [trackId] }));

    expect((holder.namingCalls[0] as NamingInput).language ?? null).toBeNull();
    expect(stored.snapshot.language).toBe('English');
  });

  it('refuses a language that is not a session language', async () => {
    const { trackId } = await seedOwnTrack();

    const response = await post({ seedTrackIds: [trackId], language: 'Klingon' });

    expect(response.status).toBe(400);
    expect(holder.namingCalls).toHaveLength(0);
  });

  it('refuses a pick without a text AI, starting nothing', async () => {
    const { sessionId, trackId } = await seedOwnTrack();
    holder.llmConfigured = false;

    const error = await refusal(await post({ seedTrackIds: [trackId], language: 'Spanish' }));

    expect(error.code).toBe('validation_error');
    await expectNothingStarted(sessionId);
  });

  it('refuses a pick on a seed whose style cannot be read, starting nothing', async () => {
    const { sessionId, trackId } = await seedOwnTrack({ ...VOCAL_SEED, stylePrompt: '' });

    const error = await refusal(await post({ seedTrackIds: [trackId], language: 'Spanish' }));

    expect(error.code).toBe('validation_error');
    expect(holder.namingCalls).toHaveLength(0);
    await expectNothingStarted(sessionId);
  });

  it.each([
    [
      'fails',
      () => {
        throw new ProviderError('The text AI took too long to respond. Try again.');
      },
    ],
    ['answers no Name', () => ({ ...COOKING, title: '' })],
    ['answers no rewritten lyric notes for a vocal seed', () => ({ ...COOKING, lyricContext: '' })],
  ])(
    'answers a retryable error when a pick’s naming call %s, starting nothing',
    async (_case, answer) => {
      const { sessionId, trackId } = await seedOwnTrack();
      holder.naming = answer;

      const error = await refusal(await post({ seedTrackIds: [trackId], language: 'Spanish' }));

      expect(error.code).toBe('provider_error');
      expect(error.retryable).toBe(true);
      await expectNothingStarted(sessionId);
    },
  );
});

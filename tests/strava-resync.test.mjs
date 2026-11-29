import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { beforeEach, mock, test } from 'node:test';

const require = createRequire(import.meta.url);

const DAY = 24 * 60 * 60;
const freshConnection = { user_id: 'db-user', access_token: 'old-token', refresh_token: 'r' };

const auth = mock.fn();
const getUserByEmail = mock.fn();
const getConnection = mock.fn();
const isTokenExpired = mock.fn();
const refreshToken = mock.fn();
const saveActivity = mock.fn();

mock.module(require.resolve('../auth.ts'), {
  namedExports: { auth },
});
mock.module(require.resolve('../lib/db/models/user.ts'), {
  namedExports: { getUserByEmail },
});
mock.module(require.resolve('../lib/db/models/strava.ts'), {
  namedExports: {
    getRunningActivitiesCursor: async () => { throw new Error('Unexpected call'); },
    getStravaConnectionFresh: getConnection,
    isTokenExpired,
    refreshStravaToken: refreshToken,
    saveRunningActivity: saveActivity,
  },
});

const { resyncStravaActivities } = require('../app/actions/strava.ts');

const now = () => Math.floor(Date.now() / 1000);

beforeEach((t) => {
  for (const fn of [auth, getUserByEmail, getConnection, isTokenExpired, refreshToken, saveActivity]) {
    fn.mock.resetCalls();
  }
  auth.mock.mockImplementation(async () => ({ user: { id: 'jwt-sub', email: 'a@example.com' } }));
  getUserByEmail.mock.mockImplementation(async () => ({ id: 'db-user' }));
  getConnection.mock.mockImplementation(async () => freshConnection);
  isTokenExpired.mock.mockImplementation(() => false);
  refreshToken.mock.mockImplementation(async (c) => ({ ...c, access_token: 'new-token' }));
  saveActivity.mock.mockImplementation(async () => ({}));
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Unexpected network request');
  });
});

test('unauthenticated returns Unauthorized without touching Strava', async () => {
  auth.mock.mockImplementation(async () => null);

  const res = await resyncStravaActivities(now() - DAY, now());

  assert.deepEqual(res, { ok: false, error: 'Unauthorized' });
  assert.equal(getConnection.mock.callCount(), 0);
});

for (const [label, after, before] of [
  ['non-integer after', 1.5, 100],
  ['NaN before', 0, Number.NaN],
  ['string input', '0', '100'],
]) {
  test(`rejects ${label}`, async () => {
    const res = await resyncStravaActivities(after, before);
    assert.deepEqual(res, { ok: false, error: 'Invalid date range' });
    assert.equal(getConnection.mock.callCount(), 0);
  });
}

test('rejects after >= before', async () => {
  const t0 = now() - 10 * DAY;
  const res = await resyncStravaActivities(t0, t0);
  assert.deepEqual(res, { ok: false, error: 'Start date must be before end date' });
  assert.equal(getConnection.mock.callCount(), 0);
});

test('rejects a range that starts in the future', async () => {
  const res = await resyncStravaActivities(now() + DAY, now() + 2 * DAY);
  assert.deepEqual(res, { ok: false, error: 'Start date must be before end date' });
});

test('rejects a range longer than 366 days', async () => {
  const end = now() - DAY;
  const res = await resyncStravaActivities(end - 367 * DAY, end);
  assert.deepEqual(res, { ok: false, error: 'Date range cannot exceed 1 year' });
  assert.equal(getConnection.mock.callCount(), 0);
});

test('accepts exactly 366 days', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json([]));
  const end = now() - DAY;
  const res = await resyncStravaActivities(end - 366 * DAY, end);
  assert.deepEqual(res, { ok: true, synced: 0 });
});

test('returns error when Strava is not connected', async () => {
  getConnection.mock.mockImplementation(async () => null);
  const res = await resyncStravaActivities(now() - DAY, now());
  assert.deepEqual(res, { ok: false, error: 'Strava not connected' });
});

test('uses DB user id resolved by email, not the JWT sub', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json([{ id: 1, type: 'Run' }]));

  await resyncStravaActivities(now() - DAY, now());

  assert.deepEqual(getConnection.mock.calls[0].arguments, ['db-user']);
  assert.equal(saveActivity.mock.calls[0].arguments[0], 'db-user');
});

test('saves running activities and reports count', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json([
    { id: 1, type: 'Run' },
    { id: 2, type: 'Ride' },
    { id: 3, type: 'TrailRun' },
  ]));
  const after = now() - 7 * DAY;
  const before = now() - DAY;

  const res = await resyncStravaActivities(after, before);

  assert.deepEqual(res, { ok: true, synced: 2 });
  assert.deepEqual(saveActivity.mock.calls.map((c) => c.arguments[1].id), [1, 3]);
  const url = new URL(String(fetchMock.mock.calls[0].arguments[0]));
  assert.equal(url.searchParams.get('after'), String(after));
  assert.equal(url.searchParams.get('before'), String(before));
  assert.equal(fetchMock.mock.calls[0].arguments[1].headers.Authorization, 'Bearer old-token');
  assert.equal(refreshToken.mock.callCount(), 0);
});

test('clamps a future end date to now', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json([]));
  const start = now();

  await resyncStravaActivities(start - DAY, start + 30 * DAY);

  const before = Number(new URL(String(fetchMock.mock.calls[0].arguments[0])).searchParams.get('before'));
  assert.ok(before >= start && before <= now(), `before=${before} should be ~now`);
});

test('refreshes an expired token before calling Strava', async (t) => {
  isTokenExpired.mock.mockImplementation(() => true);
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json([]));

  const res = await resyncStravaActivities(now() - DAY, now());

  assert.equal(res.ok, true);
  assert.equal(refreshToken.mock.callCount(), 1);
  assert.equal(fetchMock.mock.calls[0].arguments[1].headers.Authorization, 'Bearer new-token');
});

test('token refresh failure returns generic error', async () => {
  isTokenExpired.mock.mockImplementation(() => true);
  refreshToken.mock.mockImplementation(async () => { throw new Error('refresh failed'); });

  const res = await resyncStravaActivities(now() - DAY, now());

  assert.deepEqual(res, { ok: false, error: 'Failed to sync activities from Strava' });
});

test('Strava 429 returns rate-limit message', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 429 }));

  const res = await resyncStravaActivities(now() - DAY, now());

  assert.deepEqual(res, { ok: false, error: 'Strava rate limit reached, please try again in 15 minutes' });
  assert.equal(saveActivity.mock.callCount(), 0);
});

test('Strava 500 returns generic error without saving', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 500 }));

  const res = await resyncStravaActivities(now() - DAY, now());

  assert.deepEqual(res, { ok: false, error: 'Failed to sync activities from Strava' });
  assert.equal(saveActivity.mock.callCount(), 0);
});

test('database failure returns generic error', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json([{ id: 1, type: 'Run' }]));
  saveActivity.mock.mockImplementation(async () => { throw new Error('db down'); });

  const res = await resyncStravaActivities(now() - DAY, now());

  assert.deepEqual(res, { ok: false, error: 'Failed to sync activities from Strava' });
});

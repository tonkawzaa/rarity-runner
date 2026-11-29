import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { beforeEach, mock, test } from 'node:test';

const require = createRequire(import.meta.url);
process.env.NEXTAUTH_URL = 'http://localhost:3000';

const user = { id: 'db-user', email: 'a@example.com' };
const getUserById = mock.fn();
const getUserByEmail = mock.fn();
const upsertConnection = mock.fn();
const saveActivity = mock.fn();

mock.module(require.resolve('../lib/db/models/user.ts'), {
  namedExports: { getUserById, getUserByEmail },
});
mock.module(require.resolve('../lib/db/models/strava.ts'), {
  namedExports: {
    upsertStravaConnection: upsertConnection,
    saveRunningActivity: saveActivity,
  },
});

const { NextRequest } = require('next/server');
const { GET } = require('../app/api/strava/callback/route.ts');

function callbackRequest() {
  return new NextRequest('http://localhost:3000/api/strava/callback?code=abc&state=db-user:a@example.com');
}

function page(count, startId, type = 'Run') {
  return Array.from({ length: count }, (_, i) => ({ id: startId + i, type }));
}

const tokenResponse = () => Response.json({
  access_token: 'tok',
  refresh_token: 'ref',
  expires_at: 2_000_000_000,
  athlete: { id: 456 },
});

/** Mock fetch: token exchange + paged activities. `pageFor(n)` returns a Response for page n. */
function mockStrava(t, pageFor) {
  return t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(String(input));
    if (url.pathname === '/oauth/token') return tokenResponse();
    if (url.pathname === '/api/v3/athlete/activities') {
      return pageFor(Number(url.searchParams.get('page')), url);
    }
    throw new Error(`Unexpected request ${url}`);
  });
}

function activityCalls(fetchMock) {
  return fetchMock.mock.calls
    .map((c) => new URL(String(c.arguments[0])))
    .filter((u) => u.pathname === '/api/v3/athlete/activities');
}

beforeEach((t) => {
  for (const fn of [getUserById, getUserByEmail, upsertConnection, saveActivity]) fn.mock.resetCalls();
  getUserById.mock.mockImplementation(async () => user);
  getUserByEmail.mock.mockImplementation(async () => user);
  upsertConnection.mock.mockImplementation(async () => ({}));
  saveActivity.mock.mockImplementation(async () => ({}));
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
});

test('backfill follows every page and saves all runs', async (t) => {
  const pages = [page(200, 0), page(200, 200, 'Ride'), page(50, 400)];
  const fetchMock = mockStrava(t, (n) => Response.json(pages[n - 1]));

  const res = await GET(callbackRequest());

  assert.equal(res.status, 307);
  assert.equal(res.headers.get('location'), 'http://localhost:3000/dashboard?strava_connected=true');

  const calls = activityCalls(fetchMock);
  assert.deepEqual(calls.map((u) => u.searchParams.get('page')), ['1', '2', '3']);
  assert.equal(calls[0].searchParams.get('after'), '0');
  assert.equal(saveActivity.mock.callCount(), 250);
  assert.ok(saveActivity.mock.calls.every((c) => c.arguments[0] === 'db-user'));
});

test('backfill fetches more than the old 200-activity limit', async (t) => {
  const pages = [page(200, 0), page(1, 200)];
  mockStrava(t, (n) => Response.json(pages[n - 1]));

  await GET(callbackRequest());

  assert.equal(saveActivity.mock.callCount(), 201);
});

test('backfill stops at 50 pages', async (t) => {
  const fetchMock = mockStrava(t, () => Response.json(page(200, 0, 'Ride')));

  await GET(callbackRequest());

  assert.equal(activityCalls(fetchMock).length, 50);
});

test('Strava error during backfill still completes the connection', async (t) => {
  mockStrava(t, (n) => (n === 1 ? Response.json(page(200, 0)) : new Response('', { status: 429 })));

  const res = await GET(callbackRequest());

  assert.equal(upsertConnection.mock.callCount(), 1);
  assert.equal(res.headers.get('location'), 'http://localhost:3000/dashboard?strava_connected=true');
  assert.equal(saveActivity.mock.callCount(), 0);
});

test('token exchange failure redirects with connection_failed', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 400 }));

  const res = await GET(callbackRequest());

  assert.equal(res.headers.get('location'), 'http://localhost:3000/dashboard?strava_error=connection_failed');
  assert.equal(upsertConnection.mock.callCount(), 0);
});

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { beforeEach, mock, test } from 'node:test';

const require = createRequire(import.meta.url);
const connection = { user_id: 'test-user', access_token: 'test-token' };
const activity = { id: 123, type: 'Run', name: 'Test run' };
const getConnection = mock.fn();
const saveActivity = mock.fn();

mock.module(require.resolve('../lib/db/models/strava.ts'), {
  namedExports: {
    getStravaConnectionByStravaUserId: getConnection,
    saveRunningActivity: saveActivity,
    isTokenExpired: () => false,
    refreshStravaToken: async () => { throw new Error('Unexpected token refresh'); },
    deleteRunningActivity: async () => { throw new Error('Unexpected deletion'); },
  },
});

const { POST } = require('../app/api/strava/webhook/route.ts');

function request(aspect = 'create', objectType = 'activity') {
  return new Request('http://localhost/api/strava/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      object_type: objectType,
      aspect_type: aspect,
      object_id: activity.id,
      owner_id: 456,
    }),
  });
}

beforeEach((t) => {
  getConnection.mock.resetCalls();
  getConnection.mock.mockImplementation(async () => connection);
  saveActivity.mock.resetCalls();
  saveActivity.mock.mockImplementation(async () => activity);
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Unexpected network request');
  });
});

for (const aspect of ['create', 'update']) {
  for (const status of [401, 404, 429, 500]) {
    test(`${aspect}: Strava HTTP ${status} returns 500 without saving`, async (t) => {
      t.mock.method(globalThis, 'fetch', async () => new Response('', { status }));

      const response = await POST(request(aspect));

      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { error: 'Internal server error' });
      assert.equal(saveActivity.mock.callCount(), 0);
    });
  }
}

test('network failure returns 500 without saving', async () => {
  const response = await POST(request());
  assert.equal(response.status, 500);
  assert.equal(saveActivity.mock.callCount(), 0);
});

test('invalid JSON returns 500 without saving', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('invalid json'));
  const response = await POST(request());
  assert.equal(response.status, 500);
  assert.equal(saveActivity.mock.callCount(), 0);
});

test('null activity returns 500 without saving', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(null));
  const response = await POST(request());
  assert.equal(response.status, 500);
  assert.equal(saveActivity.mock.callCount(), 0);
});

for (const type of ['Run', 'TrailRun', 'VirtualRun', 'Walk', 'Hike']) {
  test(`${type} is saved before returning 200`, async (t) => {
    const run = { ...activity, type };
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json(run));
    const response = await POST(request());

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { message: 'Event processed successfully' });
    assert.equal(saveActivity.mock.callCount(), 1);
    assert.deepEqual(saveActivity.mock.calls[0].arguments, [connection.user_id, run]);
    assert.equal(fetchMock.mock.calls[0].arguments[0], 'https://www.strava.com/api/v3/activities/123');
    assert.equal(fetchMock.mock.calls[0].arguments[1].headers.Authorization, 'Bearer test-token');
  });
}

test('database failure returns 500', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(activity));
  saveActivity.mock.mockImplementation(async () => { throw new Error('Database unavailable'); });
  const response = await POST(request());
  assert.equal(response.status, 500);
  assert.equal(saveActivity.mock.callCount(), 1);
});

test('missing connection is acknowledged without fetching or saving', async () => {
  getConnection.mock.mockImplementation(async () => null);
  const response = await POST(request());
  assert.equal(response.status, 200);
  assert.equal(globalThis.fetch.mock.callCount(), 0);
  assert.equal(saveActivity.mock.callCount(), 0);
});

for (const type of ['Ride', 'Swim', 'EBikeRide']) {
  test(`unsupported ${type} activity is acknowledged without saving`, async (t) => {
    t.mock.method(globalThis, 'fetch', async () => Response.json({ ...activity, type }));
    const response = await POST(request());
    assert.equal(response.status, 200);
    assert.equal(saveActivity.mock.callCount(), 0);
  });
}

test('non-activity event is acknowledged without fetching or saving', async () => {
  const response = await POST(request('update', 'athlete'));
  assert.equal(response.status, 200);
  assert.equal(getConnection.mock.callCount(), 0);
  assert.equal(globalThis.fetch.mock.callCount(), 0);
  assert.equal(saveActivity.mock.callCount(), 0);
});

test('redelivery succeeds after a temporary API failure', async (t) => {
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    attempts += 1;
    return attempts === 1 ? new Response('', { status: 500 }) : Response.json(activity);
  });

  assert.equal((await POST(request())).status, 500);
  assert.equal(saveActivity.mock.callCount(), 0);
  assert.equal((await POST(request())).status, 200);
  assert.equal(saveActivity.mock.callCount(), 1);
});

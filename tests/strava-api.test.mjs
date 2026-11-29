import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { fetchActivitiesInRange, StravaApiError, RUNNING_TYPES } = require('../lib/strava/api.ts');

function page(count, startId, type = 'Run') {
  return Array.from({ length: count }, (_, i) => ({ id: startId + i, type }));
}

function urlOf(call) {
  return new URL(String(call.arguments[0]));
}

test('sends after/before/per_page/page params and bearer token', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json([]));

  await fetchActivitiesInRange('tok', 1000, 2000);

  assert.equal(fetchMock.mock.callCount(), 1);
  const url = urlOf(fetchMock.mock.calls[0]);
  assert.equal(url.origin + url.pathname, 'https://www.strava.com/api/v3/athlete/activities');
  assert.equal(url.searchParams.get('after'), '1000');
  assert.equal(url.searchParams.get('before'), '2000');
  assert.equal(url.searchParams.get('per_page'), '200');
  assert.equal(url.searchParams.get('page'), '1');
  assert.equal(fetchMock.mock.calls[0].arguments[1].headers.Authorization, 'Bearer tok');
});

test('follows pagination until a short page', async (t) => {
  const pages = [page(200, 0), page(200, 200), page(5, 400)];
  const fetchMock = t.mock.method(globalThis, 'fetch', async (input) => {
    const n = Number(new URL(String(input)).searchParams.get('page'));
    return Response.json(pages[n - 1]);
  });

  const runs = await fetchActivitiesInRange('tok', 0, 1);

  assert.equal(fetchMock.mock.callCount(), 3);
  assert.deepEqual(fetchMock.mock.calls.map((c) => urlOf(c).searchParams.get('page')), ['1', '2', '3']);
  assert.equal(runs.length, 405);
});

test('stops at maxPages even if pages stay full', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json(page(200, 0)));

  const runs = await fetchActivitiesInRange('tok', 0, 1, 3);

  assert.equal(fetchMock.mock.callCount(), 3);
  assert.equal(runs.length, 600);
});

test('keeps Run, TrailRun, VirtualRun, Walk and Hike only', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json([
    { id: 1, type: 'Run' },
    { id: 2, type: 'Ride' },
    { id: 3, type: 'TrailRun' },
    { id: 4, type: 'Swim' },
    { id: 5, type: 'VirtualRun' },
    { id: 6, type: 'Walk' },
    { id: 7, type: 'Hike' },
    { id: 8, type: 'EBikeRide' },
  ]));

  const runs = await fetchActivitiesInRange('tok', 0, 1);

  assert.deepEqual(runs.map((r) => r.id), [1, 3, 5, 6, 7]);
});

test('RUNNING_TYPES includes walking types', () => {
  for (const type of ['Run', 'TrailRun', 'VirtualRun', 'Walk', 'Hike']) {
    assert.ok(RUNNING_TYPES.has(type), `${type} should be supported`);
  }
  assert.equal(RUNNING_TYPES.has('Ride'), false);
});

test('non-running activities still count toward a full page', async (t) => {
  const pages = [page(200, 0, 'Ride'), page(1, 200, 'Run')];
  const fetchMock = t.mock.method(globalThis, 'fetch', async (input) => {
    const n = Number(new URL(String(input)).searchParams.get('page'));
    return Response.json(pages[n - 1]);
  });

  const runs = await fetchActivitiesInRange('tok', 0, 1);

  assert.equal(fetchMock.mock.callCount(), 2);
  assert.deepEqual(runs.map((r) => r.id), [200]);
});

for (const status of [401, 429, 500]) {
  test(`HTTP ${status} throws StravaApiError with status`, async (t) => {
    t.mock.method(globalThis, 'fetch', async () => new Response('', { status }));

    await assert.rejects(fetchActivitiesInRange('tok', 0, 1), (err) => {
      assert.ok(err instanceof StravaApiError);
      assert.equal(err.status, status);
      return true;
    });
  });
}

test('error on a later page discards partial results', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input) => {
    const n = Number(new URL(String(input)).searchParams.get('page'));
    return n === 1 ? Response.json(page(200, 0)) : new Response('', { status: 500 });
  });

  await assert.rejects(fetchActivitiesInRange('tok', 0, 1), StravaApiError);
});

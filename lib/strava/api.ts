/**
 * Strava API helpers shared by OAuth callback and manual resync.
 */

export const RUNNING_TYPES = new Set(['Run', 'TrailRun', 'VirtualRun', 'Walk', 'Hike']);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type StravaActivity = Record<string, any>;

const PER_PAGE = 200;

export class StravaApiError extends Error {
  constructor(public status: number) {
    super(`Strava API request failed with status ${status}`);
    this.name = 'StravaApiError';
  }
}

/**
 * Fetch the athlete's running activities between `after` and `before` (epoch seconds),
 * following pagination until a short page or `maxPages` is reached.
 */
export async function fetchActivitiesInRange(
  accessToken: string,
  after: number,
  before: number,
  maxPages = 10
): Promise<StravaActivity[]> {
  const runs: StravaActivity[] = [];

  for (let page = 1; page <= maxPages; page++) {
    const url = new URL('https://www.strava.com/api/v3/athlete/activities');
    url.searchParams.set('after', String(after));
    url.searchParams.set('before', String(before));
    url.searchParams.set('per_page', String(PER_PAGE));
    url.searchParams.set('page', String(page));

    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
    });

    if (!response.ok) {
      throw new StravaApiError(response.status);
    }

    const activities: StravaActivity[] = await response.json();
    runs.push(...activities.filter((a) => RUNNING_TYPES.has(a.type)));

    if (activities.length < PER_PAGE) break;
  }

  return runs;
}

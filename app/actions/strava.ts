"use server"

import { auth } from "@/auth"
import {
  getRunningActivitiesCursor,
  getStravaConnectionFresh,
  isTokenExpired,
  refreshStravaToken,
  saveRunningActivity,
} from "@/lib/db/models/strava"
import { getUserByEmail } from "@/lib/db/models/user"
import { fetchActivitiesInRange, StravaApiError } from "@/lib/strava/api"

async function resolveDbUserId(): Promise<string | null> {
  const session = await auth()
  if (!session?.user) return null

  let userId = session.user.id ?? null;
  if (session.user.email) {
    const dbUser = await getUserByEmail(session.user.email);
    if (dbUser) userId = dbUser.id;
  }
  return userId;
}

export async function fetchRecentActivities(cursor: string | null, limit: number = 5) {
  const userId = await resolveDbUserId()
  if (!userId) throw new Error("Unauthorized")

  return await getRunningActivitiesCursor(userId, cursor ?? undefined, limit);
}

export type ResyncResult =
  | { ok: true; synced: number }
  | { ok: false; error: string }

const MAX_RANGE_SECONDS = 366 * 24 * 60 * 60;

/**
 * Re-fetch running activities from Strava within [after, before) (epoch seconds)
 * and upsert them, filling in any activities missing from the DB.
 */
export async function resyncStravaActivities(after: number, before: number): Promise<ResyncResult> {
  const userId = await resolveDbUserId()
  if (!userId) return { ok: false, error: "Unauthorized" }

  if (!Number.isInteger(after) || !Number.isInteger(before)) {
    return { ok: false, error: "Invalid date range" }
  }
  const now = Math.floor(Date.now() / 1000);
  const end = Math.min(before, now);
  if (after >= end) {
    return { ok: false, error: "Start date must be before end date" }
  }
  if (end - after > MAX_RANGE_SECONDS) {
    return { ok: false, error: "Date range cannot exceed 1 year" }
  }

  try {
    let connection = await getStravaConnectionFresh(userId);
    if (!connection) return { ok: false, error: "Strava not connected" }

    if (isTokenExpired(connection)) {
      connection = await refreshStravaToken(connection);
    }

    const runs = await fetchActivitiesInRange(connection.access_token, after, end);
    await Promise.all(runs.map((activity) => saveRunningActivity(userId, activity)));

    return { ok: true, synced: runs.length }
  } catch (error) {
    console.error("Strava resync failed:", error);
    if (error instanceof StravaApiError && error.status === 429) {
      return { ok: false, error: "Strava rate limit reached, please try again in 15 minutes" }
    }
    return { ok: false, error: "Failed to sync activities from Strava" }
  }
}

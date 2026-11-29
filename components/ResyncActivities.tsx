"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { resyncStravaActivities, type ResyncResult } from "@/app/actions/strava"

// YYYY-MM-DD in the user's local timezone
function toDateInputValue(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  const d = String(date.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

// Local midnight of a YYYY-MM-DD string, as epoch seconds
function localMidnightEpoch(value: string, addDays = 0): number {
  const [y, m, d] = value.split("-").map(Number)
  return Math.floor(new Date(y, m - 1, d + addDays).getTime() / 1000)
}

export function ResyncActivities() {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [today] = useState(() => toDateInputValue(new Date()))
  const [from, setFrom] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() - 7)
    return toDateInputValue(d)
  })
  const [to, setTo] = useState(today)
  const [result, setResult] = useState<ResyncResult | null>(null)

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setResult(null)

    if (!from || !to) {
      setResult({ ok: false, error: "Please select both dates" })
      return
    }
    if (from > to) {
      setResult({ ok: false, error: "Start date must be before end date" })
      return
    }

    const after = localMidnightEpoch(from)
    const before = localMidnightEpoch(to, 1) // include the whole "to" day

    startTransition(async () => {
      const res = await resyncStravaActivities(after, before)
      setResult(res)
      if (res.ok) router.refresh()
    })
  }

  const inputClass =
    "px-3 py-2 rounded-xl text-sm bg-white/50 dark:bg-white/10 border border-foreground/10 text-foreground focus:outline-none focus:ring-2 focus:ring-orange-500/50"

  return (
    <form onSubmit={handleSubmit} className="mt-6 pt-6 border-t border-foreground/10">
      <p className="text-sm font-semibold text-foreground mb-1">Missing activities?</p>
      <p className="text-xs text-foreground/60 mb-3">
        Pick a date range to re-sync your runs from Strava.
      </p>
      <div className="flex flex-col sm:flex-row sm:items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-foreground/60">
          From
          <input
            type="date"
            value={from}
            max={to || today}
            onChange={(e) => setFrom(e.target.value)}
            className={inputClass}
            required
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-foreground/60">
          To
          <input
            type="date"
            value={to}
            min={from}
            max={today}
            onChange={(e) => setTo(e.target.value)}
            className={inputClass}
            required
          />
        </label>
        <button
          type="submit"
          disabled={isPending}
          className="px-6 py-2 rounded-xl text-sm font-semibold bg-gradient-to-r from-orange-500 to-red-500 text-white hover:shadow-lg hover:shadow-orange-500/50 transition-all duration-200 disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {isPending ? "Syncing..." : "Sync missing activities"}
        </button>
      </div>
      {result && (
        <p
          role="status"
          className={`mt-3 text-sm ${result.ok ? "text-green-600" : "text-red-600"}`}
        >
          {result.ok
            ? `Synced ${result.synced} run${result.synced === 1 ? "" : "s"}`
            : result.error}
        </p>
      )}
    </form>
  )
}

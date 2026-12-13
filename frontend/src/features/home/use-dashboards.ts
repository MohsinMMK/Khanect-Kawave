import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { ApiRequestError } from "@/lib/http"

import {
  dashboardKeys,
  fetchSavedDashboards,
  saveDashboards,
  type SavedDashboards,
} from "./dashboard-api"
import {
  defaultDashboards,
  readDashboards,
  visibleDashboard,
  type Dashboard,
  type DashboardCardKind,
} from "./dashboard-layout"

/*
 * The person's dashboards (docs/workspaces.md "Dashboard"). They are kept
 * with the person's saved views (register `kawave.dashboards.v1`, one view
 * of layout `dashboard` per tab). Before anything is saved the person sees
 * the shop's shared dashboards, else the standard four. A change shows at
 * once and is saved a moment later; a save that is refused or cannot reach
 * the shop is kept in memory for this person and shop until the page is
 * reloaded, so the page always works, and is tried again with the next
 * change. A save over a newer copy (another device) takes that copy's
 * version and saves this one over it: the dashboards are the person's own.
 */

const SAVE_DELAY_MS = 600

type Kept = { dashboards: Dashboard[]; version: number | null }

/** Dashboards changed on this page that the shop has not taken yet. */
const kept = new Map<string, Kept>()

export type SaveState = "saved" | "saving" | "unsaved"

export function resetDashboardsForTests() {
  kept.clear()
}

export function useDashboards(
  scope: string,
  allowed: (kind: DashboardCardKind) => boolean
) {
  const client = useQueryClient()
  const saved = useQuery({
    queryKey: dashboardKeys.saved,
    queryFn: fetchSavedDashboards,
    // The page holds its own copy once changed; reading again must not undo it.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: 1,
  })
  const [local, setLocal] = useState<Kept | null>(() => kept.get(scope) ?? null)
  const [saveState, setSaveState] = useState<SaveState>(() =>
    kept.has(scope) ? "unsaved" : "saved"
  )
  const version = useRef<number | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef<Dashboard[] | null>(null)

  useEffect(() => {
    if (saved.data && version.current === null && !local)
      version.current = saved.data.personal?.version ?? null
  }, [saved.data, local])

  const stored = useMemo(
    () =>
      local?.dashboards ??
      readDashboards(saved.data?.personal?.views) ??
      readDashboards(saved.data?.shared?.views) ??
      defaultDashboards(),
    [local, saved.data]
  )
  const dashboards = useMemo(
    () => stored.map((dashboard) => visibleDashboard(dashboard, allowed)),
    [stored, allowed]
  )

  const send = useCallback(
    async (next: Dashboard[], keepalive = false) => {
      setSaveState("saving")
      const attempt = () => saveDashboards(next, version.current, { keepalive })
      try {
        let answer
        try {
          answer = await attempt()
        } catch (error) {
          // Changed on another device: take its version, keep this copy.
          if (!(error instanceof ApiRequestError) || error.status !== 409)
            throw error
          const latest = await fetchSavedDashboards()
          version.current = latest.personal?.version ?? null
          answer = await attempt()
        }
        version.current = answer.version
        kept.delete(scope)
        // Coming back to the page shows what was saved, not the first read.
        client.setQueryData<SavedDashboards>(dashboardKeys.saved, (old) => ({
          personal: { views: next, version: answer.version },
          shared: old?.shared ?? null,
        }))
        if (pending.current === null) setSaveState("saved")
      } catch {
        kept.set(scope, { dashboards: next, version: version.current })
        setSaveState("unsaved")
      }
    },
    [scope, client]
  )

  const flush = useCallback(
    (keepalive = false) => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = null
      const next = pending.current
      pending.current = null
      if (next) void send(next, keepalive)
    },
    [send]
  )

  // Leaving the page sends what is waiting at once.
  useEffect(() => () => flush(true), [flush])

  const localRef = useRef(local)
  useEffect(() => {
    localRef.current = local
  }, [local])

  // Until the person's saved dashboards have been read, the standard set on
  // screen is only a stand-in: saving a change to it would replace what they
  // saved (a 409 takes the newer version and saves over it). So nothing can
  // change while loading or after a failed load.
  const readable = local !== null || saved.data !== undefined

  const update = useCallback(
    (change: (current: Dashboard[]) => Dashboard[]) => {
      if (!readable) return
      // The stored dashboards, not the permission-filtered ones, so cards
      // this person may not see are kept rather than dropped on save.
      const base = localRef.current?.dashboards ?? stored
      const next = change(base)
      if (next === base) return
      const entry = { dashboards: next, version: version.current }
      localRef.current = entry
      kept.set(scope, entry)
      setLocal(entry)
      pending.current = next
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => flush(), SAVE_DELAY_MS)
    },
    [readable, stored, scope, flush]
  )

  return {
    dashboards,
    loading: saved.isPending && !local,
    loadFailed: saved.isError && !local,
    readOnly: !readable,
    saveState,
    update,
  }
}

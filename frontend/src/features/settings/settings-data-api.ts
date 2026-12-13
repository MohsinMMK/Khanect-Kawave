import { restoreParty } from "@/lib/api"
import type { StepUpBody } from "@/lib/google-sign-in"
import { apiRequest } from "@/lib/http"

/*
 * Server calls for the Settings pages added on 12 Dec 2026 (job
 * permissions, notifications, activity log, trash, import history, custom
 * field usage). The routes are the BE-B contract in docs/api.md; until a
 * shop's server offers one it answers 404 and the page says "not available
 * yet" (`SettingsDataGate`).
 */

/** Query keys of these pages' reads. */
export const SETTINGS_DATA_KEYS = {
  jobPermissions: ["settings-data", "job-permissions"] as const,
  notifications: ["settings-data", "notification-preferences"] as const,
  activity: (query: ActivityLogQuery) =>
    ["settings-data", "activity-log", query] as const,
  trash: ["settings-data", "trash"] as const,
  importHistory: ["settings-data", "import-history"] as const,
  propertyUsage: ["settings-data", "custom-property-usage"] as const,
  optionUsage: (propertyId: string) =>
    ["settings-data", "option-usage", propertyId] as const,
}

// ── Job permissions (Roles & permissions) ─────────────────────────────────

export type JobPermissionJob = {
  job: string
  label: string
  base_role: string
  member_count: number
  /** A job the shop added itself. */
  custom: boolean
}

export type JobPermissions = {
  jobs: JobPermissionJob[]
  capabilities: string[]
  /** What each job may do; a missing capability reads as not allowed. */
  grants: Record<string, Record<string, boolean>>
  version: number
}

export function fetchJobPermissions() {
  return apiRequest<JobPermissions>("GET", "/api/business/job-permissions")
}

export function saveJobPermissions(
  body: {
    grants: Record<string, Record<string, boolean>>
    expected_version: number
  } & StepUpBody
) {
  return apiRequest<JobPermissions>("PUT", "/api/business/job-permissions", {
    body,
  })
}

export function resetJobPermissions(
  body: { expected_version: number } & StepUpBody
) {
  return apiRequest<JobPermissions>(
    "POST",
    "/api/business/job-permissions/reset",
    { body }
  )
}

// ── Notifications ─────────────────────────────────────────────────────────

export const NOTIFICATION_EVENTS = [
  "online_order",
  "quote_decided",
  "invoice_overdue",
  "item_low",
  "purchase_received",
  "new_device_sign_in",
] as const

export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number]

export const NOTIFICATION_CHANNELS = ["in_app", "email"] as const

export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number]

/**
 * A channel's preset, named as the server names it (`none` shows as Off);
 * `custom` follows the per-event grid.
 */
export type NotificationPreset = "everything" | "focused" | "none" | "custom"

export type NotificationPreferences = {
  events: Record<NotificationEvent, Record<NotificationChannel, boolean>>
  preset_in_app: NotificationPreset
  preset_email: NotificationPreset
  daily_summary: { enabled: boolean; time: string }
  quiet_hours: { enabled: boolean; from: string; to: string }
  version: number
}

export function fetchNotificationPreferences() {
  return apiRequest<NotificationPreferences>(
    "GET",
    "/api/notification-preferences"
  )
}

export function saveNotificationPreferences(
  body: Omit<NotificationPreferences, "version"> & {
    expected_version: number
  }
) {
  return apiRequest<NotificationPreferences>(
    "PUT",
    "/api/notification-preferences",
    { body }
  )
}

// ── Activity log ──────────────────────────────────────────────────────────

export const ACTIVITY_CATEGORIES = [
  "sales",
  "money",
  "stock",
  "team",
  "settings",
] as const

export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number]

export type ActivityEvent = {
  id: string
  at: string
  actor_name: string | null
  category: ActivityCategory
  action: string
  summary: string
  entity_kind: string | null
  entity_id: string | null
}

export type ActivityLogPage = {
  events: ActivityEvent[]
  day_counts: { date: string; count: number }[]
  people: { id: string; name: string }[]
  next_cursor: string | null
}

export type ActivityLogQuery = {
  category?: ActivityCategory
  person?: string
  q?: string
  from?: string
  to?: string
  cursor?: string
}

export function activityLogPath(query: ActivityLogQuery) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value) params.set(key, value)
  }
  const search = params.toString()
  return `/api/activity-log${search ? `?${search}` : ""}`
}

export function fetchActivityLog(query: ActivityLogQuery) {
  return apiRequest<ActivityLogPage>("GET", activityLogPath(query))
}

// ── Trash ─────────────────────────────────────────────────────────────────

export type TrashKind = "customer" | "supplier" | "custom_field" | "agent"

export type TrashItem = {
  kind: TrashKind
  id: string
  name: string
  archived_at: string
  archived_by_name: string | null
  /** The restore's `expected_version` for agents and custom fields; `null` for parties. */
  version: number | null
}

export function fetchTrash() {
  return apiRequest<{ items: TrashItem[] }>("GET", "/api/trash")
}

/**
 * Brings one archived thing back through its kind's own restore route.
 * Custom fields have no route of their own in this contract; the server's
 * trash answer decides which kinds appear.
 */
export function restoreTrashItem(item: TrashItem) {
  const id = encodeURIComponent(item.id)
  const body = { expected_version: item.version }
  switch (item.kind) {
    case "customer":
    case "supplier":
      return restoreParty(item.id)
    case "agent":
      return apiRequest<unknown>("POST", `/api/agents/${id}/restore`, { body })
    case "custom_field":
      return apiRequest<unknown>(
        "POST",
        `/api/custom-properties/${id}/restore`,
        { body }
      )
  }
}

// ── Imports & exports history ─────────────────────────────────────────────

export type ImportHistoryEntry = {
  id: string
  kind: "items" | "customers" | "suppliers"
  at: string
  by_name: string | null
  rows: number
  status: string
}

export function fetchImportHistory() {
  return apiRequest<{ imports: ImportHistoryEntry[] }>(
    "GET",
    "/api/imports/history"
  )
}

// ── Custom fields usage ───────────────────────────────────────────────────

/** How many records hold a value, by property id. */
export function fetchCustomPropertyUsage() {
  return apiRequest<Record<string, number>>(
    "GET",
    "/api/custom-properties/usage"
  )
}

/** How many records carry each choice of one property, by option id. */
export function fetchOptionUsage(propertyId: string) {
  return apiRequest<Record<string, number>>(
    "GET",
    `/api/custom-properties/${encodeURIComponent(propertyId)}/option-usage`
  )
}

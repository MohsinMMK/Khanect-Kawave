import type { MessageKey } from "@/lib/i18n/i18n"
import { JOBS, jobOf, jobRole } from "@/lib/jobs"
import type { AuthUser, Job } from "@/lib/types"

/**
 * Per-person permissions on top of roles (owner decision, 12 Oct 2026).
 * The job (`lib/jobs.ts`) sets each default; the owner may turn a listed permission off for
 * one person, and on only where `adjustable`
 * says so. Owners (and managed admins, who sign in as owners) always have
 * every permission and their rows are not editable. The server enforces all
 * of this and reports the effective set as `/api/auth/me` capabilities; this
 * module only shapes the interface.
 */
export const PERMISSION_KEYS = [
  "sales_document_issue",
  "price_override",
  "backdate",
  "sale_return",
  "customer_payment_record",
  "delivery_request",
  "correction_issue",
  "document_reverse",
  "purchase_record",
  "supplier_payment_record",
  "catalog_write",
  "stock_manage",
  "party_write",
  "schema_manage",
  "kitchen_update",
  "rooms_update",
  "agents_manage",
] as const

export type PermissionKey = (typeof PERMISSION_KEYS)[number]

export type PermissionGroup =
  | "sales"
  | "payments"
  | "stock"
  | "contacts"
  | "tables"
  | "agents"

export type PermissionDefinition = {
  key: PermissionKey
  group: PermissionGroup
  label: MessageKey
  description: MessageKey
  /** What each job allows before any per-person change. */
  defaults: Readonly<Record<Job, boolean>>
  /** Whether the owner may change it for a person in this job. */
  adjustable: Readonly<Record<Job, boolean>>
}

/** Permission groups in display order. */
export const PERMISSION_GROUPS: readonly PermissionGroup[] = [
  "sales",
  "payments",
  "stock",
  "contacts",
  "tables",
  "agents",
]

export const PERMISSION_GROUP_LABELS: Readonly<
  Record<PermissionGroup, MessageKey>
> = {
  sales: "permissions.group.sales",
  payments: "permissions.group.payments",
  stock: "permissions.group.stock",
  contacts: "permissions.group.contacts",
  tables: "permissions.group.tables",
  agents: "permissions.group.agents",
}

/** The one thing each of these jobs does. */
const ONLY_PERMISSION: Partial<Record<Job, PermissionKey>> = {
  kitchen: "kitchen_update",
  housekeeping: "rooms_update",
}

/** What a waiter starts without: they take orders, not money. */
const NOT_WAITER: readonly PermissionKey[] = [
  "sales_document_issue",
  "customer_payment_record",
  "sale_return",
  "delivery_request",
]

function perJob(value: (job: Job) => boolean): Record<Job, boolean> {
  return Object.fromEntries(JOBS.map((job) => [job, value(job)])) as Record<
    Job,
    boolean
  >
}

function permission(
  key: PermissionKey,
  group: PermissionGroup,
  cashierDefault: boolean,
  cashierAdjustable: boolean
): PermissionDefinition {
  return {
    key,
    group,
    label: `permissions.${key}.label`,
    description: `permissions.${key}.description`,
    defaults: perJob((job) => {
      const only = ONLY_PERMISSION[job]
      if (only) return key === only
      if (job === "waiter" && NOT_WAITER.includes(key)) return false
      return jobRole(job) === "cashier" ? cashierDefault : true
    }),
    adjustable: perJob((job) => {
      if (job === "owner") return false
      const only = ONLY_PERMISSION[job]
      if (only) return key === only
      return jobRole(job) === "cashier" ? cashierAdjustable : true
    }),
  }
}

/**
 * Every listed permission, in display order. Accountants have each one by
 * default and the owner may turn any of them off. Cashiers start without
 * price changes and earlier dates, which the owner may turn on; returns,
 * customer payments, sending documents and customer and supplier edits are
 * on by default and may be turned off; the rest stay off for cashiers.
 * Changing a table's fields and shared views (owner decision, 15 Nov 2026)
 * is never a cashier's. A manager starts as an accountant does. A waiter
 * starts as a cashier without completing sales, customer payments, returns
 * or sending documents; a kitchen person only moves kitchen tickets and
 * housekeeping only marks rooms.
 */
export const PERMISSIONS: readonly PermissionDefinition[] = [
  permission("sales_document_issue", "sales", true, true),
  permission("price_override", "sales", false, true),
  permission("backdate", "sales", false, true),
  permission("sale_return", "sales", true, true),
  permission("delivery_request", "sales", true, true),
  permission("correction_issue", "sales", false, false),
  permission("document_reverse", "sales", false, false),
  permission("kitchen_update", "sales", true, true),
  permission("rooms_update", "sales", true, true),
  permission("customer_payment_record", "payments", true, true),
  permission("supplier_payment_record", "payments", false, false),
  permission("purchase_record", "stock", false, false),
  permission("catalog_write", "stock", false, false),
  permission("stock_manage", "stock", false, false),
  permission("party_write", "contacts", true, true),
  permission("schema_manage", "tables", false, false),
  // Agents are the owner's; a manager or accountant may be given them
  // (12 Dec 2026). Nobody else.
  {
    ...permission("agents_manage", "agents", false, false),
    defaults: perJob((job) => job === "owner"),
  },
]

const BY_KEY: ReadonlyMap<PermissionKey, PermissionDefinition> = new Map(
  PERMISSIONS.map((definition) => [definition.key, definition])
)

export function isPermissionKey(value: unknown): value is PermissionKey {
  return (
    typeof value === "string" &&
    (PERMISSION_KEYS as readonly string[]).includes(value)
  )
}

function permissionDefinition(key: PermissionKey): PermissionDefinition {
  const definition = BY_KEY.get(key)
  if (!definition) throw new Error(`Unknown permission: ${key}`)
  return definition
}

/** What the job allows before any per-person change. */
export function jobDefault(job: Job, key: PermissionKey): boolean {
  return permissionDefinition(key).defaults[job]
}

/** Whether the owner may change this permission for a person in `job`. */
export function isAdjustable(job: Job, key: PermissionKey): boolean {
  return permissionDefinition(key).adjustable[job]
}

/**
 * Whether this person may do `key`. Owners always may. Otherwise the
 * session's capabilities (the server's effective set, per-person changes
 * included) decide when the session lists them; without that list the job's
 * default applies. The server still checks every request.
 */
export function can(
  user: Pick<AuthUser, "role" | "job" | "capabilities"> | null | undefined,
  key: PermissionKey
): boolean {
  if (!user) return false
  if (user.role === "owner") return true
  if (Array.isArray(user.capabilities)) return user.capabilities.includes(key)
  return jobDefault(jobOf(user), key)
}

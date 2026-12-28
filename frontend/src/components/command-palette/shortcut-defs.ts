import { MONEY_ACTIONS } from "@/features/money/money-model"
import {
  settingsSectionVisible,
  type SettingsSection,
} from "@/features/settings/settings-model"
import { can, type PermissionKey } from "@/lib/permissions"
import { isBooksRole } from "@/lib/roles"
import type { RetailCapabilities, Role } from "@/lib/types"

/**
 * Role- and permission-filtered shortcut rows for the palette, using the same
 * gates the sidebar and workspaces use. Cashiers never see books or owner
 * rows; a create shortcut also needs the person's matching permission.
 */
export type ShortcutKind =
  | "sale"
  | "invoice"
  | "quote"
  | "receive-stock"
  | "purchase-order"
  | "trade-in"
  | "catalog-create"
  | "stocktake"
  | "adjustment"
  | "transfers"
  | "money"
  | "period"
  | "calendar"
  | "guide"
  | "tour"

export type ShortcutDef = {
  id: string
  label: string
  /**
   * Kbd hint text. Only set when a real chord triggers the same action
   * (Alt+N opens New sale from the Sell workspace).
   */
  hint?: string
  kind: ShortcutKind
  moneyTask?: string
}

const PALETTE_MONEY_IDS: ReadonlySet<string> = new Set([
  "customer-payment",
  "customer-deposit",
  "supplier-payment",
  "expense",
  "cash-shift",
])

export function shortcutDefs(
  role: Role,
  features: RetailCapabilities,
  granted?: readonly string[]
): ShortcutDef[] {
  const books = isBooksRole(role)
  const allows = (key: PermissionKey) =>
    can({ role, capabilities: granted ? [...granted] : undefined }, key)
  const defs: ShortcutDef[] = [
    { id: "new-sale", label: "New sale", hint: "Alt N", kind: "sale" },
    { id: "new-invoice", label: "New invoice", kind: "invoice" },
    { id: "new-quote", label: "New quote", kind: "quote" },
  ]
  if (books) {
    if (allows("purchase_record")) {
      defs.push(
        { id: "receive-stock", label: "Receive stock", kind: "receive-stock" },
        {
          id: "new-purchase-order",
          label: "New purchase order",
          kind: "purchase-order",
        }
      )
    }
    if (features.trade_ins && allows("purchase_record")) {
      defs.push({
        id: "start-trade-in",
        label: "Start trade-in",
        kind: "trade-in",
      })
    }
    if (allows("catalog_write")) {
      defs.push({
        id: "add-catalog-item",
        label: "Add catalog item",
        kind: "catalog-create",
      })
    }
    if (allows("stock_manage")) {
      defs.push({
        id: "start-stocktake",
        label: "Start stock count",
        kind: "stocktake",
      })
    }
    if (role === "owner") {
      defs.push({
        id: "new-adjustment",
        label: "New stock correction",
        kind: "adjustment",
      })
    }
    defs.push({ id: "transfers", label: "Transfers", kind: "transfers" })
  }
  for (const action of MONEY_ACTIONS) {
    if (!PALETTE_MONEY_IDS.has(action.id)) continue
    if (action.requiresBooks && !books) continue
    if (action.permission && !allows(action.permission)) continue
    defs.push({
      id: `money-${action.id}`,
      label: action.label,
      kind: "money",
      moneyTask: action.id,
    })
  }
  if (books) {
    defs.push({
      id: "new-accounting-period",
      label: "New accounting period",
      kind: "period",
    })
  }
  defs.push({ id: "calendar", label: "Calendar", kind: "calendar" })
  defs.push({ id: "getting-started", label: "Getting started", kind: "guide" })
  defs.push({ id: "screen-tour", label: "Screen tour", kind: "tour" })
  return defs
}

export type SettingDef = {
  id: string
  label: string
  section: SettingsSection
}

/**
 * Settings rows the person can use, matching the Settings rail. Profile is
 * there for everyone. Team needs
 * `member_manage`. Shop profile and Features need `business_configure`. Warranty
 * is owner and accountant while that retail capability is on. Quick keys need
 * `catalog_write`. The Setup
 * checklist stays owner-only. Contact support needs an email sign-in, and
 * Your data is also owner-only.
 */
export function settingDefs(
  role: Role,
  features: RetailCapabilities,
  granted?: readonly string[],
  managed?: boolean
): SettingDef[] {
  const sections: { value: SettingsSection; label: string }[] = [
    { value: "profile", label: "Profile" },
    { value: "appearance", label: "Appearance" },
    { value: "devices", label: "Printer and scanner" },
    { value: "shop", label: "Shop profile" },
    { value: "locations", label: "Locations" },
    { value: "documents", label: "Invoices & quotes" },
    { value: "warranty", label: "Warranty" },
    { value: "quick-keys", label: "Quick keys" },
    { value: "tables", label: "Tables" },
    { value: "rooms", label: "Rooms" },
    { value: "delivery-apps", label: "Delivery apps" },
    { value: "team", label: "Team" },
    { value: "capabilities", label: "Features" },
    { value: "readiness", label: "Setup checklist" },
    { value: "support", label: "Contact support" },
    { value: "data", label: "Your data" },
    { value: "integrations", label: "Integrations" },
    { value: "system", label: "About & checks" },
  ]
  return sections
    .filter((section) =>
      settingsSectionVisible(section.value, {
        role,
        capabilities: granted,
        warrantiesEnabled: features.warranties,
        managed,
        tableServiceEnabled: features.table_service,
        roomsEnabled: features.rooms,
        deliveryEnabled: features.delivery,
      })
    )
    .map((section) => ({
      id: `settings-${section.value}`,
      label: `Settings · ${section.label}`,
      section: section.value,
    }))
}

export type GoTarget = {
  letter: string
  to: string
  label: string
}

/**
 * `g` + letter destinations. `g d` is never bound. Callers skip any target
 * the role cannot open.
 */
export const GO_TARGETS: GoTarget[] = [
  { letter: "h", to: "/", label: "Today" },
  { letter: "i", to: "/invoices", label: "Invoices" },
  { letter: "q", to: "/quotes", label: "Quotes" },
  { letter: "p", to: "/purchases", label: "Purchases" },
  { letter: "c", to: "/catalog", label: "Catalog" },
  { letter: "l", to: "/calendar", label: "Calendar" },
  { letter: "m", to: "/money", label: "Cash & payments" },
  { letter: "r", to: "/reports", label: "Reports" },
  { letter: "s", to: "/settings", label: "Settings" },
]

const BOOKS_PATHS: ReadonlySet<string> = new Set(["/purchases"])

export function canGoTo(to: string, role: Role): boolean {
  if (BOOKS_PATHS.has(to)) return isBooksRole(role)
  return true
}

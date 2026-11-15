import {
  Activity01Icon,
  Calendar03Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Mail01Icon,
  Store01Icon,
  UserCircleIcon,
  UserMultipleIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseTextCell,
  OptionChip,
} from "@/components/database/database-cells"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  makeView,
  type DatabaseColumn,
  type DatabaseGroup,
  type DatabaseOption,
  type DatabaseView,
} from "@/components/database/database-model"
import { databaseTone } from "@/components/database/database-status"
import { Badge } from "@/components/ui/badge"
import type { Translate } from "@/lib/i18n/i18n"

import type { ConsoleShop } from "./console-api"
import {
  byInstant,
  toneOption,
  toneOptions,
  type ConsoleFilter,
} from "./console-database-model"
import {
  formatConsoleDate,
  lastActiveWhen,
  ownerWithEmail,
  type ConsoleWords,
} from "./console-format"
import {
  CONSOLE_ACTIVITIES,
  STANDING_KEY,
  STANDING_TONE,
  inConsoleView,
  shopStanding,
  type ConsoleActivity,
  type ConsoleView,
} from "./console-register"
import { ShopTile } from "./console-shop-profile"

/*
 * The Console's shops register as a shared database (DESIGN.md "Database
 * views"): its columns, the Status and Activity filters, the Status board
 * and the views it starts with, which replace the register's old Approvals
 * and Shops tabs. Shops sign up on their own and change only through the
 * Console's explicit actions, so every cell only shows.
 */

export const SHOP_VIEWS_STORAGE_KEY = "kawave.console.shops.views.v1"

/** Where a shop stands, in the order the filter and the board list it. */
const FILTER_STANDINGS = [
  "waiting",
  "setup",
  "stalled",
  "declined",
  "approved",
  "suspended",
  "failed",
] as const satisfies readonly ConsoleView[]

const BOARD_STANDINGS = [
  "waiting",
  "setup",
  "declined",
  "approved",
  "suspended",
  "failed",
] as const

/** A standing's name as the register's view tabs and filter say it. */
const STANDING_VIEW_LABEL_KEYS = {
  all: "console.allShops",
  waiting: "console.home.waiting",
  approved: "console.badge.approved",
  setup: "console.badge.settingUp",
  stalled: "console.view.stalled",
  declined: "console.badge.declined",
  suspended: "console.badge.suspended",
  failed: "console.badge.failed",
} as const satisfies Record<ConsoleView, string>

export function shopViewLabel(view: ConsoleView, t: Translate): string {
  return t(STANDING_VIEW_LABEL_KEYS[view])
}

const ACTIVITY_KEYS = {
  opened: "console.register.activityOpened",
  never: "console.notOpenedYet",
} as const satisfies Record<ConsoleActivity, string>

const CREATED_DESC = { column: "created", dir: "desc" } as const
const LANE_HIDDEN = ["email", "users", "created", "finished", "status"]

/** The views the register starts with, named in the Console's language. */
export function defaultShopViews(t: Translate): readonly DatabaseView[] {
  const table = (view: ConsoleView) =>
    makeView({
      id: view,
      name: shopViewLabel(view, t),
      layout: "table",
      sort: CREATED_DESC,
      filters: view === "all" ? {} : { standing: [view] },
    })
  return [
    table("all"),
    table("waiting"),
    table("setup"),
    table("stalled"),
    table("declined"),
    table("approved"),
    table("suspended"),
    table("failed"),
    makeView({
      id: "board",
      name: t("console.register.status"),
      layout: "board",
      group: "standing",
      sort: CREATED_DESC,
      hidden: LANE_HIDDEN,
    }),
  ]
}

/**
 * The saved view an older link's `view=` asks for: the one that filters on
 * that standing alone (All shops for `all`).
 */
export function savedViewFor(
  views: readonly DatabaseView[],
  legacy: ConsoleView
): DatabaseView | undefined {
  return views.find((view) => {
    if (view.layout !== "table") return false
    const chosen = view.filters.standing ?? []
    return legacy === "all"
      ? chosen.length === 0 && !view.filters.activity?.length
      : chosen.length === 1 && chosen[0] === legacy
  })
}

/**
 * Which sidebar page the open view belongs to: Approvals while it filters
 * on shops still waiting on the Console (waiting, setting up, over 30 days,
 * declined) alone, Shops otherwise.
 */
export function viewSection(view: DatabaseView): "approvals" | "shops" {
  const chosen = view.filters.standing ?? []
  const approvals: readonly string[] = [
    "waiting",
    "setup",
    "stalled",
    "declined",
  ]
  return chosen.length > 0 && chosen.every((value) => approvals.includes(value))
    ? "approvals"
    : "shops"
}

function standingOptions(
  standings: readonly ConsoleView[],
  t: Translate
): DatabaseOption[] {
  return standings.map((standing) => ({
    value: standing,
    label: shopViewLabel(standing, t),
    tone:
      standing === "stalled"
        ? databaseTone("muted")
        : databaseTone(
            STANDING_TONE[standing === "all" ? "approved" : standing]
          ),
  }))
}

/** The board's standings, worded and toned as the Status chip. */
function boardOptions(t: Translate): DatabaseOption[] {
  return toneOptions(
    BOARD_STANDINGS,
    (standing) => t(STANDING_KEY[standing]),
    STANDING_TONE
  )
}

export function shopFilters(
  t: Translate,
  now: number
): ConsoleFilter<ConsoleShop>[] {
  return [
    {
      id: "standing",
      label: t("console.register.status"),
      icon: CheckmarkCircle02Icon,
      multiple: true,
      options: standingOptions(FILTER_STANDINGS, t),
      matches: (shop, chosen) =>
        chosen.some((value) => inConsoleView(shop, value as ConsoleView, now)),
    },
    {
      id: "activity",
      label: t("console.register.activity"),
      icon: Activity01Icon,
      anyLabel: t("console.register.activityAny"),
      options: CONSOLE_ACTIVITIES.map((activity) => ({
        value: activity,
        label: t(ACTIVITY_KEYS[activity]),
      })),
      matches: (shop, [chosen]) =>
        chosen === "opened" ? Boolean(shop.last_seen_at) : !shop.last_seen_at,
    },
  ]
}

export function shopGroups(t: Translate): DatabaseGroup<ConsoleShop>[] {
  return [
    {
      id: "standing",
      label: t("console.register.status"),
      icon: CheckmarkCircle02Icon,
      options: boardOptions(t),
      of: shopStanding,
      locked: "A shop's status changes through its actions",
    },
  ]
}

/** The text the search looks in: shop name, owner name and owner email. */
export function shopSearchText(shop: ConsoleShop): string {
  return `${shop.shop_name} ${shop.owner_name} ${shop.owner_email}`
}

/** The name screen readers give a row ("Select Al Noor, Sara Ali"). */
export function shopRowLabel(shop: ConsoleShop): string {
  return `${shop.shop_name}, ${shop.owner_name.trim() || shop.owner_email}`
}

/** How a shop reads on a card or a list row. */
export function shopFace(shop: ConsoleShop): DatabaseFace {
  return {
    title: shop.shop_name,
    leading: <ShopTile size="row" />,
    subtitle: ownerWithEmail(shop),
    muted: Boolean(shop.closed_at),
  }
}

/** Every shops column; a shop changes only through the Console's actions. */
export function shopColumns(
  words: ConsoleWords,
  now: number
): DatabaseColumn<ConsoleShop>[] {
  const { t, language } = words
  const standingChip = (shop: ConsoleShop) =>
    toneOption(
      shopStanding(shop),
      (standing) => t(STANDING_KEY[standing]),
      STANDING_TONE
    )
  return [
    {
      id: "name",
      type: "text",
      label: t("console.detail.shop"),
      icon: Store01Icon,
      width: 240,
      title: true,
      sortable: true,
      value: (shop) => shop.shop_name,
      cell: (shop, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          <ShopTile size="row" />
          <DatabaseTextCell
            title
            value={shop.shop_name}
            label={t("console.detail.shop")}
            wrapped={wrapped}
          />
        </span>
      ),
    },
    {
      id: "status",
      type: "status",
      // The value is the standing's words; a rule keeps the standing itself.
      options: boardOptions(t),
      label: t("console.register.status"),
      icon: CheckmarkCircle02Icon,
      width: 190,
      filter: "standing",
      group: "standing",
      value: (shop) => t(STANDING_KEY[shopStanding(shop)]),
      preview: (shop) => <OptionChip option={standingChip(shop)} />,
      cell: (shop, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <OptionChip option={standingChip(shop)} />
            {shop.internal ? (
              <Badge variant="outline">{t("console.badge.internal")}</Badge>
            ) : null}
          </span>
        </DatabaseReadCell>
      ),
    },
    {
      id: "owner",
      type: "text",
      label: t("console.detail.owner"),
      icon: UserCircleIcon,
      width: 180,
      sortable: true,
      value: (shop) => shop.owner_name.trim(),
      cell: (shop, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{shop.owner_name.trim()}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "email",
      type: "email",
      label: t("console.register.ownerEmail"),
      icon: Mail01Icon,
      width: 240,
      value: (shop) => shop.owner_email,
      cell: (shop, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi dir="ltr">{shop.owner_email}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "users",
      type: "number",
      label: t("console.detail.users"),
      icon: UserMultipleIcon,
      width: 130,
      numeric: true,
      value: (shop) => shop.members_active,
      preview: (shop) =>
        t("console.detail.usersActive", {
          active: shop.members_active,
          total: shop.members_total,
        }),
      cell: (shop) => (
        <DatabaseReadCell numeric>
          {t("console.detail.usersActive", {
            active: shop.members_active,
            total: shop.members_total,
          })}
        </DatabaseReadCell>
      ),
    },
    {
      id: "active",
      type: "date",
      label: t("console.detail.lastActive"),
      icon: Clock01Icon,
      width: 170,
      sortable: true,
      filter: "activity",
      value: (shop) => shop.last_seen_at,
      preview: (shop) => lastActiveWhen(shop.last_seen_at, now, words),
      cell: (shop, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {lastActiveWhen(shop.last_seen_at, now, words)}
        </DatabaseReadCell>
      ),
    },
    {
      id: "created",
      type: "date",
      compare: byInstant((shop: ConsoleShop) => shop.created_at),
      label: t("console.detail.created"),
      icon: Calendar03Icon,
      width: 150,
      sortable: true,
      value: (shop) => shop.created_at,
      preview: (shop) => formatConsoleDate(shop.created_at, language),
      cell: (shop, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {formatConsoleDate(shop.created_at, language)}
        </DatabaseReadCell>
      ),
    },
    {
      id: "finished",
      type: "date",
      label: t("console.detail.finishedSetup"),
      icon: CheckmarkCircle02Icon,
      width: 170,
      value: (shop) => (shop.setup_finished ? (shop.requested_at ?? "") : ""),
      preview: (shop) => finishedText(shop, words),
      cell: (shop, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {finishedText(shop, words)}
        </DatabaseReadCell>
      ),
    },
  ]
}

function finishedText(shop: ConsoleShop, { t, language }: ConsoleWords) {
  if (!shop.setup_finished) return t("console.detail.notYet")
  return shop.requested_at
    ? formatConsoleDate(shop.requested_at, language)
    : t("console.detail.yes")
}

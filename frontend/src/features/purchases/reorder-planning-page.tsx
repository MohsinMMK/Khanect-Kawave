import { useMemo, useState } from "react"
import type { UseQueryResult } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ChartLineData01Icon,
  Package01Icon,
  ShoppingCartAdd01Icon,
  Task01Icon,
} from "@hugeicons/core-free-icons"

import {
  DatabasePageTitle,
  DatabasePeek,
  DatabaseProperties,
} from "@/components/database/database-page"
import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import type { DatabaseView } from "@/components/database/database-model"
import type { DatabaseRecordSlot } from "@/components/database/use-database-register-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { useDatabaseViews } from "@/components/database/use-database-views"
import { IconTile } from "@/components/icon-tile"
import { ActionChipLabel } from "@/components/record-sheet-parts"
import { Button } from "@/components/ui/button"
import type { Party, ReorderSuggestion, Variant } from "@/lib/types"

import type { PurchaseOrdersSearch } from "./purchase-order-search"
import {
  DEFAULT_REORDER_PLANNING_VIEWS,
  REORDER_PLANNING_DOWNLOAD_NAME,
  REORDER_PLANNING_VIEWS_STORAGE_KEY,
  reorderCanPlan,
  reorderItemName,
  reorderPlanningColumns,
  reorderPlanningFace,
  reorderPlanningFilters,
  reorderPlanningGroups,
  reorderPlanningInView,
  reorderPlanningMuted,
  reorderPlanningRowLabel,
  reorderPlanningSearchText,
  reorderSupplierOptions,
} from "./reorder-planning-database"
import { ReorderRulePanel } from "./reorder-rule-panel"

const ruleId = (row: ReorderSuggestion) => row.variant_id

function planningEmptyWords({
  searched,
  view,
}: {
  searched: boolean
  view: DatabaseView
}) {
  const filtered =
    searched ||
    Boolean(view.filters.need?.length) ||
    Boolean(view.filters.supplier?.length)
  return filtered
    ? {
        title: "No matching reorder rules",
        description: "Try another item, code or supplier.",
        filtered,
      }
    : {
        title: "No reorder rules yet",
        description: "Set up an accessory to see when it needs reordering.",
        filtered,
      }
}

/**
 * `/purchase-orders?planning=true`: Reorder planning on the shared database
 * page, one row per item with a reorder rule, loaded once. A row (`rule`)
 * opens the rule's peek, where its limits and supplier change and Plan
 * order starts a draft. Configure item adds a rule for an accessory that
 * has none. Purchase orders in the More menu goes back to the orders.
 */
export function ReorderPlanningPage({
  search,
  onSearchChange,
  onSearchPush,
  canRead,
  planning,
  variants,
  itemTitle,
  suppliers,
  onPlan,
  onShowOrders,
}: {
  search: PurchaseOrdersSearch
  onSearchChange: (patch: Partial<PurchaseOrdersSearch>) => void
  onSearchPush?: (patch: Partial<PurchaseOrdersSearch>) => void
  /** Reading and changing reorder rules follows the books role. */
  canRead: boolean
  planning: UseQueryResult<ReorderSuggestion[]>
  /** Active variants, for the accessories a new rule may name. */
  variants: readonly Variant[]
  itemTitle: (variant: Variant) => string
  suppliers: readonly Party[]
  /** Absent when the person may not record purchases. */
  onPlan?: (suggestion: ReorderSuggestion) => void
  onShowOrders: () => void
}) {
  const rows = planning.data
  const columns = useMemo(() => reorderPlanningColumns(), [])
  const filters = useMemo(
    () => reorderPlanningFilters(reorderSupplierOptions(rows ?? [])),
    [rows]
  )
  const groups = useMemo(() => reorderPlanningGroups(), [])
  const unruledAccessories = useMemo(
    () =>
      variants.filter(
        (variant) =>
          variant.tracking_mode === "quantity" &&
          variant.base_unit_id &&
          !(rows ?? []).some((item) => item.variant_id === variant.id)
      ),
    [rows, variants]
  )

  return (
    <DatabaseRegisterPage
      definition={{
        title: "Reorder planning",
        icon: ChartLineData01Icon,
        moreLabel: "More reorder planning actions",
        noun: ["reorder rule", "reorder rules"],
        label: () => REORDER_PLANNING_DOWNLOAD_NAME,
        views: {
          storageKey: REORDER_PLANNING_VIEWS_STORAGE_KEY,
          defaults: DEFAULT_REORDER_PLANNING_VIEWS,
          firstGroup: "need",
        },
        columns,
        filters,
        groups,
        rowId: ruleId,
        rowLabel: reorderPlanningRowLabel,
        face: reorderPlanningFace,
        rowMuted: reorderPlanningMuted,
        // Rules keep the server's order.
        reorderable: false,
        search: {
          label: "Search reorder rules",
          placeholder: "Find item, code or supplier",
        },
        source: {
          kind: "client",
          rows,
          status: planning,
          match: reorderPlanningInView,
          searchText: reorderPlanningSearchText,
        },
        empty: { icon: ChartLineData01Icon, words: planningEmptyWords },
        loadError: {
          title: "Could not load reorder planning",
          recovery: "Check the connection and try again.",
        },
      }}
      // `create` belongs to the orders: it opens a new purchase order.
      url={{
        search: { ...search, create: undefined },
        onChange: onSearchChange,
        onPush: onSearchPush,
        // Reorder planning is the orders route's other register.
        pin: { planning: true },
      }}
      access={{ allowed: canRead, action: "view reorder planning" }}
      record={{
        key: "rule",
        layoutStorageKey: "kawave.reorder-planning.sheet-layout",
        // A rule has no page of its own; the peek is its whole record.
        fullPage: "in-place",
        render: (slot) => (
          <ReorderRulePeek
            slot={slot}
            rows={rows ?? []}
            accessories={unruledAccessories}
            itemTitle={itemTitle}
            suppliers={suppliers}
            onPlan={onPlan}
          />
        ),
      }}
      newRecord={{
        allowed: canRead,
        label: "Configure item",
        inLanes: false,
        saved: "Reorder rule saved.",
      }}
      moreActions={[
        {
          label: "Purchase orders",
          icon: Task01Icon,
          onSelect: onShowOrders,
        },
      ]}
    />
  )
}

const PLANNING_NOTE =
  "Suggestions use the stock you have now and confirmed orders still to arrive. Drafts, cancelled orders and devices with an IMEI or serial number are left out."

/**
 * A reorder rule's peek: the item, Plan order when it needs reordering, the
 * register's columns as properties, then the rule's own fields. Configure
 * item opens the same peek with the new-rule form. The rule is read from the
 * latest planning rows, so a saved change shows at once.
 */
function ReorderRulePeek({
  slot,
  rows,
  accessories,
  itemTitle,
  suppliers,
  onPlan,
}: {
  slot: DatabaseRecordSlot<ReorderSuggestion>
  rows: readonly ReorderSuggestion[]
  accessories: readonly Variant[]
  itemTitle: (variant: Variant) => string
  suppliers: readonly Party[]
  onPlan?: (suggestion: ReorderSuggestion) => void
}) {
  const open = slot.adding || Boolean(slot.id)
  const current = slot.adding
    ? { adding: true, id: undefined }
    : { adding: false, id: slot.id }
  // The closing peek keeps the last rule on screen while it slides away.
  const [last, setLast] = useState(current)
  if (open && (current.adding !== last.adding || current.id !== last.id)) {
    setLast(current)
  }
  const shown = open ? current : last
  const exit = useDatabasePeekExit(open)
  if (!exit.shown) return null

  if (shown.adding)
    return (
      <DatabasePeek
        label="New reorder rule"
        noun="reorder rule"
        currentId="new"
        onClose={slot.onClose}
        closing={exit.closing}
      >
        <div className="flex min-w-0 flex-col gap-6">
          <p className="text-sm text-muted-foreground">{PLANNING_NOTE}</p>
          <ReorderRulePanel
            rule={null}
            accessories={accessories}
            itemTitle={itemTitle}
            suppliers={suppliers}
            onClose={slot.onClose}
          />
        </div>
      </DatabasePeek>
    )

  const rule = shown.id
    ? (rows.find((row) => row.variant_id === shown.id) ??
      (slot.row?.variant_id === shown.id ? slot.row : undefined))
    : undefined
  if (!shown.id || !rule) return null
  return (
    <DatabasePeek
      label={`${reorderItemName(rule)}, reorder rule page`}
      noun="reorder rule"
      ids={slot.ids}
      currentId={shown.id}
      onSwitch={slot.onSwitch}
      onClose={slot.onClose}
      closing={exit.closing}
    >
      <div className="flex min-w-0 flex-col gap-6">
        <div className="flex flex-col gap-4">
          <DatabasePageTitle
            leading={
              <IconTile size="hero">
                <HugeiconsIcon icon={Package01Icon} aria-hidden="true" />
              </IconTile>
            }
            value={reorderItemName(rule)}
            label="Item"
          />
          {onPlan && reorderCanPlan(rule) ? (
            <div className="ps-6">
              <Button
                type="button"
                variant="view-chip"
                size="view-chip"
                aria-label={`Plan order for ${reorderItemName(rule)}`}
                onClick={() => {
                  onPlan(rule)
                  slot.onClose()
                }}
              >
                <ActionChipLabel
                  icon={ShoppingCartAdd01Icon}
                  label="Plan order"
                />
              </Button>
            </div>
          ) : null}
          <RuleProperties row={rule} />
        </div>
        <p className="text-sm text-muted-foreground">{PLANNING_NOTE}</p>
        {rule.preferred_supplier_id && !rule.preferred_supplier_eligible ? (
          <p className="text-sm text-muted-foreground">
            Inactive suppliers, and customers who are not suppliers, stay
            visible but are not chosen automatically in new drafts.
          </p>
        ) : null}
        <ReorderRulePanel
          key={rule.variant_id}
          rule={rule}
          accessories={accessories}
          itemTitle={itemTitle}
          suppliers={suppliers}
          onClose={slot.onClose}
        />
      </div>
    </DatabasePeek>
  )
}

/** Reorder planning's columns as the rule's properties; each only shows. */
function RuleProperties({ row }: { row: ReorderSuggestion }) {
  const views = useDatabaseViews(
    REORDER_PLANNING_VIEWS_STORAGE_KEY,
    DEFAULT_REORDER_PLANNING_VIEWS,
    "need"
  )
  const columns = useMemo(() => reorderPlanningColumns(), [])
  return (
    <DatabaseProperties
      row={row}
      columns={columns}
      views={views}
      label="Reorder rule properties"
      idPrefix={`reorder-rule-${row.variant_id}`}
    />
  )
}

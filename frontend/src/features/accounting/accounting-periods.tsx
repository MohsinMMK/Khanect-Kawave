import { useMemo, useRef } from "react"
import { useQuery } from "@tanstack/react-query"
import { Calendar03Icon } from "@hugeicons/core-free-icons"

import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import {
  viewRules,
  type DatabaseView,
} from "@/components/database/database-model"
import { fetchPeriods } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { Period } from "@/lib/types"

import {
  ACCOUNTING_PAGE,
  PERIOD_LAYOUT_STORAGE_KEY,
  type AccountingSearch,
  type AccountingTitleBand,
} from "./accounting-views"
import {
  DEFAULT_PERIOD_VIEWS,
  PERIOD_VIEWS_STORAGE_KEY,
  periodColumns,
  periodFace,
  periodFilters,
  periodGroups,
  periodInView,
  periodRowLabel,
} from "./period-database"
import { PeriodPeek } from "./period-peek"

const periodId = (row: Period) => row.id

/** What the search finds a period by: its name. */
const periodSearchText = (period: Period) => period.name

function periodsEmptyWords({
  searched,
  view,
}: {
  searched: boolean
  view: DatabaseView
}) {
  // A view's own filters are the view's; Clear filters drops them too.
  const filtered =
    searched ||
    Object.keys(view.filters).length > 0 ||
    viewRules(view).length > 0
  return filtered
    ? {
        title: "No matching periods",
        description: "Try a different search.",
        filtered,
      }
    : {
        title: "No books open yet",
        description: "Open the books before saving sales.",
        filtered,
      }
}

/**
 * The accounting periods on the shared database page
 * (`DatabaseRegisterPage`): saved views (table and list) keep their status
 * filter, rules, sorts and columns in this browser, and the shared engine
 * searches, filters and sorts the periods here, as they are loaded whole. A row opens the
 * period in the side peek (`period=<id>`) or, by the viewer's Layout
 * choice, its full page in place of the register. A period has no editable
 * cell; its books close and reopen from its page. New (`task=new-period`)
 * opens Open books in the same peek, which becomes the period's page once
 * saved.
 */
export function PeriodsRegister({
  search,
  onSearchChange,
  onSearchPush,
  titleBand,
  onBusyChange,
}: {
  search: AccountingSearch
  /** Writes a change to the URL, replacing history. */
  onSearchChange: (patch: Partial<AccountingSearch>) => void
  /** The same change as a new history entry (the full page). */
  onSearchPush?: (patch: Partial<AccountingSearch>) => void
  /** Accounting's register switch, in the title band. */
  titleBand?: AccountingTitleBand
  /** A close or reopen of the open period, or Open books, is saving. */
  onBusyChange?: (busy: boolean) => void
}) {
  const periods = useQuery({ queryKey: keys.periods, queryFn: fetchPeriods })
  const columns = useMemo(() => periodColumns(), [])
  const filters = useMemo(() => periodFilters(), [])
  const groups = useMemo(() => periodGroups(), [])
  // The period Open books just saved, for the register's toast.
  const openedName = useRef<string | null>(null)

  return (
    <DatabaseRegisterPage<Period, unknown, AccountingSearch>
      definition={{
        ...ACCOUNTING_PAGE,
        noun: ["period", "periods"],
        label: () => "Accounting periods",
        views: {
          storageKey: PERIOD_VIEWS_STORAGE_KEY,
          defaults: DEFAULT_PERIOD_VIEWS,
          firstGroup: "status",
        },
        columns,
        filters,
        groups,
        layouts: ["table", "list"],
        rowId: periodId,
        rowLabel: periodRowLabel,
        face: periodFace,
        search: { label: "Search periods", placeholder: "Find period name" },
        source: {
          kind: "client",
          rows: periods.data,
          status: periods,
          match: periodInView,
          searchText: periodSearchText,
        },
        empty: {
          icon: Calendar03Icon,
          words: periodsEmptyWords,
          // Clear filters drops the view's own filters as well.
          keepFilters: () => ({}),
        },
        loadError: {
          title: "Could not load periods",
          recovery:
            "Periods could not be loaded. Check the connection and try again.",
        },
      }}
      url={{
        search,
        onChange: onSearchChange,
        onPush: onSearchPush,
        pin: { view: "periods" },
      }}
      record={{
        key: "period",
        layoutStorageKey: PERIOD_LAYOUT_STORAGE_KEY,
        fullPage: "in-place",
        render: (slot) => (
          <PeriodPeek
            periodId={slot.id}
            onClose={slot.onClose}
            sheetLayout={slot.sheetLayout}
            presentation={slot.presentation}
            onBack={slot.onBack}
            onBusyChange={onBusyChange}
            ids={slot.ids}
            onSwitch={slot.onSwitch}
            adding={slot.adding}
            onAdded={(period) => {
              openedName.current = period.name
              slot.onAdded(period.id)
            }}
          />
        ),
      }}
      newRecord={{
        allowed: true,
        label: "Open books",
        // The add form is the `task` the links name (Home, the command
        // menu); closing or saving clears it.
        key: "task",
        start: () => onSearchChange({ task: "new-period", period: undefined }),
        // Read as the register toasts, once the period is saved.
        get saved() {
          return openedName.current
            ? `Books opened for ${openedName.current}`
            : "Books opened."
        },
      }}
      titleBand={titleBand}
    />
  )
}

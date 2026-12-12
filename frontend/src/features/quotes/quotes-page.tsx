import { useCallback, useMemo } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import {
  Calendar03Icon,
  FileDollarIcon,
  InboxIcon,
} from "@hugeicons/core-free-icons"

import {
  viewRules,
  type DatabaseRowDetail,
  type DatabaseView,
} from "@/components/database/database-model"
import { customLanes } from "@/components/database/database-custom-properties"
import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import { QuoteFigures, QuoteTotals } from "./quote-register-summary"
import {
  applyQuoteTab,
  quoteStatusTabs,
  useQuoteTabCounts,
  type QuoteTab,
} from "./quote-register-tabs"
import type { DatabaseRecordSlot } from "@/components/database/use-database-register-page"
import { useDocumentSettingsActionGroup } from "@/features/sales-documents/document-settings-action"
import { useRegisterRow } from "@/features/sales-documents/use-register-row"
import { useNewSale } from "@/features/sell/use-new-sale"
import { useAuth } from "@/lib/auth"
import { businessQueryKey } from "@/lib/session-runtime"
import type {
  SalesWorkKind,
  SalesWorkPage,
  SalesWorkStage,
  SalesWorkSummary,
} from "@/lib/types"

import {
  DEFAULT_QUOTE_VIEWS,
  QUOTE_VIEWS_STORAGE_KEY,
  quoteColumns,
  quoteFace,
  quoteFilters,
  quoteGroups,
  quotePassesRules,
  quoteQueryOf,
  quoteRowLabel,
} from "./quote-database"
import { QuotePeek } from "./quote-peek"
import {
  fetchQuotePage,
  quotePagesKey,
  quoteStatusLane,
  quoteTypeLane,
  type QuoteQuery,
} from "./quote-register-source"
import type { QuoteStatusTab, QuotesSearch } from "./quote-search"
import { QuoteLinesDetail } from "./quote-row-details"
import { QUOTE_LAYOUT_STORAGE_KEY } from "./quote-views"

/** The view an old `view=` link asks for; the rest open the table. */
const LEGACY_VIEWS: Record<NonNullable<QuotesSearch["view"]>, string> = {
  list: "list",
  board: "board",
  cards: "list",
  overview: "all",
}

const quoteId = (row: SalesWorkSummary) => row.id
/** A quote, order or held sale row unfolds to its lines. */
const QUOTE_LINES_DETAIL: DatabaseRowDetail<SalesWorkSummary> = {
  noun: ["line", "lines"],
  has: (row) => row.line_count > 0,
  count: (row) => row.line_count,
  render: (row) => <QuoteLinesDetail workId={row.id} />,
}
const quoteCancelled = (row: SalesWorkSummary) => row.status === "cancelled"

/** What an empty status tab says: the tab's own name, no create action. */
const TAB_EMPTY_TITLE: Record<QuoteStatusTab, string> = {
  drafts: "No draft quotes",
  sent: "No sent quotes",
  approved: "No approved quotes",
  declined: "No declined quotes",
  expired: "No expired quotes",
}

function quotesEmptyWords({
  searched,
  view,
  tab,
}: {
  searched: boolean
  view: DatabaseView
  tab?: QuoteStatusTab
}) {
  const otherFilters =
    searched ||
    Object.values(view.filters).some((values) => values.length) ||
    viewRules(view).length > 0
  // An empty tab is a filtered state: Clear filters goes back to All.
  if (tab && !otherFilters)
    return {
      title: TAB_EMPTY_TITLE[tab],
      description: "No quote matches this status.",
      filtered: true,
    }
  const filtered = otherFilters || Boolean(tab)
  // No records at all is a first-run invitation (the bar's New is the
  // action, so it is not repeated here); otherwise filters hide them all.
  return filtered
    ? {
        title: "No matching quotes",
        description: "Try another number, customer, type, stage or filter.",
        filtered: true,
      }
    : {
        title: "Create your first quote",
        description: "Saved quotes appear here.",
        filtered: false,
      }
}

/**
 * `/quotes`: quotations, sales orders and older held sales on the shared
 * database page (`DatabaseRegisterPage`). Saved views keep their Stage and
 * Type filters, sort, grouping and columns in this browser; the server
 * filters, sorts and searches (`q`). A quote's status changes only through
 * its actions, so its cells only show and board cards do not move. A row
 * opens the record in the side peek (`quote=<id>`), or its full page at
 * `/quotes/$workId`; New opens the quote composer. An old `view=` link
 * opens the matching view once.
 *
 * The summary (owner decision, 12 Dec 2026): search in the title band,
 * status tabs with counts (`status=`; they stand in for the view's Stage
 * filter, and the views move to View settings), four figures, row numbers
 * and a totals line. Counts, figures and totals come from the server and
 * stay out while it has none.
 */
export function QuotesPage({
  search,
  onSearchChange,
}: {
  search: QuotesSearch
  /** Writes changed register state to the URL, replacing history. */
  onSearchChange: (patch: Partial<QuotesSearch>) => void
}) {
  const { openSale, warmSale } = useNewSale()
  const settingsGroup = useDocumentSettingsActionGroup()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const columns = useMemo(() => quoteColumns(), [])
  const filters = useMemo(() => quoteFilters(), [])
  const groups = useMemo(() => quoteGroups(), [])
  const counts = useQuoteTabCounts(search.q ?? "")
  const statusTabs = quoteStatusTabs(
    counts.data,
    search.status ?? "all",
    (next: QuoteTab) =>
      onSearchChange({
        status: next === "all" ? undefined : next,
        quote: undefined,
      })
  )
  const fetchPage = useCallback(
    (query: QuoteQuery, offset: number, limit: number, signal?: AbortSignal) =>
      fetchQuotePage(queryClient, query, offset, limit, signal),
    [queryClient]
  )

  return (
    <DatabaseRegisterPage
      definition={{
        title: "Quotes",
        icon: FileDollarIcon,
        moreLabel: "More quote actions",
        noun: ["quote", "quotes"],
        views: {
          storageKey: QUOTE_VIEWS_STORAGE_KEY,
          defaults: DEFAULT_QUOTE_VIEWS,
          firstGroup: "status",
        },
        columns,
        // The shop's own properties follow the built-in columns; everyone
        // who drafts quotes sets their values.
        customProperties: {
          kind: "quote",
          canWrite: Boolean(user),
          lanes: customLanes,
        },
        filters,
        groups,
        rowId: quoteId,
        detail: QUOTE_LINES_DETAIL,
        rowLabel: quoteRowLabel,
        face: quoteFace,
        rowMuted: quoteCancelled,
        // The server takes one stage and one type; the Status and Type
        // rules are tested exactly on the rows it sends.
        rowInView: quotePassesRules,
        search: {
          label: "Search quotes",
          placeholder: "Find quote number or customer",
        },
        source: (columnsOf) => ({
          kind: "paged",
          queryOf: (view, settled) =>
            applyQuoteTab(
              quoteQueryOf(view, settled, columnsOf(view)),
              search.status
            ),
          queryKey: quotePagesKey,
          fetchPage,
          lanes: {
            status: (query, option) =>
              quoteStatusLane(query, option.value as SalesWorkStage),
            type: (query, option) =>
              quoteTypeLane(query, option.value as SalesWorkKind),
          },
        }),
        empty: {
          icon: InboxIcon,
          words: (state) => quotesEmptyWords({ ...state, tab: search.status }),
          keepFilters: () => ({}),
        },
        loadError: {
          title: "Could not load quotes",
          recovery:
            "Quotes could not be loaded. Check the connection and try again.",
        },
      }}
      url={{
        search,
        onChange: onSearchChange,
        // Clear filters on an empty status tab goes back to All.
        clear: { status: undefined },
      }}
      bandSearch
      statusTabs={statusTabs}
      figures={<QuoteFigures />}
      rowNumbers
      totals={QuoteTotals}
      legacy={[
        {
          // Tabs, stage, type, sort and page now live in the views.
          when: (current) =>
            Boolean(
              current.view ||
              current.type ||
              current.stage ||
              current.sort ||
              current.page
            ),
          view: (view, current) =>
            current.view !== undefined &&
            view.id === LEGACY_VIEWS[current.view],
          drop: {
            view: undefined,
            type: undefined,
            stage: undefined,
            sort: undefined,
            page: undefined,
          },
        },
      ]}
      record={{
        key: "quote",
        layoutStorageKey: QUOTE_LAYOUT_STORAGE_KEY,
        fullPage: {
          open: (row) =>
            void navigate({
              to: "/quotes/$workId",
              params: { workId: row.id },
            }),
        },
        render: (slot) => <QuoteRecord slot={slot} />,
      }}
      newRecord={{
        allowed: true,
        label: "New quote",
        start: () => void navigate({ to: "/quotes/new", search: {} }),
        inLanes: false,
        saved: "Quote saved.",
      }}
      onMorePrefetch={warmSale}
      moreLead={[
        { label: "New sale", shortcut: "Alt+N", onSelect: () => openSale() },
      ]}
      moreActions={[
        {
          label: "Expiry dates on calendar",
          icon: Calendar03Icon,
          render: (
            <Link
              to="/calendar"
              search={{ view: "month", dates: "quote_expiry" }}
            />
          ),
        },
        ...(settingsGroup?.actions.flatMap((action) =>
          action.link ? [{ label: action.label, render: action.link }] : []
        ) ?? []),
      ]}
    />
  )
}

/** The rows of one cached quote register page. */
function quoteRowsOf(page: SalesWorkPage): readonly SalesWorkSummary[] {
  return page.items
}

/**
 * The quote peek. It reads the row's latest copy from the cached register
 * pages, so a change that refreshes the register shows at once.
 */
function QuoteRecord({ slot }: { slot: DatabaseRecordSlot<SalesWorkSummary> }) {
  const registerRow = useRegisterRow<SalesWorkPage, SalesWorkSummary>(
    businessQueryKey(["sales-work", "pages"] as const),
    slot.id,
    quoteRowsOf
  )
  return (
    <QuotePeek
      workId={slot.id}
      row={registerRow ?? slot.row}
      sheetLayout={slot.sheetLayout}
      ids={slot.ids}
      onSwitch={slot.onSwitch}
      onClose={slot.onClose}
    />
  )
}

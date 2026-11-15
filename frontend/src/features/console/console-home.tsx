import { Store01Icon } from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"
import { useMemo } from "react"

import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { CONSOLE_EXPORT_ROW_LIMIT } from "@/lib/export-table"

import {
  CONSOLE_PAGE_REFRESH_MS,
  consoleGone,
  consoleKeys,
  fetchConsoleShops,
  type ConsoleShop,
} from "./console-api"
import {
  CONSOLE_PAGE_ROWS,
  consoleFiltersMatch,
} from "./console-database-model"
import { useConsoleWords } from "./console-format"
import {
  CONSOLE_LAYOUT_STORAGE_KEY,
  CONSOLE_SECTION_ICONS,
  CONSOLE_SECTION_LABEL_KEYS,
  type ConsoleSearch,
  type ConsoleSortKey,
} from "./console-register"
import { ConsoleShopSheet } from "./console-shop-sheet"
import {
  SHOP_VIEWS_STORAGE_KEY,
  defaultShopViews,
  savedViewFor,
  shopColumns,
  shopFace,
  shopFilters,
  shopGroups,
  shopRowLabel,
  shopSearchText,
  viewSection,
} from "./console-shop-database"
import { ConsoleSessionEnded } from "./console-shop-profile"
import { useNow } from "./use-now"

/** A Console shop's id: stable for the register. */
const shopId = (shop: ConsoleShop) => shop.business_id

/**
 * `/console`: every shop that signed up, on the shared register page
 * (`DatabaseRegisterPage`, DESIGN.md "Database views"). Its saved views
 * replace the old Approvals and Shops tabs: All shops, Waiting for
 * approval, Still setting up, Over 30 days, Declined, Approved, Suspended
 * and Failed as tables, and the Status board, kept in this browser. The
 * sidebar's Approvals and Shops open the matching view, and the title
 * follows the open view's page. The search (`q`) and the open shop
 * (`shop`) live in the URL (defaults omitted); an older link's `view`,
 * `sort` and `activity` open the matching saved view and set its rule
 * once, then leave the URL. The list is read in full, reread every 30
 * seconds and on window focus, and its filters, sort and search apply in
 * the browser; the frame keeps the sidebar's waiting count on its own
 * poll. A shop opens in the side peek, or (when the viewer chose Full
 * page) its page in place of the register; `/console/$id` shows the same
 * page for links. Shops sign up themselves, so there is no New, and every
 * cell only shows.
 */
export function ConsoleHome({
  search,
  onSearchChange,
  onSearchPush,
}: {
  search: ConsoleSearch
  /** Writes changed register state to the URL, replacing history. */
  onSearchChange: (patch: Partial<ConsoleSearch>) => void
  /** Opens a shop's full page as a new history entry, so Back returns. */
  onSearchPush?: (patch: Partial<ConsoleSearch>) => void
}) {
  const words = useConsoleWords()
  const { t } = words
  const now = useNow()
  const shops = useQuery({
    queryKey: consoleKeys.shops,
    queryFn: ({ signal }) => fetchConsoleShops(signal),
    refetchInterval: (query) =>
      consoleGone(query.state.error) ? false : CONSOLE_PAGE_REFRESH_MS,
    refetchOnWindowFocus: (query) => !consoleGone(query.state.error),
    staleTime: 0,
    retry: false,
  })
  const list = shops.data?.shops

  const defaults = useMemo(() => defaultShopViews(t), [t])
  const columns = useMemo(() => shopColumns(words, now), [words, now])
  const filters = useMemo(() => shopFilters(t, now), [t, now])
  const match = useMemo(() => consoleFiltersMatch(filters), [filters])
  const groups = useMemo(() => shopGroups(t), [t])

  const retry = () => void shops.refetch()
  const gone = shops.isError && consoleGone(shops.error)
  const state = shops.isPending ? (
    <LoadingBlock label={t("console.home.loading")} />
  ) : gone ? (
    <ConsoleSessionEnded />
  ) : undefined
  const banner =
    shops.isError && list && !gone ? (
      <ErrorAlert
        error={shops.error}
        title={t("console.home.refreshFailed")}
        onRetry={retry}
        isRetrying={shops.isFetching}
      />
    ) : null

  return (
    <DatabaseRegisterPage<ConsoleShop, unknown, ConsoleSearch>
      definition={{
        title: t(CONSOLE_SECTION_LABEL_KEYS.shops),
        icon: CONSOLE_SECTION_ICONS.shops,
        // The open view names its page: Approvals or Shops.
        byView: (view) => {
          const section = viewSection(view)
          return {
            title: t(CONSOLE_SECTION_LABEL_KEYS[section]),
            icon: CONSOLE_SECTION_ICONS[section],
          }
        },
        moreLabel: t("console.register.more"),
        noun: ["shop", "shops"],
        label: () => "Console shops",
        views: {
          storageKey: SHOP_VIEWS_STORAGE_KEY,
          defaults,
          firstGroup: "standing",
        },
        columns,
        filters,
        groups,
        rowId: shopId,
        rowLabel: shopRowLabel,
        face: shopFace,
        rowMuted: (shop) => Boolean(shop.closed_at),
        search: {
          label: t("console.register.searchLabel"),
          placeholder: t("console.register.searchPlaceholder"),
        },
        source: {
          kind: "client",
          rows: list,
          status: shops,
          // The view's toolbar filters; the engine adds its rules, the
          // search and the sort.
          match,
          searchText: shopSearchText,
          pageSize: CONSOLE_PAGE_ROWS,
        },
        download: {
          shopName: "Khanect Console",
          limit: CONSOLE_EXPORT_ROW_LIMIT,
        },
        empty: {
          icon: Store01Icon,
          words: ({ searched }) =>
            searched
              ? {
                  title: t("console.register.noMatch"),
                  description: t("console.register.noMatchNote"),
                  filtered: true,
                }
              : { title: t("console.home.noShops"), filtered: false },
        },
        loadError: { title: t("console.home.loadFailed") },
      }}
      url={{ search, onChange: onSearchChange, onPush: onSearchPush }}
      legacy={[
        {
          // An older link's tab, sort or activity filter: the view goes
          // first, so the sort and activity land on the view it opened.
          when: (current) =>
            Boolean(current.view || current.sort || current.activity),
          view: (view, current) =>
            current.view !== undefined &&
            savedViewFor([view], current.view) === view,
          sort: (current) => {
            if (!current.sort) return undefined
            const [column, dir] = current.sort.split("_") as [
              ConsoleSortKey,
              "asc" | "desc",
            ]
            return { column, dir }
          },
          filters: (current): Record<string, string[]> =>
            current.activity ? { activity: [current.activity] } : {},
          drop: { view: undefined, sort: undefined, activity: undefined },
        },
      ]}
      record={{
        key: "shop",
        layoutStorageKey: CONSOLE_LAYOUT_STORAGE_KEY,
        fullPage: "in-place",
        render: (slot) => (
          <ConsoleShopSheet
            businessId={slot.id}
            row={slot.row}
            onClose={slot.onClose}
            sheetLayout={slot.sheetLayout}
            presentation={slot.presentation}
            onBack={slot.onBack}
            ids={slot.ids}
            onSwitch={slot.onSwitch}
          />
        ),
      }}
      state={state}
      banner={banner}
      moreActions={[{ label: t("console.register.refresh"), onSelect: retry }]}
    />
  )
}

import {
  Alert02Icon,
  CancelCircleIcon,
  CheckmarkBadge01Icon,
  Clock01Icon,
  HourglassIcon,
  Settings02Icon,
  Store01Icon,
  UserBlock01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { useCallback, useMemo } from "react"

import { AppSelect } from "@/components/app-select"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumn,
  type RecordsTableColumnMenu,
} from "@/components/records-table"
import { useInPlaceRecordPage } from "@/components/record-page-model"
import { useSheetLayout } from "@/components/record-sheet-model"
import { announceHiddenColumn } from "@/components/records-table-notices"
import { TextCell } from "@/components/register-cells"
import { RegisterDisplayMenu } from "@/components/register-display-menu"
import {
  RegisterViewTabs,
  type RegisterViewDefinition,
} from "@/components/register-view-tabs"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Tabs } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import {
  useRegisterTabs,
  useStoredColumnOrder,
  useStoredHiddenColumns,
} from "@/lib/register-preferences"
import type { MessageKey } from "@/lib/i18n/i18n"
import { useUrlSearchText } from "@/lib/use-url-search-text"

import {
  CONSOLE_PAGE_REFRESH_MS,
  consoleGone,
  consoleKeys,
  fetchConsoleShops,
  isWaitingForApproval,
  type ConsoleShop,
} from "./console-api"
import {
  formatConsoleDate,
  lastActiveWhen,
  useConsoleWords,
  type ConsoleWords,
} from "./console-format"
import {
  CONSOLE_ACTIVITIES,
  CONSOLE_COLUMN_IDS,
  CONSOLE_COLUMN_ORDER_STORAGE_KEY,
  CONSOLE_COLUMNS_STORAGE_KEY,
  CONSOLE_LAYOUT_STORAGE_KEY,
  CONSOLE_SECTION_ICONS,
  CONSOLE_SECTION_LABEL_KEYS,
  CONSOLE_SECTIONS,
  DEFAULT_CONSOLE_SORT,
  OPTIONAL_CONSOLE_COLUMN_IDS,
  consoleSection,
  consoleSort,
  inConsoleView,
  initialConsoleDirection,
  matchesShopActivity,
  matchesShopSearch,
  sortShops,
  type ConsoleActivity,
  type ConsoleColumn,
  type ConsoleSearch,
  type ConsoleSection,
  type ConsoleSort,
  type ConsoleSortKey,
  type ConsoleView,
  type OptionalConsoleColumn,
} from "./console-register"
import { ConsoleShopSheet } from "./console-shop-sheet"
import {
  ConsoleSessionEnded,
  ShopStatus,
  ShopTile,
} from "./console-shop-profile"
import { useConsoleDownload } from "./use-console-download"
import { useNow } from "./use-now"
import { TablePager } from "@/components/table-pager"
import { useTablePaging } from "@/lib/register-state"

type ShopRow = ConsoleShop & { id: string }

const VIEW_ICONS = {
  all: Store01Icon,
  waiting: HourglassIcon,
  approved: CheckmarkBadge01Icon,
  setup: Settings02Icon,
  stalled: Clock01Icon,
  declined: CancelCircleIcon,
  suspended: UserBlock01Icon,
  failed: Alert02Icon,
} as const satisfies Record<ConsoleView, unknown>

const VIEW_NOTE_KEYS = {
  all: "console.view.allNote",
  waiting: "console.view.waitingNote",
  approved: "console.view.approvedNote",
  setup: "console.view.setupNote",
  stalled: "console.view.stalledNote",
  declined: "console.view.declinedNote",
  suspended: "console.view.suspendedNote",
  failed: "console.view.failedNote",
} as const satisfies Record<ConsoleView, MessageKey>

const VIEW_LABEL_KEYS = {
  all: "console.allShops",
  waiting: "console.home.waiting",
  approved: "console.badge.approved",
  setup: "console.badge.settingUp",
  stalled: "console.view.stalled",
  declined: "console.badge.declined",
  suspended: "console.badge.suspended",
  failed: "console.badge.failed",
} as const satisfies Record<ConsoleView, string>

/** Each sort's two directions, ascending then descending. */
const DIRECTION_KEYS = {
  created: ["console.register.oldestFirst", "console.register.newestFirst"],
  name: ["console.register.aToZ", "console.register.zToA"],
  active: ["console.register.oldestFirst", "console.register.newestFirst"],
} as const satisfies Record<ConsoleSortKey, readonly [MessageKey, MessageKey]>

/** Columns the viewer may hide, by their label. */
const OPTIONAL_COLUMN_LABEL_KEYS = {
  status: "console.register.status",
  owner: "console.detail.owner",
  email: "console.register.ownerEmail",
  users: "console.detail.users",
  active: "console.detail.lastActive",
  created: "console.detail.created",
  finished: "console.detail.finishedSetup",
} as const satisfies Record<OptionalConsoleColumn, MessageKey>

function columnLabel(id: OptionalConsoleColumn, { t }: ConsoleWords): string {
  return t(OPTIONAL_COLUMN_LABEL_KEYS[id])
}

/**
 * `/console`: every shop that signed up, as a register. The view picks the
 * sidebar page: Approvals (Waiting for approval, Still setting up) or Shops
 * (All shops, Approved, Suspended, Failed), whose views are chips under the
 * title. The view, search, the activity filter, sort and the open shop live
 * in the URL (defaults omitted). The list is reread every 30 seconds and on
 * window focus; the frame keeps the sidebar's waiting count on its own poll. A shop opens in a record sheet over the list, or (when the viewer
 * chose Full page) its full page in place of the list; `/console/$id` shows
 * the same full page for links. Shops sign up themselves, so there is no
 * Add.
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
  const shopLayout = useSheetLayout(CONSOLE_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const shopPage = useInPlaceRecordPage(search.shop)
  // With Full page chosen, the open shop replaces the register.
  const pageOpen = shopLayout.fullPage && Boolean(search.shop)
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

  const view: ConsoleView = search.view ?? "all"
  const section = consoleSection(view)
  const openView = (next: ConsoleView) =>
    onSearchChange({ view: next === "all" ? undefined : next })
  const { hidden, toggle: toggleColumn } = useStoredHiddenColumns(
    CONSOLE_COLUMNS_STORAGE_KEY,
    OPTIONAL_CONSOLE_COLUMN_IDS
  )
  const { order, move: moveColumn } = useStoredColumnOrder(
    CONSOLE_COLUMN_ORDER_STORAGE_KEY,
    CONSOLE_COLUMN_IDS
  )

  const urlQuery = search.q ?? ""
  const [text, setText] = useUrlSearchText(urlQuery, (q) =>
    onSearchChange({ q })
  )
  const settledSearch = urlQuery.trim()

  const { key: sortKey, direction } = consoleSort(search)
  function setSort(next: ConsoleSort) {
    onSearchChange({ sort: next === DEFAULT_CONSOLE_SORT ? undefined : next })
  }
  const sortOptions = (
    [
      ["created", t("console.detail.created")],
      ["name", t("console.register.name")],
      ["active", t("console.detail.lastActive")],
    ] as const
  ).map(([key, label]) => ({
    key,
    label,
    directions: [t(DIRECTION_KEYS[key][0]), t(DIRECTION_KEYS[key][1])] as const,
    initial: initialConsoleDirection(key),
  }))

  const fullPage = shopLayout.fullPage
  const { opened: openedShopPage } = shopPage
  const openRow = useCallback(
    (row: ShopRow) => {
      if (fullPage && onSearchPush) {
        openedShopPage(row.business_id)
        onSearchPush({ shop: row.business_id })
      } else onSearchChange({ shop: row.business_id })
    },
    [fullPage, onSearchChange, onSearchPush, openedShopPage]
  )

  const filtered = Boolean(settledSearch || search.activity)
  const rows: ShopRow[] = useMemo(
    () =>
      sortShops(
        (list ?? []).filter(
          (shop) =>
            inConsoleView(shop, view, now) &&
            matchesShopSearch(shop, settledSearch) &&
            matchesShopActivity(shop, search.activity)
        ),
        sortKey,
        direction
      ).map((shop) => ({ ...shop, id: shop.business_id })),
    [list, view, now, settledSearch, search.activity, sortKey, direction]
  )
  const waitingCount = list?.filter(isWaitingForApproval).length ?? 0
  const sheetRow = list?.find((shop) => shop.business_id === search.shop)

  const activityLabels: Record<ConsoleActivity, string> = {
    opened: t("console.register.activityOpened"),
    never: t("console.notOpenedYet"),
  }
  const chips = search.activity
    ? [
        {
          key: "activity",
          kind: t("console.register.activity"),
          label: activityLabels[search.activity],
          clearLabel: t("console.register.clearActivity"),
          onClear: () => onSearchChange({ activity: undefined }),
        },
      ]
    : []

  function clearFilters() {
    setText("")
    onSearchChange({ q: undefined, activity: undefined })
  }

  const shownIds = useMemo(
    () => order.filter((id) => !hidden.includes(id as OptionalConsoleColumn)),
    [order, hidden]
  )
  const columns = useMemo(() => {
    const byId = shopColumns(openRow, now, words)
    return shownIds.map((id) => byId[id])
  }, [openRow, now, words, shownIds])
  const optionalColumns = OPTIONAL_CONSOLE_COLUMN_IDS.map((id) => ({
    id,
    label: columnLabel(id, words),
  }))
  const columnMenu: RecordsTableColumnMenu = {
    onSort: (key, next) =>
      setSort(next ? `${key as ConsoleSortKey}_${next}` : DEFAULT_CONSOLE_SORT),
    onMove: (id, offset) => moveColumn(id as ConsoleColumn, offset, shownIds),
    onHide: (id) => {
      const column = id as OptionalConsoleColumn
      toggleColumn(column, false)
      announceHiddenColumn(
        columnLabel(column, words),
        () => toggleColumn(column, true),
        t
      )
    },
  }

  const retry = () => void shops.refetch()
  const download = useConsoleDownload({
    name: "Console shops",
    columns,
    rows,
  })
  const paging = useTablePaging({
    rows,
    storageKey: "kawave.console.shops",
    resetKey: `${view}|${settledSearch}|${search.activity ?? ""}`,
  })
  const { area: pagingArea } = paging

  const closeShop = () => onSearchChange({ shop: undefined })
  const shopSheet = (
    <ConsoleShopSheet
      businessId={search.shop}
      row={sheetRow}
      onClose={closeShop}
      sheetLayout={shopLayout}
      presentation={pageOpen ? "page" : "drawer"}
      onBack={() => shopPage.back(closeShop)}
    />
  )

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {pageOpen ? shopSheet : null}
      <Tabs
        hidden={pageOpen}
        className="flex min-w-0 flex-col"
        value={view}
        onValueChange={(next) => openView(next as ConsoleView)}
      >
        <WorkspaceToolbar
          title={t(CONSOLE_SECTION_LABEL_KEYS[section])}
          titleIcon={CONSOLE_SECTION_ICONS[section]}
          viewRow
          view={
            <ConsoleViewTabs
              key={section}
              section={section}
              view={view}
              waitingCount={waitingCount}
              onOpen={openView}
            />
          }
          search={{
            id: "console-shop-search",
            label: t("console.register.searchLabel"),
            placeholder: t("console.register.searchPlaceholder"),
            shortPlaceholder: t("toolbar.search"),
            value: text,
            onValueChange: setText,
          }}
          filters={{
            appliedCount: search.activity ? 1 : 0,
            onClear: () => onSearchChange({ activity: undefined }),
            children: (
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="console-activity-filter">
                    {t("console.register.activity")}
                  </FieldLabel>
                  <AppSelect
                    id="console-activity-filter"
                    placeholder={t("console.register.activityAny")}
                    clearLabel={t("console.register.activityAny")}
                    value={search.activity ?? ""}
                    onChange={(value) =>
                      onSearchChange({
                        activity: CONSOLE_ACTIVITIES.find(
                          (activity) => activity === value
                        ),
                      })
                    }
                    options={CONSOLE_ACTIVITIES.map((activity) => ({
                      value: activity,
                      label: activityLabels[activity],
                    }))}
                  />
                </Field>
              </FieldGroup>
            ),
          }}
          chips={chips}
          actions={
            <RegisterDisplayMenu<ConsoleSortKey, OptionalConsoleColumn>
              sortKey={sortKey}
              direction={direction}
              options={sortOptions}
              onSortChange={(key, next) => setSort(`${key}_${next}`)}
              columns={optionalColumns}
              hiddenColumns={hidden}
              onToggleColumn={toggleColumn}
            />
          }
          moreLabel={t("console.register.more")}
          moreActions={[
            download,
            { label: t("console.register.refresh"), onSelect: retry },
          ]}
        />
        <section
          ref={pagingArea}
          aria-label={t(VIEW_LABEL_KEYS[view])}
          className="flex min-w-0 flex-col gap-4 pt-4"
          data-view={view}
        >
          {shops.isPending ? (
            <LoadingBlock label={t("console.home.loading")} />
          ) : shops.isError && consoleGone(shops.error) ? (
            <ConsoleSessionEnded />
          ) : shops.isError && !list ? (
            <ErrorAlert
              error={shops.error}
              title={t("console.home.loadFailed")}
              onRetry={retry}
              isRetrying={shops.isFetching}
            />
          ) : (
            <>
              {shops.isError ? (
                <ErrorAlert
                  error={shops.error}
                  title={t("console.home.refreshFailed")}
                  onRetry={retry}
                  isRetrying={shops.isFetching}
                />
              ) : null}
              {rows.length === 0 ? (
                <ShopsEmpty
                  view={view}
                  filtered={filtered}
                  onClearFilters={clearFilters}
                />
              ) : (
                <RecordsTable
                  density="register"
                  rows={paging.rows}
                  columns={columns}
                  caption={t(VIEW_LABEL_KEYS[view])}
                  onRowClick={openRow}
                  selectedRowId={search.shop}
                  sort={{ key: sortKey, direction }}
                  columnMenu={columnMenu}
                  columnFit
                  pinFirstColumn
                  pager={<TablePager {...paging.pager} />}
                />
              )}
            </>
          )}
        </section>
      </Tabs>
      {pageOpen ? null : shopSheet}
    </div>
  )
}

/**
 * The open sidebar page's views as the shared register tabs, kept per page
 * in this browser. Waiting for approval carries the number of shops
 * waiting.
 */
function ConsoleViewTabs({
  section,
  view,
  waitingCount,
  onOpen,
}: {
  section: ConsoleSection
  view: ConsoleView
  waitingCount: number
  onOpen: (view: ConsoleView) => void
}) {
  const { t } = useConsoleWords()
  const definitions = useMemo<RegisterViewDefinition<ConsoleView>[]>(
    () =>
      CONSOLE_SECTIONS[section].map((option) => ({
        value: option,
        label: t(VIEW_LABEL_KEYS[option]),
        description: t(VIEW_NOTE_KEYS[option]),
        icon: VIEW_ICONS[option],
      })),
    [section, t]
  )
  const tabs = useRegisterTabs(
    `kawave.console.${section}.tabs`,
    definitions,
    CONSOLE_SECTIONS[section]
  )
  // A view opened from a link shows its tab even when it was removed.
  const shownTabs = tabs.tabs.includes(view)
    ? tabs.tabs
    : definitions
        .map((item) => item.value)
        .filter((value) => value === view || tabs.tabs.includes(value))
  return (
    <RegisterViewTabs
      label={t("console.register.views")}
      views={definitions}
      tabs={shownTabs}
      active={view}
      onOpen={onOpen}
      onAdd={tabs.add}
      onRemove={tabs.remove}
      badges={
        waitingCount > 0
          ? {
              waiting: {
                node: (
                  <Badge variant="count" aria-hidden="true">
                    {waitingCount}
                  </Badge>
                ),
                label: t("console.register.waitingBadge", {
                  count: waitingCount,
                }),
              },
            }
          : undefined
      }
    />
  )
}

function ShopsEmpty({
  view,
  filtered,
  onClearFilters,
}: {
  view: ConsoleView
  filtered: boolean
  onClearFilters: () => void
}) {
  const { t } = useConsoleWords()
  const title = filtered
    ? t("console.register.noMatch")
    : view === "waiting"
      ? t("console.home.noneWaiting")
      : view === "all"
        ? t("console.home.noShops")
        : t("console.register.emptyView")
  return (
    <Empty variant="page" kind={filtered ? "no-results" : "nothing-yet"}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={VIEW_ICONS[view]} aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle role="heading" aria-level={2}>
          {title}
        </EmptyTitle>
        {filtered ? (
          <EmptyDescription>
            {t("console.register.noMatchNote")}
          </EmptyDescription>
        ) : null}
      </EmptyHeader>
      {filtered ? (
        <EmptyContent>
          <Button type="button" variant="outline" onClick={onClearFilters}>
            {t("console.register.clearFilters")}
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  )
}

/** Every List column by id; the viewer's order and hidden set pick from it. */
function shopColumns(
  onOpen: (row: ShopRow) => void,
  now: number,
  words: ConsoleWords
): Record<ConsoleColumn, RecordsTableColumn<ShopRow>> {
  const { t, language } = words
  return {
    name: {
      id: "name",
      header: t("console.detail.shop"),
      sortKey: "name",
      cell: (row) => (
        <span className="flex max-w-40 min-w-0 items-center gap-2 sm:max-w-68 xl:max-w-88">
          <ShopTile size="row" />
          <Button
            type="button"
            variant="link"
            size="text-link"
            className="max-w-full min-w-0 shrink whitespace-nowrap"
            aria-label={t(
              isWaitingForApproval(row)
                ? "console.home.reviewShop"
                : "console.home.viewShop",
              { name: row.shop_name }
            )}
            title={row.shop_name}
            onClick={() => onOpen(row)}
          >
            <bdi className="min-w-0 truncate">{row.shop_name}</bdi>
          </Button>
        </span>
      ),
    },
    // Where the shop stands is the deciding fact, so it stays on phones.
    status: {
      id: "status",
      header: t("console.register.status"),
      kind: "status",
      hideable: true,
      cell: (row) => <ShopStatus shop={row} />,
    },
    owner: {
      id: "owner",
      header: t("console.detail.owner"),
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.owner_name.trim() || null} />,
    },
    email: {
      id: "email",
      header: t("console.register.ownerEmail"),
      hideable: true,
      hideOnMobile: true,
      cell: (row) => <bdi dir="ltr">{row.owner_email}</bdi>,
    },
    users: {
      id: "users",
      header: t("console.detail.users"),
      hideable: true,
      hideOnMobile: true,
      cell: (row) =>
        t("console.detail.usersActive", {
          active: row.members_active,
          total: row.members_total,
        }),
    },
    active: {
      id: "active",
      header: t("console.detail.lastActive"),
      sortKey: "active",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => lastActiveWhen(row.last_seen_at, now, words),
    },
    created: {
      id: "created",
      header: t("console.detail.created"),
      sortKey: "created",
      hideable: true,
      hideOnMobile: true,
      cell: (row) => formatConsoleDate(row.created_at, language),
    },
    finished: {
      id: "finished",
      header: t("console.detail.finishedSetup"),
      hideable: true,
      hideOnMobile: true,
      cell: (row) =>
        row.setup_finished
          ? row.requested_at
            ? formatConsoleDate(row.requested_at, language)
            : t("console.detail.yes")
          : t("console.detail.notYet"),
    },
  }
}

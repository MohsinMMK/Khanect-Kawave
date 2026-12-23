/**
 * `DatabaseRegisterPage`: a whole register page from one definition. Every
 * record list outside Settings is this page (DESIGN.md "Register page" and
 * "Database views"); a page passes data and a few slots, never layout.
 *
 * It owns, in order on screen:
 * - the title band (`WorkspaceToolbar`): title, icon and More, which starts
 *   with Download (the whole view, from the server or the loaded list) and
 *   then the page's `moreActions`;
 * - the database toolbar: saved views (`useDatabaseViews`, this browser),
 *   Filter, Sort, Group, Properties, the search (`?q=`, settled into the
 *   URL) and New;
 * - the body through `DatabaseRegister`: table, list, gallery or board,
 *   ticked rows with Download, Load more, and the empty, no-match and
 *   failed-load messages; a board by a group with `source.lanes` loads each
 *   lane's own pages, so every lane counts all its records;
 * - the open record: `record.render` gets a slot with the id, the row the
 *   view handed over, previous and next, close, and the Drawer or Full
 *   page choice; an in-place full page replaces the register on its route;
 * - New: the toolbar's New and the line under the rows open the add form
 *   (`record.render` with `adding`), which turns into the saved record's
 *   peek (`onAdded`); `create=true` from the section menu opens it once.
 * - older links (`view=archived`) as data: open a saved view, then drop.
 *
 * `filters` and `groups` may be functions of the view when an option shows
 * only for some views; `empty.words` may return first-use `steps` and
 * `readOnly`. `titleBand` adds a register switch, scope chips and a
 * primary action that is not New (Receive device); `url.clear` names URL
 * fields Clear filters also resets; `sortRows` sorts a server source the
 * server cannot sort; `source.enabled: false` holds its load.
 *
 * A register switch (Invoices and Returns in one view set) uses `byView`
 * for the columns, noun, search and load-error words of the active view,
 * and `rowInView` so the view just left never shows its rows while the
 * new one loads. `empty.words` may add an `action`; `moreLead` puts the
 * page's main task before Download; `selectionActions` acts on ticked
 * rows; `onOpenRow` opens a row of a register with no record (a draft
 * opens its editor); `source.laneEmpty` words an empty board lane.
 *
 * The shop's own properties: `customProperties` names the record kind and
 * who may change it, and the page adds their columns (after the
 * definition's), their groups and board lanes, New property and each
 * view's served columns (`database-register-properties.tsx`). A query
 * that reads the view's rules by column makes `source` a function of
 * `columnsOf`; `empty.words` and `rowInView` get `columns` too, so the
 * page holds no glue of its own.
 *
 * Nesting: `tree` unfolds a row to its real children, to any depth, and
 * `detail` unfolds it to an inner area (an invoice's lines); either may be
 * a function of `{ search, view }`, so a lazy branch's query can hold the
 * settled search. Both reach the table for every source kind; the view's
 * Sub-items switch turns them off. A child row opens through the same
 * record slot: `slot.row` is the child itself, `slot.ids` its siblings
 * when they are in memory (just itself for a branch that loads by page),
 * `slot.depth` and `slot.parent` say where it sits. Selection actions get
 * ticked children too.
 *
 * Summary slots, each off unless given (owner decision, 12 Dec 2026,
 * Invoices and Quotes): `bandSearch` moves the search into the title band
 * with ⌘F; `statusTabs` puts status tabs with counts in the saved view
 * tabs' place (the views stay in View settings); `figures` sits between
 * the toolbar and the rows; `rowNumbers` numbers a table's top rows; and
 * `totals` ends a table with the server's totals over every record.
 *
 * Without `access.allowed` it shows the title band and what is blocked.
 * Filters and sort run on the server for a `paged` source; a `client`
 * source narrows its list with `clientViewRows`. Pages under the shell keep their
 * own record sheet, columns and words; `children` holds extra sheets
 * (import, quick add) that are not the record.
 *
 * @example
 * <DatabaseRegisterPage
 *   definition={{
 *     title: "Suppliers", icon: DeliveryTruck01Icon,
 *     moreLabel: "More supplier actions", noun: ["supplier", "suppliers"],
 *     views: { storageKey: SUPPLIER_VIEWS_STORAGE_KEY,
 *              defaults: DEFAULT_SUPPLIER_VIEWS, firstGroup: "type" },
 *     columns, filters, groups, rowId: partyId, rowLabel, face: supplierFace,
 *     search: { label: "Search suppliers", placeholder: "Find…" },
 *     source: { kind: "paged", queryOf: supplierQueryOf,
 *               queryKey: supplierRegisterKey, fetchPage: fetchSupplierPage },
 *     empty: { icon: DeliveryTruck01Icon, words: suppliersEmptyWords },
 *     loadError: { title: "Suppliers could not be loaded",
 *                  recovery: "Check the connection and try again." },
 *   }}
 *   url={{ search, onChange: onSearchChange }}
 *   record={{ key: "supplier", layoutStorageKey: SUPPLIER_LAYOUT_STORAGE_KEY,
 *             fullPage: { open: (row) => navigateToSupplier(row.id) },
 *             render: (slot) => <SupplierSideSheet {...slotProps(slot)} /> }}
 *   newRecord={{ allowed: canAdd, label: "New supplier",
 *                saved: "Supplier saved." }}
 * />
 */
import type { ReactNode } from "react"

import { HeldByAddress } from "@/components/held-by-address"
import { LoadMoreRecords } from "@/components/load-more-records"
import { ErrorAlert, PermissionAlert } from "@/components/query-state"
import { RegisterEmpty } from "@/components/register-empty"
import { SectionTitle } from "@/components/workspace-heading"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"

import {
  DatabaseBoard,
  DatabaseBoardLane,
  type DatabaseFace,
} from "./database-layouts"
import type { DatabaseColumn, DatabaseOption } from "./database-model"
import { DatabaseRegister } from "./database-register"
import type { DatabaseTotals } from "./database-table"
import { WithRegisterProperties } from "./database-register-properties"
import { DatabaseToolbar } from "./database-toolbar"
import { useDatabaseCursorPages, useDatabasePages } from "./use-database-pages"
import {
  useDatabaseRegisterPage,
  type DatabaseCursorSource,
  type DatabaseRegisterPageOptions,
  type DatabaseServerSource,
} from "./use-database-register-page"
import type { DatabaseViews } from "./use-database-views"

type DatabaseRegisterPageProps<
  R,
  Q,
  S extends { q?: string; create?: boolean },
> = DatabaseRegisterPageOptions<R, Q, S> & {
  /** Extra sheets that are not the record (import, quick add). */
  children?: ReactNode
}

export function DatabaseRegisterPage<
  R,
  Q,
  S extends { q?: string; create?: boolean },
>(props: DatabaseRegisterPageProps<R, Q, S>) {
  // Views kept per key (a report kind): a new key starts that key's views.
  // The shop's own properties (`customProperties`) complete the definition.
  return (
    <WithRegisterProperties
      definition={props.definition}
      render={(definition, onValueRecords) => (
        <DatabaseRegisterPageBody
          key={definition.views.storageKey}
          {...props}
          definition={definition}
          onValueRecords={onValueRecords}
        />
      )}
    />
  )
}

function DatabaseRegisterPageBody<
  R,
  Q,
  S extends { q?: string; create?: boolean },
>({ children, ...options }: DatabaseRegisterPageProps<R, Q, S>) {
  const page = useDatabaseRegisterPage(options)
  const { record, newRecord, access } = options
  // The definition with the active view's own columns and words.
  const definition = page.definition
  const { views, view } = page

  if (!page.allowed) {
    return (
      <div className="flex flex-col gap-6">
        <WorkspaceToolbar
          titleBand
          title={definition.title}
          phoneTitle={definition.phoneTitle}
          titleIcon={definition.icon}
          onMorePrefetch={options.onMorePrefetch}
          view={options.titleBand?.view}
          actions={options.titleBand?.actions}
        />
        <PermissionAlert action={access?.action ?? "view this"} />
      </div>
    )
  }

  const words = page.emptyWords
  const empty = page.failure ? (
    <ErrorAlert
      error={page.failure.error}
      title={definition.loadError.title}
      onRetry={page.failure.retry}
      isRetrying={page.failure.retrying}
      recovery={definition.loadError.recovery}
    />
  ) : (
    <RegisterEmpty
      icon={definition.empty.icon}
      title={words.title}
      description={words.description}
      filtered={words.filtered}
      steps={words.steps}
      readOnly={words.readOnly}
      action={words.action}
      onClearFilters={page.clearFilters}
    />
  )
  const after = (
    <>
      {page.moreFailure ? (
        <ErrorAlert
          error={page.moreFailure.error}
          title={page.moreFailure.title}
          onRetry={page.more.load}
          isRetrying={page.more.pending}
        />
      ) : null}
      {options.footer}
      <LoadMoreRecords
        hasMore={page.more.hasMore && !page.moreFailure}
        pending={page.more.pending}
        onLoad={page.more.load}
      />
    </>
  )
  const newLabel = newRecord?.label ?? "New"
  const groups =
    (typeof definition.groups === "function"
      ? definition.groups(view)
      : definition.groups) ?? []
  const filters =
    (typeof definition.filters === "function"
      ? definition.filters(view)
      : definition.filters) ?? []
  const boardGroup =
    view.layout === "board"
      ? (groups.find((group) => group.id === view.group) ?? groups[0] ?? null)
      : null
  const source = definition.source
  const laneQuery = boardGroup ? page.lanes?.[boardGroup.id] : undefined
  const board =
    boardGroup && laneQuery && source.kind !== "client" ? (
      <DatabaseBoard
        group={boardGroup}
        label={`${page.label} by ${boardGroup.label.toLocaleLowerCase()}`}
        hint={definition.boardHint}
      >
        {boardGroup.options.map((option) => {
          const query = laneQuery(page.query, option)
          return query === null ? null : (
            <DatabaseServerLane
              key={option.value || "none"}
              source={source}
              query={query}
              pageSize={page.lanePageSize}
              option={option}
              views={views}
              columns={definition.columns}
              rowId={definition.rowId}
              face={definition.face}
              onOpen={page.openRow}
              peekId={page.peekId}
              noun={definition.noun}
              onNew={
                newRecord?.inLanes === false || page.newDisabled
                  ? undefined
                  : page.onNew
              }
              newLabel={newLabel}
            />
          )
        })}
      </DatabaseBoard>
    ) : undefined

  const heading = options.section ? (
    <SectionTitle size="sm">{definition.title}</SectionTitle>
  ) : (
    <WorkspaceToolbar
      title={definition.title}
      phoneTitle={definition.phoneTitle}
      titleIcon={definition.icon}
      titleBand
      moreLabel={definition.moreLabel}
      moreActions={[
        ...(options.moreLead ?? []),
        page.download,
        ...(options.moreActions ?? []),
      ]}
      onMorePrefetch={options.onMorePrefetch}
      view={options.titleBand?.view}
      chips={options.titleBand?.chips}
      primaryAction={options.titleBand?.primaryAction}
      actions={options.titleBand?.actions}
      filters={options.titleBand?.filters}
      bandSearch={
        options.bandSearch
          ? {
              value: page.search.value,
              onValueChange: page.search.onChange,
              label: definition.search.label,
              placeholder: definition.search.label,
              type: "search",
            }
          : undefined
      }
    />
  )
  // The server's totals, unless rules narrow the loaded rows only.
  const Totals = page.loadedOnly?.filters ? undefined : options.totals
  const statusTabs =
    typeof options.statusTabs === "function"
      ? options.statusTabs(view)
      : options.statusTabs
  const figures =
    typeof options.figures === "function"
      ? options.figures(view)
      : options.figures
  const register = (
    <>
      {heading}
      {options.banner}
      {page.keptFailure && !options.state ? (
        <ErrorAlert
          error={page.keptFailure.error}
          title={page.keptFailure.title}
          onRetry={page.keptFailure.retry}
          isRetrying={page.keptFailure.retrying}
        />
      ) : null}
      {options.state ?? (
        <>
          <DatabaseToolbar
            views={views}
            nesting={Boolean(page.tree || page.detail)}
            columns={definition.columns}
            filters={filters}
            groups={groups}
            layouts={definition.layouts}
            search={{
              value: page.search.value,
              onChange: page.search.onChange,
              label: definition.search.label,
              placeholder: definition.search.placeholder,
              scan: definition.search.scan,
              onScan: definition.search.onScan,
            }}
            onNew={page.onNew}
            newLabel="New"
            newDisabled={Boolean(page.newDisabled)}
            actions={options.toolbarActions}
            rows={page.rows}
            loadedOnly={page.loadedOnly}
            pin={page.viewPin}
            statusTabs={statusTabs}
            hideSearch={Boolean(options.bandSearch) && !options.section}
          />
          {page.newDisabled ? (
            <p className="text-sm text-muted-foreground">
              {page.newDisabled.reason}
            </p>
          ) : null}
          {record?.notShown ? (
            <p className="text-sm text-muted-foreground">
              {record.notShownWords ?? "The open record is not in this view."}
            </p>
          ) : null}
          {figures}
          {options.notice}
          {Totals ? (
            <Totals query={page.query} rows={page.rows} total={page.total}>
              {(totals) => body(totals ?? undefined)}
            </Totals>
          ) : (
            body(undefined)
          )}
        </>
      )}
    </>
  )
  function body(totals: DatabaseTotals | undefined) {
    return (
      <DatabaseRegister
        label={page.label}
        noun={definition.noun}
        views={views}
        columns={definition.columns}
        filters={filters}
        groups={groups}
        rows={page.rows}
        rowId={definition.rowId}
        rowLabel={definition.rowLabel}
        face={definition.face}
        rowMuted={definition.rowMuted}
        tree={page.tree}
        detail={page.detail}
        peekId={page.peekId}
        onOpen={page.openRow}
        reorderable={definition.reorderable}
        addProperty={definition.addProperty}
        onNew={page.newDisabled ? undefined : page.onNew}
        newLabel={newLabel}
        boardHint={definition.boardHint}
        loading={page.loading}
        pending={page.pending}
        selectionActions={options.selectionActions}
        empty={empty}
        after={after}
        // Another page can load: footer sums cover the loaded rows only.
        partial={page.more.hasMore}
        board={board}
        rowNumbers={options.rowNumbers}
        totals={totals}
        section={options.section}
      />
    )
  }
  const pinned = options.url?.pin
  const shownRecord = record ? (
    // The open record, the new record's form and the register itself (its
    // pinned keys) all leave with their address value.
    <HeldByAddress
      keys={[
        record.key,
        newRecord?.key,
        ...(pinned ? Object.keys(pinned) : []),
      ]}
    >
      {record.render(page.slot)}
    </HeldByAddress>
  ) : null

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {page.pageOpen ? shownRecord : null}
      {page.pageOpen ? (
        <div hidden className="flex min-w-0 flex-col gap-4">
          {register}
        </div>
      ) : (
        register
      )}
      {page.pageOpen ? null : shownRecord}
      {children}
    </div>
  )
}

type DatabaseLaneProps<R, Q> = {
  query: Q
  pageSize: number
  option: DatabaseOption
  noun: readonly [string, string]
  views: DatabaseViews
  columns: readonly DatabaseColumn<R>[]
  rowId: (row: R) => string
  face: (row: R) => DatabaseFace
  onOpen?: (row: R) => void
  peekId?: string | null
  onNew?: () => void
  newLabel?: string
}

/** One board lane that loads its own server pages (by offset or cursor). */
function DatabaseServerLane<R, Q>({
  source,
  ...lane
}: DatabaseLaneProps<R, Q> & {
  source: DatabaseServerSource<R, Q> | DatabaseCursorSource<R, Q>
}) {
  return source.kind === "cursor" ? (
    <DatabaseCursorLane source={source} {...lane} />
  ) : (
    <DatabaseOffsetLane source={source} {...lane} />
  )
}

function DatabaseOffsetLane<R, Q>({
  source,
  query,
  pageSize,
  option,
  noun,
  ...lane
}: DatabaseLaneProps<R, Q> & { source: DatabaseServerSource<R, Q> }) {
  const { pages, rows, total, hasMore } = useDatabasePages<R>({
    queryKey: source.queryKey(query, pageSize),
    rowId: lane.rowId,
    enabled: source.enabled !== false,
    fetchPage: (offset, signal) =>
      source.fetchPage(query, offset, pageSize, signal),
  })
  return (
    <DatabaseBoardLane
      option={option}
      rows={rows}
      count={total}
      empty={
        pages.isError
          ? "Could not load"
          : (source.laneEmpty?.(option) ?? `No ${noun[1]}`)
      }
      footer={
        <LoadMoreRecords
          hasMore={hasMore}
          pending={pages.isFetchingNextPage}
          onLoad={() => void pages.fetchNextPage()}
        />
      }
      {...lane}
    />
  )
}

/** A cursor lane: its own pages with Load more; the count is what loaded. */
function DatabaseCursorLane<R, Q>({
  source,
  query,
  pageSize,
  option,
  noun,
  ...lane
}: DatabaseLaneProps<R, Q> & { source: DatabaseCursorSource<R, Q> }) {
  const { pages, rows, total, hasMore } = useDatabaseCursorPages<R>({
    queryKey: source.queryKey(query, pageSize),
    rowId: lane.rowId,
    enabled: source.enabled !== false,
    retry: source.retry,
    fetchPage: (cursor, signal) =>
      source.fetchPage(query, cursor, pageSize, signal),
  })
  return (
    <DatabaseBoardLane
      option={option}
      rows={rows}
      count={total}
      empty={
        pages.isError
          ? "Could not load"
          : (source.laneEmpty?.(option) ?? `No ${noun[1]}`)
      }
      footer={
        <LoadMoreRecords
          hasMore={hasMore}
          pending={pages.isFetchingNextPage}
          onLoad={() => void pages.fetchNextPage()}
        />
      }
      {...lane}
    />
  )
}

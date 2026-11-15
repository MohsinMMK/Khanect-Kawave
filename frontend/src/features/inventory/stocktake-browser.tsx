import { useMemo, useState, type ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowRight01Icon,
  CheckListIcon,
  MoreHorizontalIcon,
  Package01Icon,
  Task01Icon,
} from "@hugeicons/core-free-icons"

import {
  DatabasePageTitle,
  DatabasePeek,
  DatabaseProperties,
} from "@/components/database/database-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import type { DatabaseViews } from "@/components/database/use-database-views"
import { IconTile } from "@/components/icon-tile"
import { QueryGate } from "@/components/query-state"
import { RecordPage, RecordPageSection } from "@/components/record-page"
import {
  ActionChipLabel,
  RecordActionChips,
  SheetLayoutMenu,
  SheetLayoutMenuItems,
  type RecordActionDefinition,
} from "@/components/record-sheet-parts"
import {
  ACTION_PICKER_WORDS,
  type SheetLayout,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import { SearchField } from "@/components/search-field"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { Progress } from "@/components/ui/progress"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DatabaseBarButton, DatabasePageBody } from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { SectionTitle } from "@/components/workspace-heading"
import { useIsMobile } from "@/hooks/use-mobile"
import { displayQuantity } from "@/lib/money"
import type { StocktakeSession, StocktakeSummary } from "@/lib/types"
import { stocktakeColumns } from "./stocktake-database"
import { stocktakeName } from "./stocktake-register-model"
import { isStocktakeApproved, stocktakeSummaryOf } from "./stocktake-state"

/**
 * One stock count over the register: the shared database peek (DESIGN.md
 * "Database views") with the count's name, the register's columns as
 * properties, how far counting got and every line to review. Counting and
 * applying happen in the count itself (Continue counting), never in this
 * peek: counting is a draft editor with its own saves, refresh and
 * approval, and an applied count is a posted stock record, so nothing
 * here edits.
 */

function isZeroDecimal(value: string) {
  let text = value.trim()
  if (text.startsWith("+") || text.startsWith("-")) text = text.slice(1)
  if (!text) return true
  const [whole = "", fraction = ""] = text.split(".")
  // Exact decimal-string check; never float arithmetic.
  return whole.replace(/^0+/, "") === "" && fraction.replace(/0+$/, "") === ""
}

function hasVariance(value: string | null) {
  if (value === null) return false
  if (value.trim() === "") return false
  return !isZeroDecimal(value)
}

type CountLineFilter = "all" | "uncounted" | "variance"

function LineReview({
  session,
  deviceLabel,
  capped = true,
}: {
  session: StocktakeSession
  deviceLabel: (deviceId: string) => string
  /** The drawer scrolls a long list in place; the full page lets it run. */
  capped?: boolean
}) {
  // Mounted with key={session.id}, so switching sessions resets
  // search and filter without effects.
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<CountLineFilter>("all")

  const totalLines = session.lines.length
  const countedTotal = session.lines.filter(
    (line) => line.counted_quantity !== null
  ).length
  const normalized = query.trim().toLowerCase()
  const filtered = session.lines.filter((line) => {
    if (filter === "uncounted" && line.counted_quantity !== null) return false
    if (filter === "variance" && !hasVariance(line.variance_quantity))
      return false
    if (!normalized) return true
    // device_id is an internal UUID, never a searchable identifier.
    return [line.product_name, line.variant_name, line.sku].some((fact) =>
      fact.toLowerCase().includes(normalized)
    )
  })
  const clearReview = () => {
    setQuery("")
    setFilter("all")
  }

  return (
    <section aria-label="Review lines" className="min-w-0">
      <div className="flex items-center justify-between gap-2 border-b pb-2">
        <SectionTitle level={3} size="sm">
          Review lines
        </SectionTitle>
      </div>
      <div className="flex min-w-0 flex-col gap-2 pt-3">
        <SearchField
          aria-label="Search count lines"
          placeholder="Search name or item code"
          value={query}
          onValueChange={setQuery}
        />
        <Tabs
          value={filter}
          onValueChange={(value) => setFilter(value as CountLineFilter)}
        >
          <TabsList aria-label="Filter count lines" variant="scroll">
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="uncounted">Not counted</TabsTrigger>
            <TabsTrigger value="variance">Difference</TabsTrigger>
          </TabsList>
        </Tabs>
        <p role="status" className="text-xs text-muted-foreground tabular-nums">
          <bdi dir="ltr">
            Showing {filtered.length} of {totalLines} lines · {countedTotal} of{" "}
            {totalLines} counted
          </bdi>
        </p>
      </div>
      {totalLines === 0 ? (
        <p className="py-4 text-xs text-muted-foreground">
          Nothing to count here. No expected items to review.
        </p>
      ) : filtered.length === 0 ? (
        <Empty variant="compact" kind="no-results">
          <EmptyHeader>
            <EmptyTitle>No matching lines</EmptyTitle>
            <EmptyDescription>
              Try another name or item code, or clear the search and filters.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button type="button" variant="outline" onClick={clearReview}>
              Clear search and filters
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <ul
          className={capped ? "max-h-64 divide-y overflow-y-auto" : "divide-y"}
        >
          {filtered.map((line) => (
            <li key={line.id} className="flex items-start gap-3 py-3">
              <IconTile size="sm">
                <HugeiconsIcon
                  icon={Package01Icon}
                  size={18}
                  strokeWidth={1.7}
                  aria-hidden="true"
                />
              </IconTile>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium break-words" dir="auto">
                  {line.product_name}
                  {line.variant_name !== line.product_name
                    ? ` · ${line.variant_name}`
                    : ""}
                </p>
                <p
                  className="mt-0.5 text-xs break-all text-muted-foreground"
                  dir="auto"
                >
                  {line.sku}
                </p>
                {line.device_id ? (
                  // Distinguishes units of one device-tracked item by its
                  // IMEI or serial number (display only; never the record id).
                  <p className="mt-0.5 text-xs break-all text-muted-foreground">
                    <bdi dir="ltr">{deviceLabel(line.device_id)}</bdi>
                  </p>
                ) : null}
                <dl className="mt-1 grid gap-1 text-xs tabular-nums">
                  <div className="flex flex-wrap gap-x-1">
                    <dt className="text-muted-foreground">
                      <bdi dir="ltr">Counted:</bdi>
                    </dt>
                    <dd className="font-medium break-all">
                      <bdi dir="ltr">
                        {line.counted_quantity === null
                          ? "Not counted"
                          : displayQuantity(line.counted_quantity)}
                      </bdi>
                    </dd>
                  </div>
                  <div className="flex flex-wrap gap-x-1">
                    <dt className="text-muted-foreground">
                      <bdi dir="ltr">Should be:</bdi>
                    </dt>
                    <dd className="font-medium break-all">
                      <bdi dir="ltr">
                        {displayQuantity(line.expected_quantity)}
                      </bdi>
                    </dd>
                  </div>
                  <div className="flex flex-wrap gap-x-1">
                    <dt className="text-muted-foreground">
                      <bdi dir="ltr">Difference:</bdi>
                    </dt>
                    <dd className="font-medium break-all">
                      <bdi dir="ltr">
                        {line.variance_quantity === null
                          ? "—"
                          : displayQuantity(line.variance_quantity)}
                      </bdi>
                    </dd>
                  </div>
                </dl>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

type StocktakeAction = "continue"
const STOCKTAKE_ACTIONS: readonly RecordActionDefinition<StocktakeAction>[] = [
  {
    value: "continue",
    label: "Continue counting",
    description: "Open the count to enter or check counted quantities.",
    icon: ArrowRight01Icon,
  },
]
const DEFAULT_STOCKTAKE_ACTIONS: readonly StocktakeAction[] = ["continue"]
const ACTIONS_STORAGE_KEY = "kawave.stocktakes.sheet-actions"

/** How far counting got, and the notice for an out-of-date count. */
function StocktakeProgress({ session }: { session: StocktakeSession }) {
  const countedLines = session.lines.filter(
    (line) => line.counted_quantity !== null
  ).length
  const totalLines = session.lines.length
  const countedPercent = totalLines
    ? Math.round((countedLines / totalLines) * 100)
    : 0

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {totalLines > 0 ? (
        <Progress value={countedPercent} aria-label="Counted lines" />
      ) : null}

      {/* The Status property names the state; only an out-of-date count
          needs action. The server never marks an applied or cancelled
          count stale. */}
      {session.stale ? (
        <Alert variant="destructive">
          <AlertDescription>
            Stock changed after the count started. Refresh the count and count
            again before applying.
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  )
}

export const STOCKTAKE_LAYOUT_STORAGE_KEY = "kawave.stocktakes.sheet-layout"

/**
 * The stock count's record peek. `summary` names the peek while its
 * details load; `onContinue` opens the count for counting (or, once
 * applied or for someone who can't count, for viewing). With
 * `presentation="page"` (the viewer chose Full page) the count fills the
 * page in place of the register: its page on the left, the lines to
 * review on the right.
 */
export function StocktakeSheet({
  views,
  open,
  onClose,
  summary,
  session,
  pending,
  error,
  onRetry,
  onContinue,
  canCount = true,
  deviceLabel = () => "Device",
  sheetLayout,
  presentation = "drawer",
  onBack,
  ids,
  onSwitch,
}: {
  /** The register's views: the page lists the open view's properties. */
  views: DatabaseViews
  open: boolean
  onClose: () => void
  summary: StocktakeSummary | null
  session: StocktakeSession | null
  pending: boolean
  error: unknown
  onRetry: () => void
  onContinue: () => void
  /** False for someone who can only read counts: the chip says View. */
  canCount?: boolean
  /** Names a counted device by IMEI or serial number, never its record id. */
  deviceLabel?: (deviceId: string) => string
  /** The viewer's Drawer or Full page choice, held by the register. */
  sheetLayout?: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; closes the count when left out. */
  onBack?: () => void
  /** The rows the register's view shows, for previous and next. */
  ids?: readonly string[]
  onSwitch?: (stocktakeId: string) => void
}) {
  // The loaded count is the latest copy; the list's row names the peek
  // while it loads.
  const record = session ? stocktakeSummaryOf(session) : summary
  const posted = record ? isStocktakeApproved(record) : false
  const page = presentation === "page"
  const exit = useDatabasePeekExit(open && !page)
  const continueLabel =
    posted || !canCount ? "View stock count" : "Continue counting"
  const chips = (rows: boolean) =>
    record ? (
      <RecordActionChips
        label="Stock count actions"
        actions={STOCKTAKE_ACTIONS}
        defaults={DEFAULT_STOCKTAKE_ACTIONS}
        storageKey={ACTIONS_STORAGE_KEY}
        words={ACTION_PICKER_WORDS}
        rows={rows}
        chip={() => (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label={continueLabel}
            disabled={!session}
            onClick={onContinue}
          >
            <ActionChipLabel icon={ArrowRight01Icon} label={continueLabel} />
          </Button>
        )}
      />
    ) : undefined
  const actions =
    record && sheetLayout ? (
      <StocktakeActionsMenu
        place={page ? "page" : "peek"}
        name={stocktakeName(record)}
        layout={page ? "page" : sheetLayout.layout}
        showLayout={sheetLayout.showMenu}
        onLayoutChange={sheetLayout.setLayout}
      />
    ) : undefined
  // Details and lines show once the count loads; until then the shared
  // loading block, or the error with Try again.
  const ready = !error && !pending && session !== null
  const gate = (children: ReactNode) => (
    <QueryGate
      isPending={!error && !ready}
      error={error}
      onRetry={onRetry}
      errorTitle="Could not load stock count details"
    >
      {children}
    </QueryGate>
  )

  if (page)
    return (
      <RecordPage
        label="Stock count"
        onBack={onBack ?? onClose}
        headerActions={actions}
        aside={
          ready ? (
            <RecordPageSection icon={CheckListIcon} label="Lines">
              <LineReview
                key={session.id}
                session={session}
                deviceLabel={deviceLabel}
                capped={false}
              />
            </RecordPageSection>
          ) : undefined
        }
      >
        <DatabasePageBody>
          {record ? (
            <>
              {/* The page title names the count; the heading is for screen
                  readers. */}
              <h1 className="sr-only">{stocktakeName(record)}</h1>
              <StocktakePage
                views={views}
                key={record.id}
                row={record}
                chips={chips(true)}
              >
                {gate(session ? <StocktakeProgress session={session} /> : null)}
              </StocktakePage>
            </>
          ) : (
            gate(null)
          )}
        </DatabasePageBody>
      </RecordPage>
    )

  if (!exit.shown || !open) return null
  return (
    <DatabasePeek
      label={`${record ? stocktakeName(record) : "Stock count"}, stock count page`}
      noun="stock count"
      ids={ids}
      currentId={record?.id ?? ""}
      onSwitch={onSwitch}
      onClose={onClose}
      closing={exit.closing}
      editedAt={record?.updated_at}
      actions={actions}
    >
      {record ? (
        <StocktakePage
          views={views}
          key={record.id}
          row={record}
          chips={chips(false)}
        >
          {gate(
            session ? (
              <div className="flex min-w-0 flex-col gap-6">
                <StocktakeProgress session={session} />
                <LineReview
                  key={session.id}
                  session={session}
                  deviceLabel={deviceLabel}
                />
              </div>
            ) : null
          )}
        </StocktakePage>
      ) : (
        gate(null)
      )}
    </DatabasePeek>
  )
}

/**
 * The count's page, like a Notion database page: its tile and name (read
 * only: the note was typed when the count started), the one-tap action,
 * the register's columns as properties, then what the count adds.
 */
function StocktakePage({
  views,
  row,
  chips,
  children,
}: {
  /** The register's views: the page lists the open view's properties. */
  views: DatabaseViews
  row: StocktakeSummary
  chips: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-4">
        <DatabasePageTitle
          leading={
            <IconTile size="hero">
              <HugeiconsIcon icon={Task01Icon} aria-hidden="true" />
            </IconTile>
          }
          value={stocktakeName(row)}
          label="Count name"
        />
        <div className="ps-6">{chips}</div>
        <StocktakeProperties views={views} row={row} />
      </div>
      {children}
    </div>
  )
}

/**
 * The register's columns as the page's properties, in the open view's
 * order and names: hiding, renaming or moving one here changes the table
 * too. Every value only shows.
 */
function StocktakeProperties({
  row,
  views,
}: {
  row: StocktakeSummary
  views: DatabaseViews
}) {
  const columns = useMemo(() => stocktakeColumns(), [])
  return (
    <DatabaseProperties
      row={row}
      columns={columns}
      views={views}
      label="Stock count properties"
      idPrefix={`stocktake-${row.id}`}
    />
  )
}

/**
 * The ⋯ menu of a count's page, the same in the side peek and on the full
 * page: how the count opens (Drawer or Full page). Nothing else is offered
 * here; counting and applying are the count's own.
 */
function StocktakeActionsMenu({
  name,
  place,
  layout,
  showLayout,
  onLayoutChange,
}: {
  name: string
  /** The peek's band or the full page's header. */
  place: "peek" | "page"
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
}) {
  const isMobile = useIsMobile()
  if (!showLayout) return null
  if (place === "page" && !isMobile)
    return <SheetLayoutMenu layout={layout} onLayoutChange={onLayoutChange} />
  const label = `More for ${name}`
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          place === "peek" ? (
            <DatabaseBarButton aria-label={label} />
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={label}
            />
          )
        }
      >
        <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <SheetLayoutMenuItems layout={layout} onLayoutChange={onLayoutChange} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

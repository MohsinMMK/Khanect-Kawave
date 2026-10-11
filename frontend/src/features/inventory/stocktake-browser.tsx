import { useState } from "react"
import { RecordPanel } from "@/components/ui/record-panel"
import { Badge } from "@/components/ui/badge"
import { SearchField } from "@/components/search-field"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { ArrowRight01Icon, Package01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { ErrorAlert } from "@/components/query-state"
import { ReadOnlyDetailDrawer } from "@/components/read-only-detail-drawer"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Progress } from "@/components/ui/progress"
import type { StocktakeSession, StocktakeSummary } from "@/lib/types"
import { cn } from "@/lib/utils"
import { displayQuantity } from "@/features/sales-documents/display-quantity"
import { formatOccurredAt } from "./stock-movement-display"
import { isStocktakeApproved, sessionLocation } from "./stocktake-state"

/** Stock count times in Qatar time, like the rest of the shop screens. */
function formatQatarTime(value: string) {
  return `${formatOccurredAt(value)} (Qatar time)`
}

function sessionState(session: StocktakeSummary | StocktakeSession) {
  if (isStocktakeApproved(session)) return "Applied"
  if (session.stale) return "Out of date"
  return session.status === "draft" ? "Draft" : session.status
}

function StateBadge({
  session,
}: {
  session: StocktakeSummary | StocktakeSession
}) {
  const state = sessionState(session)
  return (
    <Badge
      variant={
        state === "Out of date"
          ? "destructive"
          : state === "Applied"
            ? "outline"
            : "secondary"
      }
    >
      {state}
    </Badge>
  )
}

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
}: {
  session: StocktakeSession
  deviceLabel: (deviceId: string) => string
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
    <div className="mt-5">
      <div className="flex items-center justify-between gap-2 border-b pb-2">
        <h4 className="font-heading text-sm font-semibold">Review lines</h4>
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
          <TabsList
            aria-label="Filter count lines"
            variant="scroll-filter"
            className="w-full max-w-full justify-start overflow-x-auto"
          >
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
        <div className="flex flex-col items-start gap-2 py-4">
          <p className="text-xs font-medium">No matching lines</p>
          <p className="text-xs text-muted-foreground">
            Try another name or item code, or clear the search and filters.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11"
            onClick={clearReview}
          >
            Clear search and filters
          </Button>
        </div>
      ) : (
        <ul className="max-h-64 divide-y overflow-y-auto">
          {filtered.map((line) => (
            <li key={line.id} className="flex items-start gap-3 py-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <HugeiconsIcon
                  icon={Package01Icon}
                  size={18}
                  strokeWidth={1.7}
                  aria-hidden="true"
                />
              </span>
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
                <dl className="mt-1 grid gap-0.5 text-xs tabular-nums">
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
    </div>
  )
}

function SessionPreview({
  session,
  pending,
  error,
  onRetry,
  onContinue,
  deviceLabel,
}: {
  session: StocktakeSession | null
  pending: boolean
  error: unknown
  onRetry: () => void
  onContinue: () => void
  deviceLabel: (deviceId: string) => string
}) {
  if (error) {
    return (
      <div className="p-4">
        <ErrorAlert
          error={error}
          title="Could not load stock count details"
          onRetry={onRetry}
        />
      </div>
    )
  }

  if (pending || !session) {
    return (
      <div className="flex min-h-48 items-center justify-center p-5 text-sm text-muted-foreground">
        Loading stock count details…
      </div>
    )
  }

  const countedLines = session.lines.filter(
    (line) => line.counted_quantity !== null
  )
  const totalLines = session.lines.length
  const countedPercent = totalLines
    ? Math.round((countedLines.length / totalLines) * 100)
    : 0
  const posted = isStocktakeApproved(session)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 text-sm">
        <div className="flex items-start gap-3 border-b pb-4">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <HugeiconsIcon
              icon={Package01Icon}
              size={20}
              strokeWidth={1.7}
              aria-hidden="true"
            />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-heading text-base font-semibold break-words">
                {session.note || "Stock count"}
              </h3>
              <StateBadge session={session} />
            </div>
            <p className="mt-1 text-xs text-muted-foreground" dir="auto">
              Stock count at {sessionLocation(session)}
            </p>
          </div>
        </div>

        <dl className="divide-y text-sm">
          <div className="flex justify-between gap-4 py-2.5">
            <dt className="text-muted-foreground">Location</dt>
            <dd className="text-end font-medium" dir="auto">
              {sessionLocation(session)}
            </dd>
          </div>
          <div className="flex justify-between gap-4 py-2.5">
            <dt className="text-muted-foreground">Count started</dt>
            <dd className="text-end font-medium tabular-nums" dir="ltr">
              {formatQatarTime(session.snapshot_at)}
            </dd>
          </div>
          <div className="flex justify-between gap-4 py-2.5">
            <dt className="text-muted-foreground">Updated</dt>
            <dd className="text-end font-medium tabular-nums" dir="ltr">
              {formatQatarTime(session.updated_at)}
            </dd>
          </div>
        </dl>

        <div className="border-t py-4">
          <div className="flex justify-between gap-2 text-sm">
            <span className="text-muted-foreground">Counted</span>
            <span className="font-medium tabular-nums">
              <bdi dir="ltr">
                {countedLines.length} / {totalLines} lines
              </bdi>
            </span>
          </div>
          {totalLines > 0 ? (
            <Progress
              value={countedPercent}
              aria-label="Counted lines"
              className="mt-2 [&_[data-slot=progress-track]]:h-1.5"
            />
          ) : null}
        </div>

        <Alert variant={session.stale && !posted ? "destructive" : "default"}>
          <AlertDescription>
            {" "}
            {posted
              ? "Applied. This stock count can no longer be changed."
              : session.stale
                ? "Stock changed after the count started. Refresh the count and count again before applying."
                : "This is a draft. Saving counts does not change stock; only the owner applying the count does."}
          </AlertDescription>
        </Alert>

        <LineReview
          key={session.id}
          session={session}
          deviceLabel={deviceLabel}
        />
      </div>
      <div className="shrink-0 border-t bg-background p-4">
        <Button
          type="button"
          className="w-full justify-between"
          onClick={onContinue}
        >
          {posted ? "View stock count" : "Continue counting"}
          <HugeiconsIcon
            icon={ArrowRight01Icon}
            size={16}
            strokeWidth={1.7}
            className="rtl:rotate-180"
            aria-hidden="true"
          />
        </Button>
      </div>
    </div>
  )
}

export function StocktakeBrowser({
  sessions,
  selectedId,
  selectedSession,
  detailPending,
  detailError,
  onRetryDetail,
  onSelect,
  onOpen,
  onContinue,
  mobileDrawerOpen,
  onMobileDrawerOpenChange,
  editorOpen,
  wide,
  deviceLabel = () => "Device",
}: {
  sessions: StocktakeSummary[]
  selectedId: string | null
  selectedSession: StocktakeSession | null
  detailPending: boolean
  detailError: unknown
  onRetryDetail: () => void
  onSelect: (id: string) => void
  onOpen: (id: string) => void
  onContinue: () => void
  mobileDrawerOpen: boolean
  onMobileDrawerOpenChange: (open: boolean) => void
  editorOpen: boolean
  wide: boolean
  /** Names a counted device by IMEI or serial number, never its record id. */
  deviceLabel?: (deviceId: string) => string
}) {
  if (sessions.length === 0) {
    return (
      <Empty kind="nothing-yet" className="min-h-64">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <HugeiconsIcon icon={Package01Icon} aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>No stock counts yet</EmptyTitle>
          <EmptyDescription>
            Start a stock count, then record what you count.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  return (
    <div
      className={cn(
        "grid min-w-0 items-start gap-4",
        wide && "xl:grid-cols-[minmax(0,1fr)_20rem]"
      )}
    >
      <section
        aria-label="Stock counts"
        className="min-w-0 rounded-xl bg-transparent xl:overflow-hidden xl:border xl:bg-background"
      >
        <div className="hidden grid-cols-[minmax(0,2fr)_minmax(5rem,1fr)_4.5rem_5.5rem_10rem] gap-3 border-b px-4 py-3 text-xs font-medium text-muted-foreground xl:grid">
          <span>Count</span>
          <span>Location</span>
          <span>State</span>
          <span>Counted</span>
          <span>Updated</span>
        </div>
        <div className="flex flex-col gap-2 xl:gap-0 xl:divide-y">
          {sessions.map((row) => {
            const selected = row.id === selectedId
            const rowName = row.note || "Stock count"
            return (
              <div
                key={row.id}
                className={cn(
                  "relative min-w-0 rounded-xl border border-border bg-background px-4 py-3 transition-colors hover:bg-muted/40 xl:rounded-none xl:border-x-0 xl:border-y-0",
                  selected &&
                    "border-primary bg-primary/5 hover:bg-primary/8 xl:inset-ring-1 xl:inset-ring-primary/40"
                )}
              >
                <button
                  type="button"
                  className="absolute inset-0 z-10 focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none focus-visible:ring-inset"
                  aria-label={`View stock count details for ${rowName}`}
                  aria-pressed={selected}
                  onClick={() => onSelect(row.id)}
                />
                <div className="flex min-w-0 flex-col gap-3 xl:grid xl:grid-cols-[minmax(0,2fr)_minmax(5rem,1fr)_4.5rem_5.5rem_10rem] xl:items-center xl:gap-3">
                  <div className="flex min-w-0 items-start gap-3 pe-6 xl:col-start-1 xl:pe-0">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                      <HugeiconsIcon
                        icon={Package01Icon}
                        size={18}
                        strokeWidth={1.7}
                        aria-hidden="true"
                      />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium break-words" dir="auto">
                        {rowName}
                      </p>
                      <p
                        className="mt-0.5 text-xs break-words text-muted-foreground xl:hidden"
                        dir="auto"
                      >
                        {sessionLocation(row)}
                      </p>
                    </div>
                  </div>
                  <p
                    className="hidden truncate text-xs text-muted-foreground xl:block"
                    dir="auto"
                  >
                    {sessionLocation(row)}
                  </p>
                  <div className="hidden xl:block">
                    <StateBadge session={row} />
                  </div>
                  <p className="hidden text-xs font-medium tabular-nums xl:block">
                    {row.counted_lines} counted
                  </p>
                  <div className="hidden items-center justify-end gap-2 xl:flex">
                    <time
                      dateTime={row.updated_at}
                      className="text-end text-xs leading-snug text-muted-foreground tabular-nums"
                      dir="ltr"
                    >
                      {formatQatarTime(row.updated_at)}
                    </time>
                    <Button
                      type="button"
                      variant={selected && editorOpen ? "default" : "outline"}
                      size="xs"
                      className="relative z-20"
                      onClick={() => onOpen(row.id)}
                    >
                      {selected && editorOpen ? "Selected" : "Open"}
                    </Button>
                  </div>
                  <div className="flex min-w-0 items-center gap-2 xl:hidden">
                    <StateBadge session={row} />
                    <span className="shrink-0 text-xs font-medium tabular-nums">
                      {row.counted_lines} counted
                    </span>
                    <time
                      dateTime={row.updated_at}
                      className="ms-auto min-w-0 text-end text-xs leading-snug text-muted-foreground tabular-nums"
                      dir="ltr"
                    >
                      {formatQatarTime(row.updated_at)}
                    </time>
                  </div>
                  <HugeiconsIcon
                    icon={ArrowRight01Icon}
                    size={16}
                    strokeWidth={1.7}
                    className="absolute end-4 top-4 shrink-0 text-muted-foreground xl:hidden rtl:rotate-180"
                    aria-hidden="true"
                  />
                </div>
              </div>
            )
          })}
        </div>
      </section>

      {wide ? (
        <RecordPanel
          aria-label="Selected stock count details"
          render={<aside />}
          className="flex h-[48rem] min-w-0 flex-col"
        >
          <div className="shrink-0 border-b px-4 py-4">
            <h2 className="font-heading text-lg font-semibold">
              Stock count details
            </h2>
          </div>
          <SessionPreview
            session={selectedSession}
            pending={detailPending}
            error={detailError}
            onRetry={onRetryDetail}
            onContinue={onContinue}
            deviceLabel={deviceLabel}
          />
        </RecordPanel>
      ) : (
        <ReadOnlyDetailDrawer
          open={mobileDrawerOpen}
          onOpenChange={onMobileDrawerOpenChange}
          title="Stock count details"
          description="Selected stock count and its progress."
          closeLabel="Close stock count details"
          height="standard"
        >
          <SessionPreview
            session={selectedSession}
            pending={detailPending}
            error={detailError}
            onRetry={onRetryDetail}
            onContinue={onContinue}
            deviceLabel={deviceLabel}
          />
        </ReadOnlyDetailDrawer>
      )}
    </div>
  )
}

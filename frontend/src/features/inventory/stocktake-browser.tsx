import { useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowRight01Icon,
  Calendar03Icon,
  CheckListIcon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Location01Icon,
  Package01Icon,
  Task01Icon,
} from "@hugeicons/core-free-icons"

import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { ErrorAlert } from "@/components/query-state"
import {
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  ActionChipLabel,
  RecordActionChips,
} from "@/components/record-sheet-parts"
import { ACTION_PICKER_WORDS } from "@/components/record-sheet-model"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import { SearchField } from "@/components/search-field"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { SectionTitle } from "@/components/workspace-heading"
import { displayQuantity } from "@/features/sales-documents/display-quantity"
import type { StocktakeSession, StocktakeSummary } from "@/lib/types"
import { formatOccurredAt } from "./stock-movement-display"
import { StocktakeStatus } from "./stocktake-register"
import { stocktakeName } from "./stocktake-register-model"
import { isStocktakeApproved, sessionLocation } from "./stocktake-state"

/**
 * One stock count over the register: where and when it was counted, how
 * far counting got and every line to review. Counting and applying happen
 * in the count itself (Continue counting), never in this sheet.
 */

/** Stock count times in Qatar time, like the rest of the shop screens. */
function formatQatarTime(value: string) {
  return `${formatOccurredAt(value)} (Qatar time)`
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
const STOCKTAKE_ACTIONS: readonly RegisterViewDefinition<StocktakeAction>[] = [
  {
    value: "continue",
    label: "Continue counting",
    description: "Open the count to enter or check counted quantities.",
    icon: ArrowRight01Icon,
  },
]
const DEFAULT_STOCKTAKE_ACTIONS: readonly StocktakeAction[] = ["continue"]
const ACTIONS_STORAGE_KEY = "kawave.stocktakes.sheet-actions"

function StocktakeDetails({
  session,
  deviceLabel,
}: {
  session: StocktakeSession
  deviceLabel: (deviceId: string) => string
}) {
  const countedLines = session.lines.filter(
    (line) => line.counted_quantity !== null
  ).length
  const totalLines = session.lines.length
  const countedPercent = totalLines
    ? Math.round((countedLines / totalLines) * 100)
    : 0
  const posted = isStocktakeApproved(session)

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <RecordSections>
        <RecordSection title="Details">
          <RecordRow icon={Location01Icon} label="Location">
            <bdi>{sessionLocation(session)}</bdi>
          </RecordRow>
          <RecordRow icon={CheckmarkCircle02Icon} label="Status">
            <StocktakeStatus session={session} />
          </RecordRow>
          <RecordRow icon={Calendar03Icon} label="Count started">
            <bdi dir="ltr">{formatQatarTime(session.snapshot_at)}</bdi>
          </RecordRow>
          <RecordRow icon={Clock01Icon} label="Updated">
            <bdi dir="ltr">{formatQatarTime(session.updated_at)}</bdi>
          </RecordRow>
          <RecordRow icon={CheckListIcon} label="Counted">
            <span className="flex min-w-0 flex-col gap-2">
              <span className="tabular-nums">
                <bdi dir="ltr">
                  {countedLines} / {totalLines} lines
                </bdi>
              </span>
              {totalLines > 0 ? (
                <Progress value={countedPercent} aria-label="Counted lines" />
              ) : null}
            </span>
          </RecordRow>
        </RecordSection>
      </RecordSections>

      <Alert variant={session.stale && !posted ? "destructive" : "default"}>
        <AlertDescription>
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
  )
}

/**
 * The stock count's record sheet. `summary` names the sheet while its
 * details load; `onContinue` opens the count for counting (or, once
 * applied or for someone who can't count, for viewing).
 */
export function StocktakeSheet({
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
}: {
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
}) {
  const record = session ?? summary
  const posted = record ? isStocktakeApproved(record) : false
  const continueLabel =
    posted || !canCount ? "View stock count" : "Continue counting"
  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={record ? stocktakeName(record) : "Stock count"}
      headerLayout="record"
      titleLeading={
        <IconTile size="sm" className="size-8">
          <HugeiconsIcon
            icon={Task01Icon}
            aria-hidden="true"
            className="size-5"
          />
        </IconTile>
      }
      description={
        record ? `Stock count at ${sessionLocation(record)}` : "Stock count"
      }
      headerRow={
        record ? (
          <RecordActionChips
            label="Stock count actions"
            actions={STOCKTAKE_ACTIONS}
            defaults={DEFAULT_STOCKTAKE_ACTIONS}
            storageKey={ACTIONS_STORAGE_KEY}
            words={ACTION_PICKER_WORDS}
            chip={() => (
              <Button
                type="button"
                variant="view-chip"
                size="view-chip"
                aria-label={continueLabel}
                disabled={!session}
                onClick={onContinue}
              >
                <ActionChipLabel
                  icon={ArrowRight01Icon}
                  label={continueLabel}
                />
              </Button>
            )}
          />
        ) : undefined
      }
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footer={null}
    >
      {error ? (
        <ErrorAlert
          error={error}
          title="Could not load stock count details"
          onRetry={onRetry}
        />
      ) : pending || !session ? (
        <p className="text-sm text-muted-foreground">
          Loading stock count details…
        </p>
      ) : (
        <StocktakeDetails session={session} deviceLabel={deviceLabel} />
      )}
    </FormSheet>
  )
}

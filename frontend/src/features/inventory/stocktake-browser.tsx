import { RecordPanel } from "@/components/ui/record-panel"
import { Badge } from "@/components/ui/badge"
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

function formatUtc(value: string) {
  const formatted = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(new Date(value))
  return `${formatted} UTC`
}

function sessionState(session: StocktakeSummary | StocktakeSession) {
  if (session.posted_document_id) return "Posted"
  if (session.stale) return "Stale"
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
        state === "Stale"
          ? "destructive"
          : state === "Posted"
            ? "outline"
            : "secondary"
      }
    >
      {state}
    </Badge>
  )
}

function SessionPreview({
  session,
  pending,
  error,
  onRetry,
  onContinue,
}: {
  session: StocktakeSession | null
  pending: boolean
  error: unknown
  onRetry: () => void
  onContinue: () => void
}) {
  if (error) {
    return (
      <div className="p-4">
        <ErrorAlert
          error={error}
          title="Could not load stocktake details"
          onRetry={onRetry}
        />
      </div>
    )
  }

  if (pending || !session) {
    return (
      <div className="flex min-h-48 items-center justify-center p-5 text-sm text-muted-foreground">
        Loading session details…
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
  const recentCounts = countedLines.slice(0, 3)
  const posted = Boolean(session.posted_document_id)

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
                {session.note || "Stocktake"} · {session.location_code}
              </h3>
              <StateBadge session={session} />
            </div>
            <p className="mt-1 text-xs text-muted-foreground" dir="auto">
              Snapshot at {session.location_name}
            </p>
          </div>
        </div>

        <dl className="divide-y text-sm">
          <div className="flex justify-between gap-4 py-2.5">
            <dt className="text-muted-foreground">Location</dt>
            <dd className="text-end font-medium" dir="auto">
              {session.location_name}
            </dd>
          </div>
          <div className="flex justify-between gap-4 py-2.5">
            <dt className="text-muted-foreground">Snapshot time</dt>
            <dd className="text-end font-medium tabular-nums" dir="ltr">
              {formatUtc(session.snapshot_at)}
            </dd>
          </div>
          <div className="flex justify-between gap-4 py-2.5">
            <dt className="text-muted-foreground">Updated</dt>
            <dd className="text-end font-medium tabular-nums" dir="ltr">
              {formatUtc(session.updated_at)}
            </dd>
          </div>
        </dl>

        <div className="border-t py-4">
          <div className="flex justify-between gap-2 text-sm">
            <span className="text-muted-foreground">Counted</span>
            <span className="font-medium tabular-nums">
              {countedLines.length} / {totalLines} lines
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

        <Alert variant={session.stale ? "destructive" : "default"}>
          <AlertDescription>
            {" "}
            {posted
              ? "Approved and posted. This session is read-only."
              : session.stale
                ? "Stock moved after this snapshot. Rebase and confirm the recount before approval."
                : "This is a draft. Saving counts does not post stock or ledger entries; only an explicit owner approval posts."}
          </AlertDescription>
        </Alert>

        <div className="mt-5">
          <div className="flex items-center justify-between gap-2 border-b pb-2">
            <h4 className="font-heading text-sm font-semibold">
              Recent counts
            </h4>
            <button
              type="button"
              className="text-xs font-medium text-primary underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              onClick={onContinue}
            >
              View all
            </button>
          </div>
          {recentCounts.length ? (
            <ul className="divide-y">
              {recentCounts.map((line) => (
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
                      {line.device_id ? ` · Device ${line.device_id}` : ""}
                    </p>
                  </div>
                  <span className="shrink-0 text-xs font-medium tabular-nums">
                    {line.counted_quantity} / {line.expected_quantity}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-4 text-xs text-muted-foreground">
              No counts saved yet.
            </p>
          )}
        </div>
      </div>
      <div className="shrink-0 border-t bg-background p-4">
        <Button
          type="button"
          className="w-full justify-between"
          onClick={onContinue}
        >
          {posted ? "View stocktake" : "Continue counting"}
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
}) {
  if (sessions.length === 0) {
    return (
      <Empty className="min-h-64">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <HugeiconsIcon icon={Package01Icon} aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>No stocktake drafts yet</EmptyTitle>
          <EmptyDescription>
            Start a draft to snapshot expected stock at the current location.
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
        aria-label="Stocktake sessions"
        className="min-w-0 rounded-xl bg-transparent xl:overflow-hidden xl:border xl:bg-background"
      >
        <div className="hidden grid-cols-[minmax(0,2fr)_minmax(5rem,1fr)_4.5rem_5.5rem_10rem] gap-3 border-b px-4 py-3 text-xs font-medium text-muted-foreground xl:grid">
          <span>Session</span>
          <span>Location</span>
          <span>State</span>
          <span>Counted</span>
          <span>Updated</span>
        </div>
        <div className="flex flex-col gap-2 xl:gap-0 xl:divide-y">
          {sessions.map((row) => {
            const selected = row.id === selectedId
            const rowName = `${row.note || "Stocktake"} · ${row.location_code}`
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
                  aria-label={`View session details for ${rowName}`}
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
                        className="mt-0.5 text-xs break-words text-muted-foreground"
                        dir="auto"
                      >
                        <span className="xl:hidden">
                          {row.location_name} ·{" "}
                        </span>
                        Version {row.version}
                      </p>
                    </div>
                  </div>
                  <p
                    className="hidden truncate text-xs text-muted-foreground xl:block"
                    dir="auto"
                  >
                    {row.location_name}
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
                      {formatUtc(row.updated_at)}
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
                      {formatUtc(row.updated_at)}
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
          aria-label="Selected stocktake details"
          render={<aside />}
          className="flex h-[48rem] min-w-0 flex-col"
        >
          <div className="shrink-0 border-b px-4 py-4">
            <h2 className="font-heading text-lg font-semibold">
              Session details
            </h2>
          </div>
          <SessionPreview
            session={selectedSession}
            pending={detailPending}
            error={detailError}
            onRetry={onRetryDetail}
            onContinue={onContinue}
          />
        </RecordPanel>
      ) : (
        <ReadOnlyDetailDrawer
          open={mobileDrawerOpen}
          onOpenChange={onMobileDrawerOpenChange}
          title="Session details"
          description="Selected stocktake snapshot and count progress."
          closeLabel="Close session details"
          height="standard"
        >
          <SessionPreview
            session={selectedSession}
            pending={detailPending}
            error={detailError}
            onRetry={onRetryDetail}
            onContinue={onContinue}
          />
        </ReadOnlyDetailDrawer>
      )}
    </div>
  )
}

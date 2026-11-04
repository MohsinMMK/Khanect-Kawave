import { useEffect, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Calendar03Icon,
  InformationCircleIcon,
} from "@hugeicons/core-free-icons"
import { toast } from "@/lib/toast"

import { DatePickerField } from "@/components/date-picker-field"
import { FormSheet } from "@/components/form-sheet"
import { errorMessage, requiredTrimmed } from "@/components/form-utils"
import { IconTile } from "@/components/icon-tile"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import { QueryGate } from "@/components/query-state"
import {
  NotAdded,
  RecordFieldRow,
  RecordFieldSection,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
  RecordPageSection,
} from "@/components/record-page"
import type { SheetLayoutChoice } from "@/components/record-sheet-model"
import { SheetLayoutMenu } from "@/components/record-sheet-parts"
import { RecordsTable } from "@/components/records-table"
import { StatusDot } from "@/components/register-cells"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { FieldDescription } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { formatBusinessDate } from "@/lib/qatar"
import { RegisterEmpty } from "@/components/register-empty"
import {
  closePeriod,
  createPeriod,
  fetchPeriods,
  reopenPeriod,
} from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { staffLabel } from "@/lib/staff-labels"
import type { Period } from "@/lib/types"
import type { WorkspaceToolbarMoreAction } from "@/components/workspace-toolbar"
import { useRegisterDownload } from "@/hooks/use-register-download"
import type { ExportColumn } from "@/lib/export-table"
import { useBusinessAction } from "@/lib/use-business-action"

import { suggestedPeriod } from "./suggested-period"
import { TablePager } from "@/components/table-pager"
import { useTablePaging } from "@/lib/register-state"

const PERIOD_EXPLANATION =
  "An accounting period is the dates your books are open for. Sales, purchases and payments can only be saved on dates inside open books. Close a period once its records are checked, so nothing in it changes. You can reopen it later."

function periodRange(period: Period) {
  return `${formatBusinessDate(period.starts_on)} – ${formatBusinessDate(period.ends_on)}`
}

function PeriodStatus({ status }: { status: string }) {
  return (
    <StatusDot tone={status === "open" ? "success" : "muted"}>
      {staffLabel(status)}
    </StatusDot>
  )
}

function PeriodTile({ size }: { size: "sm" | "hero" }) {
  return size === "hero" ? (
    <IconTile size="hero">
      <HugeiconsIcon icon={Calendar03Icon} aria-hidden="true" />
    </IconTile>
  ) : (
    <IconTile size="drawer">
      <HugeiconsIcon
        icon={Calendar03Icon}
        aria-hidden="true"
        className="size-5"
      />
    </IconTile>
  )
}

/**
 * The accounting periods as a register: name, dates and whether the books
 * are open. A row opens the period's sheet, where its books close or reopen.
 */
const PERIOD_EXPORT_COLUMNS: ExportColumn<Period>[] = [
  { header: "Name", value: (row) => row.name },
  { header: "Starts", value: (row) => row.starts_on },
  { header: "Ends", value: (row) => row.ends_on },
  { header: "Status", value: (row) => staffLabel(row.status) },
]

export function PeriodsRegister({
  search,
  selectedId,
  onOpen,
  onClearSearch,
  onDownloadAction,
}: {
  /** Hands the Download row to the page's More menu. */
  onDownloadAction?: (action: WorkspaceToolbarMoreAction | null) => void
  search: string
  selectedId: string | undefined
  onOpen: (id: string) => void
  onClearSearch: () => void
}) {
  const periods = useQuery({ queryKey: keys.periods, queryFn: fetchPeriods })
  const wanted = search.trim().toLocaleLowerCase()
  const rows = (periods.data ?? []).filter(
    (period) => !wanted || period.name.toLocaleLowerCase().includes(wanted)
  )
  const filtered = wanted !== ""
  const download = useRegisterDownload({
    name: "Accounting periods",
    columns: PERIOD_EXPORT_COLUMNS,
    rows,
  })
  useEffect(() => {
    onDownloadAction?.(download)
    return () => onDownloadAction?.(null)
  }, [download, onDownloadAction])
  const paging = useTablePaging({
    rows,
    storageKey: "kawave.accounting.periods",
    resetKey: search,
  })
  const { area: pagingArea } = paging
  return (
    <div ref={pagingArea} className="flex flex-col">
      <QueryGate
        isPending={periods.isPending}
        error={periods.error}
        onRetry={() => void periods.refetch()}
        isRetrying={periods.isFetching}
        errorTitle="Could not load periods"
      >
        {rows.length === 0 ? (
          <RegisterEmpty
            icon={Calendar03Icon}
            title={filtered ? "No matching periods" : "No books open yet"}
            description={
              filtered
                ? "Try a different search."
                : "Open the books before saving sales."
            }
            filtered={filtered}
            onClearFilters={onClearSearch}
          />
        ) : (
          <RecordsTable
            density="register"
            columnFit
            pinFirstColumn
            rows={paging.rows}
            caption="Periods"
            onRowClick={(row) => onOpen(row.id)}
            selectedRowId={selectedId}
            pager={<TablePager {...paging.pager} />}
            columns={[
              {
                id: "name",
                header: "Name",
                width: "identity",
                cell: (row) => row.name,
              },
              {
                id: "range",
                header: "Dates",
                hideOnMobile: true,
                cell: (row) => periodRange(row),
              },
              {
                id: "status",
                header: "Status",
                kind: "status",
                cell: (row) => <PeriodStatus status={row.status} />,
              },
            ]}
          />
        )}
      </QueryGate>
    </div>
  )
}

/**
 * Open books as a record sheet: name and dates, prefilled with the next free
 * calendar year, with Open the books in the footer band.
 */
export function NewPeriodSheet({
  open,
  onOpenChange,
  onBusyChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onBusyChange?: (busy: boolean) => void
}) {
  const businessAction = useBusinessAction()
  const queryClient = useQueryClient()
  const periods = useQuery({ queryKey: keys.periods, queryFn: fetchPeriods })
  // Untouched fields show the suggested year; typing replaces it.
  const [nameInput, setName] = useState<string | null>(null)
  const [startInput, setStart] = useState<string | null>(null)
  const [endInput, setEnd] = useState<string | null>(null)
  const suggestion = suggestedPeriod(periods.data)
  const name = nameInput ?? suggestion.name
  const start = startInput ?? suggestion.start
  const end = endInput ?? suggestion.end
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    onBusyChange?.(pending)
  }, [pending, onBusyChange])
  useEffect(() => () => onBusyChange?.(false), [onBusyChange])

  function reset() {
    setName(null)
    setStart(null)
    setEnd(null)
    setError(null)
  }

  async function submit() {
    if (pending) return
    const nameError = requiredTrimmed(name, "Period name")
    if (nameError) {
      setError(nameError)
      return
    }
    if (!start || !end) {
      setError("Start and end dates are required")
      return
    }
    if (start > end) {
      setError("End date must be on or after the start date")
      return
    }
    setError(null)
    setPending(true)
    try {
      const trimmedName = name.trim()
      await businessAction(() =>
        createPeriod({ name: trimmedName, starts_on: start, ends_on: end })
      )
      toast.success(`Books opened for ${trimmedName}`)
      // Refresh before closing so the next suggestion skips the new period.
      await queryClient.invalidateQueries({ queryKey: keys.periods })
      reset()
      onOpenChange(false)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setPending(false)
    }
  }

  const invalid = error !== null
  const describedBy = invalid ? "period-form-error" : undefined
  return (
    <RecordAddSheet
      icon={Calendar03Icon}
      open={open}
      onOpenChange={(next) => {
        // A rejected untouched draft closes without a discard; start clean.
        if (!next) setError(null)
        onOpenChange(next)
      }}
      title="Open books"
      description="The dates you can save in"
      descriptionFit="yield"
      dirty={nameInput !== null || startInput !== null || endInput !== null}
      pending={pending}
      onDiscard={reset}
      form={{
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault()
          void submit()
        },
      }}
      footer={
        <RecordAddFooter>
          <Button type="submit" disabled={pending}>
            {pending ? "Opening…" : "Open the books"}
          </Button>
        </RecordAddFooter>
      }
    >
      <RecordSections>
        <RecordFieldSection title="Period">
          <RecordFieldRow label="Name" htmlFor="period-name" invalid={invalid}>
            <Input
              id="period-name"
              value={name}
              autoComplete="off"
              disabled={pending}
              aria-invalid={invalid}
              aria-describedby={describedBy}
              onChange={(event) => {
                setName(event.target.value)
                setError(null)
              }}
            />
          </RecordFieldRow>
          <RecordFieldRow
            label="Starts"
            htmlFor="period-start"
            invalid={invalid}
          >
            <DatePickerField
              id="period-start"
              label="Starts"
              externalLabel
              placeholder="Choose a date"
              clearable={false}
              value={start}
              disabled={pending}
              aria-invalid={invalid}
              aria-describedby={describedBy}
              onChange={(next) => {
                setStart(next)
                setError(null)
              }}
            />
          </RecordFieldRow>
          <RecordFieldRow label="Ends" htmlFor="period-end" invalid={invalid}>
            <DatePickerField
              id="period-end"
              label="Ends"
              externalLabel
              placeholder="Choose a date"
              clearable={false}
              value={end}
              disabled={pending}
              aria-invalid={invalid}
              aria-describedby={
                describedBy
                  ? `${describedBy} period-dates-hint`
                  : "period-dates-hint"
              }
              onChange={(next) => {
                setEnd(next)
                setError(null)
              }}
            />
            <FieldDescription id="period-dates-hint">
              Most shops open one calendar year. Dates can&apos;t overlap books
              you already opened.
            </FieldDescription>
          </RecordFieldRow>
        </RecordFieldSection>
        {error ? (
          <Alert variant="destructive" id="period-form-error">
            <AlertTitle>Not saved</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <p className="text-sm text-muted-foreground">{PERIOD_EXPLANATION}</p>
      </RecordSections>
    </RecordAddSheet>
  )
}

/**
 * One period over the register (`period=<id>`): its dates and status, and
 * the one action its status allows, closing or reopening its books. With
 * `presentation="page"` it fills the page in place of the register.
 */
export function PeriodSheet({
  periodId,
  onClose,
  sheetLayout,
  presentation = "drawer",
  onBack,
  onBusyChange,
}: {
  periodId: string | undefined
  onClose: () => void
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  onBack?: () => void
  onBusyChange?: (busy: boolean) => void
}) {
  const businessAction = useBusinessAction()
  const queryClient = useQueryClient()
  const periods = useQuery({ queryKey: keys.periods, queryFn: fetchPeriods })
  const current = periodId
    ? periods.data?.find((period) => period.id === periodId)
    : undefined
  // A closing sheet keeps what it showed until it has slid away.
  const [shown, setShown] = useState(current)
  if (current && current !== shown) setShown(current)
  // Only a closing sheet falls back; a missing record shows as missing.
  const period = periodId ? current : shown
  const page = presentation === "page"

  const [confirmOpen, setConfirmOpen] = useState(false)
  const [closePending, setClosePending] = useState(false)
  const [closeError, setCloseError] = useState<string | null>(null)
  const [reopenPending, setReopenPending] = useState(false)
  const [reopenError, setReopenError] = useState<string | null>(null)
  const busy = closePending || reopenPending
  useEffect(() => {
    onBusyChange?.(busy)
  }, [busy, onBusyChange])
  useEffect(() => () => onBusyChange?.(false), [onBusyChange])
  // Another period's sheet starts without this one's errors.
  const [errorsFor, setErrorsFor] = useState(periodId)
  if (errorsFor !== periodId) {
    setErrorsFor(periodId)
    setCloseError(null)
    setReopenError(null)
    setConfirmOpen(false)
  }

  async function submitClose(target: Period) {
    if (busy) return
    setCloseError(null)
    setClosePending(true)
    try {
      await businessAction(() => closePeriod(target.id))
      toast.success(`Books closed for ${target.name}`)
      setConfirmOpen(false)
      void queryClient.invalidateQueries({ queryKey: keys.periods })
    } catch (cause) {
      setCloseError(errorMessage(cause))
    } finally {
      setClosePending(false)
    }
  }

  async function submitReopen(target: Period) {
    if (busy) return
    setReopenError(null)
    setReopenPending(true)
    try {
      await businessAction(() => reopenPeriod(target.id))
      toast.success(`Books reopened for ${target.name}`)
      void queryClient.invalidateQueries({ queryKey: keys.periods })
    } catch (cause) {
      setReopenError(errorMessage(cause))
    } finally {
      setReopenPending(false)
    }
  }

  const title = period?.name ?? "Period"
  const description = period ? periodRange(period) : undefined
  const headerActions =
    // Moving between layouts remounts the sheet, so not mid-save.
    period && sheetLayout.showMenu && !busy ? (
      <SheetLayoutMenu
        layout={page ? "page" : "drawer"}
        onLayoutChange={sheetLayout.setLayout}
      />
    ) : null

  const action = period ? (
    period.status === "open" ? (
      <AlertDialog
        open={confirmOpen}
        onOpenChange={(next) => {
          if (closePending) return
          setConfirmOpen(next)
          if (!next) setCloseError(null)
        }}
      >
        <AlertDialogTrigger
          disabled={busy}
          render={<Button type="button" variant="outline" />}
        >
          Close the books
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Close the books for {period.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Nothing dated inside {period.name} can be saved or changed while
              its books are closed. You can reopen them later from this period.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {closeError ? (
            <p role="alert" className="text-sm text-destructive">
              {closeError}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={closePending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={closePending}
              onClick={() => void submitClose(period)}
            >
              {closePending ? "Closing…" : "Close the books"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    ) : (
      <Button
        type="button"
        variant="outline"
        disabled={busy}
        onClick={() => void submitReopen(period)}
      >
        {reopenPending ? "Reopening…" : "Reopen the books"}
      </Button>
    )
  ) : null

  const missing = (
    <QueryGate
      isPending={periods.isPending}
      error={periods.error}
      onRetry={() => void periods.refetch()}
      recovery="This period could not be loaded. Check the connection and try again."
    >
      <NotAdded>This period is no longer in your books.</NotAdded>
    </QueryGate>
  )

  const reopenAlert = reopenError ? (
    <Alert variant="destructive">
      <AlertTitle>Not reopened</AlertTitle>
      <AlertDescription>{reopenError}</AlertDescription>
    </Alert>
  ) : null

  if (page)
    return (
      <RecordPage
        label="Period"
        onBack={onBack ?? onClose}
        backDisabled={busy}
        headerActions={headerActions}
        aside={
          period ? (
            <RecordPageSection icon={InformationCircleIcon} label="About">
              <p className="max-w-prose text-sm text-muted-foreground">
                {PERIOD_EXPLANATION}
              </p>
            </RecordPageSection>
          ) : undefined
        }
      >
        {period ? (
          <>
            <RecordPageIdentity
              leading={<PeriodTile size="hero" />}
              title={title}
              description={description}
            >
              <div className="flex flex-wrap gap-2 pb-2">{action}</div>
            </RecordPageIdentity>
            <RecordPageDetails>
              <RecordSections>
                {reopenAlert}
                <PeriodDetails period={period} />
              </RecordSections>
            </RecordPageDetails>
          </>
        ) : (
          <div className="px-4 py-6 sm:px-6">{missing}</div>
        )}
      </RecordPage>
    )

  return (
    <FormSheet
      open={Boolean(periodId)}
      onOpenChange={(next) => {
        if (!next && !busy) onClose()
      }}
      title={title}
      headerLayout="record"
      titleLeading={<PeriodTile size="sm" />}
      description={description}
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      headerActions={headerActions}
      footerDensity="band"
      pending={busy}
      footer={action}
    >
      {period ? (
        <RecordSections>
          {reopenAlert}
          <PeriodDetails period={period} />
          <p className="text-sm text-muted-foreground">{PERIOD_EXPLANATION}</p>
        </RecordSections>
      ) : (
        missing
      )}
    </FormSheet>
  )
}

function PeriodDetails({ period }: { period: Period }) {
  return (
    <RecordSection title="Details">
      <RecordRow label="Name">{period.name}</RecordRow>
      <RecordRow label="Starts">
        {formatBusinessDate(period.starts_on)}
      </RecordRow>
      <RecordRow label="Ends">{formatBusinessDate(period.ends_on)}</RecordRow>
      <RecordRow label="Books">
        <PeriodStatus status={period.status} />
      </RecordRow>
    </RecordSection>
  )
}

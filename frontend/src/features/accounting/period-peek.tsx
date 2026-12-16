import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Calendar03Icon,
  InformationCircleIcon,
  Link01Icon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons"
import { useAddFormReplaced } from "@/hooks/use-add-form-replaced"
import { toast } from "@/lib/toast"

import {
  DatabasePageTitle,
  DatabasePeek,
  DatabaseProperties,
} from "@/components/database/database-page"
import {
  DATABASE_NEW_RECORD_ID,
  DatabaseNewProperties,
  DatabaseNewProperty,
  DatabaseNewRecordFooter,
  DatabaseNewRecordForm,
  DatabaseNewTitle,
} from "@/components/database/database-new-record"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { useDatabaseViews } from "@/components/database/use-database-views"
import { DatePickerField } from "@/components/date-picker-field"
import { errorMessage, requiredTrimmed } from "@/components/form-utils"
import { IconTile } from "@/components/icon-tile"
import { QueryGate } from "@/components/query-state"
import { RecordPage, RecordPageTabs } from "@/components/record-page"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  useRecordAddMode,
  type SheetLayout,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import {
  SheetLayoutMenu,
  SheetLayoutMenuItems,
} from "@/components/record-sheet-parts"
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
import { DatabaseBarButton, DatabasePageBody } from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { FieldDescription } from "@/components/ui/field"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { copyRecordLink } from "@/features/sales-documents/record-link"
import { useIsMobile } from "@/hooks/use-mobile"
import {
  closePeriod,
  createPeriod,
  fetchPeriods,
  reopenPeriod,
} from "@/lib/api"
import { keys, periodRefreshKeys } from "@/lib/query-keys"
import { formatBusinessDate } from "@/lib/shop-time"
import { staffLabel } from "@/lib/staff-labels"
import type { Period } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import {
  DEFAULT_PERIOD_VIEWS,
  PERIOD_EXPLANATION,
  PERIOD_VIEWS_STORAGE_KEY,
  periodColumns,
} from "./period-database"
import { suggestedPeriod } from "./suggested-period"

function periodHref(id: string) {
  return `/accounting?view=periods&period=${encodeURIComponent(id)}`
}

/**
 * One period over the register (`period=<id>`), in the shared database peek
 * (DESIGN.md "Database views") or, when the viewer chose Full page, in place
 * of the register. Nothing on a period is edited in place: its name and
 * dates are fixed, and the one step its status allows, Close the books or
 * Reopen the books, is an explicit button (with a confirmation to close)
 * in the peek's foot or under the page's title. A closed period reads
 * the same, with only Reopen the books. With `adding` and no period yet,
 * the same peek holds Open books (the shared new-record page,
 * `database-new-record.tsx`); once saved it becomes that period's page
 * without closing.
 */
export function PeriodPeek({
  periodId,
  onClose,
  sheetLayout,
  presentation = "drawer",
  onBack,
  onBusyChange,
  ids,
  onSwitch,
  adding = false,
  onAdded,
}: {
  periodId: string | undefined
  onClose: () => void
  /** The viewer's Drawer or Full page choice, held by the workspace. */
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; closes the period when left out. */
  onBack?: () => void
  /**
   * Tells the workspace a close, a reopen or Open books is saving, so it
   * locks its tabs.
   */
  onBusyChange?: (busy: boolean) => void
  /** The rows the register's view shows, for previous and next. */
  ids?: readonly string[]
  onSwitch?: (periodId: string) => void
  /** Open on Open books while no period is shown. */
  adding?: boolean
  /** Open books saved this period: it becomes the period's page. */
  onAdded?: (period: Period) => void
}) {
  const businessAction = useBusinessAction()
  const queryClient = useQueryClient()
  const periods = useQuery({ queryKey: keys.periods, queryFn: fetchPeriods })
  const current = periodId
    ? periods.data?.find((period) => period.id === periodId)
    : undefined
  // A closing peek keeps what it showed until it has slid away.
  const [held, setHeld] = useState(current)
  if (current && current !== held) setHeld(current)
  // Only a closing peek falls back; a missing record shows as missing.
  const period = periodId ? current : held
  const shownId = periodId ?? held?.id
  const page = presentation === "page"
  const record = useRecordAddMode({ recordId: periodId, adding })
  const add = useNewPeriod({
    periods: periods.data,
    onAdded: (saved) => onAdded?.(saved),
  })
  const exit = useDatabasePeekExit(record.open && !page)

  const [confirmOpen, setConfirmOpen] = useState(false)
  const [closePending, setClosePending] = useState(false)
  const [closeError, setCloseError] = useState<string | null>(null)
  const [reopenPending, setReopenPending] = useState(false)
  const [reopenError, setReopenError] = useState<string | null>(null)
  const busy = closePending || reopenPending || add.pending
  useEffect(() => {
    onBusyChange?.(busy)
  }, [busy, onBusyChange])
  useEffect(() => () => onBusyChange?.(false), [onBusyChange])
  // Another period's page starts without this one's errors.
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
      for (const queryKey of periodRefreshKeys())
        void queryClient.invalidateQueries({ queryKey })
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
      for (const queryKey of periodRefreshKeys())
        void queryClient.invalidateQueries({ queryKey })
    } catch (cause) {
      setReopenError(errorMessage(cause))
    } finally {
      setReopenPending(false)
    }
  }

  // Moving between layouts remounts the page and leaving drops an answer
  // the period still needs, so neither happens mid-save.
  const showLayout = sheetLayout.showMenu && !busy
  const close = () => {
    if (!busy) onClose()
  }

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

  const reopenAlert = reopenError ? (
    <Alert variant="destructive">
      <AlertTitle>Not reopened</AlertTitle>
      <AlertDescription>{reopenError}</AlertDescription>
    </Alert>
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

  // Open books leaves once it has slid away; a saved period takes its place
  // in the same peek instead.
  const addGone = record.showAdd && !record.addMode && !exit.shown
  const { addClosed } = record
  const resetAdd = add.reset
  useEffect(() => {
    if (!addGone) return
    addClosed()
    resetAdd()
  }, [addGone, addClosed, resetAdd])
  useAddFormReplaced({
    recordId: periodId,
    addMode: record.addMode,
    saving: busy,
    reset: resetAdd,
  })

  // Open books is a property page in the same peek a saved period opens in,
  // so saving turns it into that period's page without a jump.
  if (record.showAdd && exit.shown)
    return (
      <DatabasePeek
        label="Open books"
        noun="period"
        currentId={DATABASE_NEW_RECORD_ID}
        // Nothing half-saved is left behind: the page stays while saving.
        onClose={close}
        closeDisabled={busy}
        closing={exit.closing}
        dirty={add.dirty && !busy}
        footer={
          <DatabaseNewRecordFooter summary="The dates you can save in">
            {add.save}
          </DatabaseNewRecordFooter>
        }
      >
        <DatabaseNewRecordForm
          id={add.formId}
          title={add.title}
          onSubmit={add.onSubmit}
        >
          {add.properties}
        </DatabaseNewRecordForm>
      </DatabasePeek>
    )

  if (page)
    return (
      <RecordPage
        label="Period"
        onBack={onBack ?? onClose}
        backDisabled={busy}
        headerActions={
          period ? (
            <PeriodActionsMenu
              place="page"
              period={period}
              layout="page"
              showLayout={showLayout}
              onLayoutChange={sheetLayout.setLayout}
            />
          ) : undefined
        }
        aside={
          period ? (
            <PeriodSections key={period.id} period={period} layout="page" />
          ) : undefined
        }
      >
        <DatabasePageBody>
          {period ? (
            <>
              {/* The page title names the period; the heading is for
                  screen readers. */}
              <h1 className="sr-only">
                <bdi>{period.name}</bdi>
              </h1>
              <PeriodPeekPage
                key={period.id}
                period={period}
                alert={reopenAlert}
                action={action}
              />
            </>
          ) : (
            missing
          )}
        </DatabasePageBody>
      </RecordPage>
    )

  if (!exit.shown || !shownId) return null
  return (
    <DatabasePeek
      label={`${period?.name ?? "Period"}, period page`}
      noun="period"
      // Previous and next wait while a close or reopen is saving.
      ids={busy ? undefined : ids}
      currentId={shownId}
      onSwitch={onSwitch}
      onClose={close}
      closeDisabled={busy}
      closing={exit.closing}
      actions={
        period ? (
          <PeriodActionsMenu
            place="peek"
            period={period}
            layout={sheetLayout.layout}
            showLayout={showLayout}
            onLayoutChange={sheetLayout.setLayout}
          />
        ) : null
      }
      footer={action}
    >
      {period ? (
        <PeriodPeekPage
          key={period.id}
          period={period}
          alert={reopenAlert}
          sections={<PeriodSections period={period} layout="sheet" />}
        />
      ) : (
        missing
      )}
    </DatabasePeek>
  )
}

/**
 * The period's page, like a Notion database page: its icon and name, the
 * step its status allows (on the full page; the peek keeps it in its foot),
 * then the register's columns as properties and the sections.
 */
function PeriodPeekPage({
  period,
  alert,
  action,
  sections,
}: {
  period: Period
  alert: ReactNode
  /** The close or reopen button, where the peek's foot is not used. */
  action?: ReactNode
  /** Left out on the full page, which shows them beside the page. */
  sections?: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-4">
        {/* A period's name is fixed once the books are open. */}
        <DatabasePageTitle
          leading={
            <IconTile size="hero">
              <HugeiconsIcon icon={Calendar03Icon} aria-hidden="true" />
            </IconTile>
          }
          value={period.name}
          label="Period name"
        />
        {action ? (
          <div className="flex flex-wrap gap-2 ps-6">{action}</div>
        ) : null}
        {alert}
        <PeriodProperties period={period} />
      </div>
      {sections}
    </div>
  )
}

/**
 * The Periods register's columns as the page's properties, in the open
 * view's order and names: hiding, renaming or moving one here changes the
 * table too. Every value only shows.
 */
function PeriodProperties({ period }: { period: Period }) {
  const views = useDatabaseViews(
    PERIOD_VIEWS_STORAGE_KEY,
    DEFAULT_PERIOD_VIEWS,
    "status"
  )
  const columns = useMemo(() => periodColumns(), [])
  return (
    <DatabaseProperties
      row={period}
      columns={columns}
      views={views}
      label="Period properties"
      idPrefix={`period-${period.id}`}
    />
  )
}

/**
 * The ⋯ menu of a period's page, the same in the side peek and on the full
 * page: how the period opens (Drawer or Full page) and its link. Closing and
 * reopening the books are buttons, not menu items. In the peek it is the
 * band's own button; on the full page it sits in the header beside Drawer
 * or Full page, which phones fold into this menu.
 */
function PeriodActionsMenu({
  period,
  layout,
  showLayout,
  onLayoutChange,
  place,
}: {
  period: Period
  layout: SheetLayout
  showLayout: boolean
  onLayoutChange: (layout: SheetLayout) => void
  /** The peek's band or the full page's header. */
  place: "peek" | "page"
}) {
  const isMobile = useIsMobile()
  const layoutInMenu = showLayout && (place === "peek" || isMobile)
  const menuLabel = `More for ${period.name}`
  return (
    <>
      {place === "page" && showLayout && !isMobile ? (
        <SheetLayoutMenu layout={layout} onLayoutChange={onLayoutChange} />
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            place === "peek" ? (
              <DatabaseBarButton aria-label={menuLabel} />
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={menuLabel}
              />
            )
          }
        >
          <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          {layoutInMenu ? (
            <>
              <SheetLayoutMenuItems
                layout={layout}
                onLayoutChange={onLayoutChange}
              />
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuGroup>
            <DropdownMenuItem
              onClick={() => void copyRecordLink(periodHref(period.id))}
            >
              <HugeiconsIcon icon={Link01Icon} aria-hidden="true" />
              Copy link
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

/** The period's section tabs: its Details and About. */
function PeriodSections({
  period,
  layout,
}: {
  period: Period
  layout: "sheet" | "page"
}) {
  const [section, setSection] = useState("details")
  const list = (
    <TabsList variant="scroll" aria-label="Period sections">
      <TabsTrigger value="details">
        <HugeiconsIcon icon={Calendar03Icon} aria-hidden="true" />
        Details
      </TabsTrigger>
      <TabsTrigger value="about">
        <HugeiconsIcon icon={InformationCircleIcon} aria-hidden="true" />
        About
      </TabsTrigger>
    </TabsList>
  )
  const spacing = layout === "page" ? "mt-0" : "mt-2"
  return (
    <Tabs value={section} onValueChange={setSection} className="min-w-0">
      <RecordPageTabs layout={layout} list={list}>
        <TabsContent value="details" className={spacing}>
          <RecordSections>
            <PeriodDetails period={period} />
          </RecordSections>
        </TabsContent>
        <TabsContent value="about" className={spacing}>
          <p className="max-w-prose text-sm text-muted-foreground">
            {PERIOD_EXPLANATION}
          </p>
        </TabsContent>
      </RecordPageTabs>
    </Tabs>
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
      <RecordRow label="Books">{staffLabel(period.status)}</RecordRow>
    </RecordSection>
  )
}

const NEW_PERIOD_FORM_ID = "new-period"

/**
 * Open books' draft for the shared new-record page: the name as the page's
 * title, then its dates, prefilled with the next free calendar year. Open
 * the books sends it once; the periods refresh first, so the next
 * suggestion skips the new one, and `onAdded` turns the page into its own.
 */
function useNewPeriod({
  periods,
  onAdded,
}: {
  periods: Period[] | undefined
  onAdded: (period: Period) => void
}) {
  const businessAction = useBusinessAction()
  const queryClient = useQueryClient()
  // Untouched fields show the suggested year; typing replaces it.
  const [nameInput, setName] = useState<string | null>(null)
  const [startInput, setStart] = useState<string | null>(null)
  const [endInput, setEnd] = useState<string | null>(null)
  const suggestion = suggestedPeriod(periods)
  const name = nameInput ?? suggestion.name
  const start = startInput ?? suggestion.start
  const end = endInput ?? suggestion.end
  const [pending, setPending] = useState(false)
  // A blank name shows under the name; every other problem in the alert.
  const [nameProblem, setNameProblem] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  function clearProblems() {
    setNameProblem(null)
    setError(null)
  }

  function reset() {
    setName(null)
    setStart(null)
    setEnd(null)
    clearProblems()
  }

  async function save() {
    if (pending) return
    const nameError = requiredTrimmed(name, "Period name")
    if (nameError) {
      setError(null)
      setNameProblem(nameError)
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
    clearProblems()
    setPending(true)
    try {
      const trimmedName = name.trim()
      const period = await businessAction(() =>
        createPeriod({ name: trimmedName, starts_on: start, ends_on: end })
      )
      // Refresh first so the next suggestion skips the new period.
      await queryClient.invalidateQueries({ queryKey: keys.periods })
      reset()
      // The register names the period as the page becomes the period's.
      onAdded(period)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setPending(false)
    }
  }

  const invalid = error !== null
  const describedBy = invalid ? "period-form-error" : undefined
  return {
    formId: NEW_PERIOD_FORM_ID,
    pending,
    dirty: nameInput !== null || startInput !== null || endInput !== null,
    reset,
    onSubmit: (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      void save()
    },
    title: (
      <DatabaseNewTitle
        id="period-name"
        icon={Calendar03Icon}
        label="Name"
        placeholder="Period name"
        value={name}
        onChange={(next) => {
          setName(next)
          clearProblems()
        }}
        problem={nameProblem ?? undefined}
        disabled={pending}
      />
    ),
    properties: (
      <>
        <DatabaseNewProperties label="Period details">
          <DatabaseNewProperty label="Starts" htmlFor="period-start">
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
                clearProblems()
              }}
            />
          </DatabaseNewProperty>
          <DatabaseNewProperty label="Ends" htmlFor="period-end">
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
                clearProblems()
              }}
            />
            <FieldDescription id="period-dates-hint">
              Most shops open one calendar year. Dates can&apos;t overlap books
              you already opened.
            </FieldDescription>
          </DatabaseNewProperty>
        </DatabaseNewProperties>
        <div className="flex flex-col gap-3 ps-6">
          {error ? (
            <Alert variant="destructive" id="period-form-error">
              <AlertTitle>Not saved</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <p className="text-sm text-muted-foreground">{PERIOD_EXPLANATION}</p>
        </div>
      </>
    ),
    save: (
      <Button type="submit" form={NEW_PERIOD_FORM_ID} disabled={pending}>
        {pending ? "Opening…" : "Open the books"}
      </Button>
    ),
  }
}

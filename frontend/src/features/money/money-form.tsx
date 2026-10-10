import { useDefaultPeriod } from "@/lib/use-default-period"
import {
  PostingDateFields,
  PostingDateNotice,
} from "@/components/posting-date-fields"
import { useTransactionDate } from "@/lib/use-transaction-date"
import { businessQueryKey, sessionRuntime } from "@/lib/session-runtime"
import { useStepSheetClose } from "@/hooks/use-step-sheet-close"
import { StepFlow, StepPanel } from "@/components/step-flow"
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import {
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { PeriodField } from "@/components/period-field"
import { MoneyText } from "@/components/money-text"
import { PostingReview } from "@/components/posting-review"
import { SettlementFields } from "@/components/settlement-fields"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  fetchOpenPeriods,
  fetchParties,
  fetchPartyOpenDocuments,
} from "@/lib/api"
import { useIdempotencyKey } from "@/lib/idempotency"
import { isDefiniteRejection } from "@/lib/http"
import { keys } from "@/lib/query-keys"
import { moneyAtLeast, parseStaffMoney } from "@/lib/money"
import type { OpenPartyDocument, Party } from "@/lib/types"
import type {
  HistoricalMoneyOperation,
  TransactionDateInput,
} from "@/lib/transaction-date"
import type { DocumentView } from "@/lib/types"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  hasValidSettlements,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
export function MoneyActionCompletion({
  title,
  description,
  document,
  onStartAnother,
}: {
  title: string
  description: string
  document?: DocumentView
  onStartAnother: () => void
}) {
  const close = useStepSheetClose()
  return (
    <div className="flex flex-1 flex-col gap-5">
      <Alert role="status">
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription>{description}</AlertDescription>
        <div className="mt-4 flex flex-wrap gap-3">
          {document ? (
            <a
              className={buttonVariants({ size: "sm" })}
              href={`/documents/${document.id}`}
            >
              View posted document
            </a>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onStartAnother}
          >
            Start another
          </Button>
        </div>
      </Alert>
      {close ? (
        <Button
          type="button"
          variant="outline"
          className="mt-auto"
          onClick={close}
        >
          Close
        </Button>
      ) : null}
    </div>
  )
}

export type MoneyFormPayload = TransactionDateInput & {
  period_id: string
  party_id: string
  settlements: ReturnType<typeof buildSettlements>
  allocations: { document_id: string; amount: string }[]
  idempotency_key: string
}

type MoneyAttemptReview = Readonly<{
  partyName: string
  period: string
  transactionDate: string
  backdateReason: string | null
  tenderTotal: string
  allocationSummary: string
}>

export type MoneyFormProps = {
  title: string
  description: string
  historicalOperation?: HistoricalMoneyOperation
  partyMode: "customer" | "supplier"
  allowAllocations: boolean
  allocateKind?: "receivable" | "payable"
  submitLabel: string
  initialPartyId?: string
  onDirtyChange?: (dirty: boolean) => void
  onBusyChange: (busy: boolean) => void
  onGuardChange?: (guarded: boolean) => void
  onSubmit: (payload: MoneyFormPayload) => Promise<DocumentView>
}

export type MoneyFormTask = {
  fieldId: string
  partyLabel: string
  periodId: string
  periodLabel: string
  reviewedPeriodUnavailable: boolean
  setPeriodId: (value: string) => void
  partyId: string
  allocDoc: string
  setAllocDoc: (value: string) => void
  allocAmt: string
  setAllocAmt: (value: string) => void
  settlement: SettlementDraft
  setSettlement: (value: SettlementDraft) => void
  transactionDate: ReturnType<typeof useTransactionDate>
  moneyKey: ReturnType<typeof useIdempotencyKey>
  error: string | null
  pending: boolean
  uncertain: boolean
  attemptedReview: MoneyAttemptReview | null
  posted: DocumentView | null
  step: number
  setStep: (step: number) => void
  parties: UseQueryResult<Party[], Error>
  openDocs: UseQueryResult<OpenPartyDocument[], Error>
  tenderTotal: string | null
  allocationError: string | null
  allocationValid: boolean
  allocationSummary: string
  canPost: boolean
  dirty: boolean
  submit: () => void
  startAnother: () => void
  chooseParty: (next: string) => void
  chooseAllocDoc: (next: string) => void
}

const MoneyFormTaskContext = createContext<MoneyFormTask | null>(null)

/**
 * Owns one Money task: fields, transaction-date draft, step, selected
 * identity, idempotency key, pending dispatch and authoritative result.
 * When rendered inside a MoneyFormTaskHost the hosted task is returned so
 * the state lives above responsive presentation (FormSheet replaces its
 * Drawer/Sheet subtree across the breakpoint); otherwise a local task is
 * owned with identical behavior.
 */
function useMoneyFormTask({
  title,
  partyMode,
  allowAllocations,
  allocateKind,
  onSubmit,
  initialPartyId,
  onBusyChange,
  onGuardChange,
  onDirtyChange,
  historicalOperation,
}: MoneyFormProps): MoneyFormTask {
  const hosted = useContext(MoneyFormTaskContext)
  const queryClient = useQueryClient()
  const parties = useQuery({
    queryKey: keys.parties,
    queryFn: fetchParties,
    enabled: !hosted,
  })
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: !hosted,
  })
  const [periodId, setPeriodId] = useState("")
  const [reviewPeriodLabel, setReviewPeriodLabel] = useState<string>()
  const [partyId, setPartyId] = useState(initialPartyId ?? "")
  const [allocDoc, setAllocDoc] = useState("")
  const [allocAmt, setAllocAmt] = useState("")
  const [settlement, setSettlement] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)
  const [step, setStep] = useState(0)
  const moneyKey = useIdempotencyKey("mo")
  const transactionDate = useTransactionDate(periodId, {
    workflow: hosted ? undefined : historicalOperation,
    unsupportedReason: buildSettlements(settlement, false).some(
      (entry) => entry.method !== "bank_transfer"
    )
      ? "Historical money operations require bank transfer only."
      : null,
  })
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const pendingRef = useRef(false)
  const taskEpoch = useRef(sessionRuntime.getSnapshot().epoch)
  const attemptedCommand = useRef<MoneyFormPayload | null>(null)
  // Render the immutable review snapshot; synchronous command ownership stays
  // in the dispatch ref so events cannot edit between dispatch and rerender.
  const [attemptedReview, setAttemptedReview] =
    useState<MoneyAttemptReview | null>(null)
  const [uncertain, setUncertain] = useState(false)
  const editsLocked = () =>
    pendingRef.current || attemptedCommand.current !== null
  const [posted, setPosted] = useState<DocumentView | null>(null)
  // Identity of the posted result currently on screen. Late refresh failures
  // report only while their own posted attempt is still displayed.
  const postedDocumentId = useRef<string | null>(null)
  const partyLabel = partyMode === "customer" ? "Customer" : "Supplier"
  const fieldId = title.toLowerCase().replace(/[^a-z0-9]+/g, "-")
  const openDocs = useQuery({
    queryKey: keys.partyOpenDocuments(partyId, allocateKind ?? ""),
    queryFn: () =>
      fetchPartyOpenDocuments(partyId, allocateKind ?? "receivable"),
    enabled: !hosted && allowAllocations && Boolean(partyId && allocateKind),
  })

  const {
    markTouched: markPeriodTouched,
    reset: resetPeriodDefault,
    isDefault: periodIsDefault,
  } = useDefaultPeriod({
    periods: periods.data,
    effectiveDate: transactionDate.state.effectiveDate,
    value: periodId,
    onChange: setPeriodId,
    locked: Boolean(hosted) || pending || uncertain || step > 0,
  })
  const selectedPeriod = periods.data?.find((period) => period.id === periodId)
  const periodLabel =
    reviewPeriodLabel ??
    (selectedPeriod
      ? `${selectedPeriod.name} ${selectedPeriod.starts_on}`
      : "Selected accounting period")
  const reviewedPeriodUnavailable = Boolean(
    reviewPeriodLabel && periods.isSuccess && !selectedPeriod
  )

  const dirty =
    !posted &&
    Boolean(
      transactionDate.dirty ||
      (periodId && !periodIsDefault) ||
      partyId !== (initialPartyId ?? "") ||
      allocDoc ||
      allocAmt ||
      JSON.stringify(settlement) !== JSON.stringify(EMPTY_SETTLEMENT)
    )
  const isHosted = hosted !== null
  useEffect(() => {
    if (!isHosted) onDirtyChange?.(dirty)
  }, [dirty, isHosted, onDirtyChange])

  if (
    !pending &&
    !attemptedReview &&
    partyId &&
    parties.isSuccess &&
    !parties.data.some(
      (party) =>
        party.id === partyId &&
        party.is_active &&
        (partyMode === "customer" ? party.is_customer : party.is_supplier)
    )
  ) {
    setPartyId("")
    setAllocDoc("")
    setAllocAmt("")
  }

  const tenderTotal = settlementsDraftTotal(settlement, false)
  const selectedOpenDoc = (openDocs.data ?? []).find(
    (item) => item.document_id === allocDoc
  )
  const allocationOpenAmount = selectedOpenDoc?.open_amount
  const selectedDocNumber = selectedOpenDoc?.doc_number ?? allocDoc
  const allocTrimmed = allocAmt.trim()
  const allocParsed = parseStaffMoney(allocAmt)
  const docUnavailable =
    "Outstanding document is no longer available. Choose another document."
  const allocationError = (() => {
    if (!allowAllocations) return null
    if (allocTrimmed && !allocDoc)
      return "Choose an outstanding document for the allocation amount."
    if (!allocDoc) return null
    if (openDocs.isError)
      return "Outstanding documents could not be loaded. Retry outstanding documents to check this allocation."
    if (openDocs.isPending)
      return "Loading outstanding documents to check this allocation."
    if (!allocTrimmed)
      return selectedOpenDoc
        ? `Enter an allocation amount for ${selectedOpenDoc.doc_number}.`
        : docUnavailable
    if (allocParsed === null)
      return "Allocation amount must be a number with up to 2 decimals."
    if (allocParsed === "0.00")
      return "Allocation amount must be greater than zero."
    if (allocParsed.startsWith("-"))
      return "Allocation amount must be positive."
    if (tenderTotal == null)
      return "Enter valid payment amounts before allocating."
    if (!moneyAtLeast(tenderTotal, allocParsed))
      return `Allocation amount exceeds payment tender ${tenderTotal}.`
    if (allocationOpenAmount == null) return docUnavailable
    if (!moneyAtLeast(allocationOpenAmount, allocParsed))
      return `Allocation amount exceeds open ${allocationOpenAmount} on ${selectedDocNumber}.`
    return null
  })()
  const allocationValid =
    !allocDoc ||
    (parseStaffMoney(allocAmt) != null &&
      parseStaffMoney(allocAmt) !== "0.00" &&
      !parseStaffMoney(allocAmt)?.startsWith("-") &&
      moneyAtLeast(tenderTotal ?? "", parseStaffMoney(allocAmt) ?? "") &&
      moneyAtLeast(allocationOpenAmount ?? "", parseStaffMoney(allocAmt) ?? ""))
  const canPost = Boolean(
    transactionDate.canPost &&
    periodId &&
    partyId &&
    tenderTotal &&
    hasValidSettlements(settlement, false) &&
    allocationValid &&
    (!allocAmt.trim() || allocDoc)
  )
  const allocationSummary =
    allowAllocations && allocDoc && allocAmt.trim()
      ? selectedOpenDoc
        ? `${allocAmt.trim()} to ${selectedOpenDoc.doc_number}`
        : openDocs.isError
          ? "Allocation not checked — outstanding documents could not be loaded"
          : openDocs.isPending
            ? "Allocation not checked — loading outstanding documents"
            : "Allocation unavailable — reselect the document"
      : allowAllocations
        ? "No allocation"
        : "No allocation needed"

  const chooseParty = (next: string) => {
    if (editsLocked() || (!next && (parties.isError || parties.isFetching)))
      return
    setPartyId(next)
    setAllocDoc("")
    setAllocAmt("")
  }

  const chooseAllocDoc = (next: string) => {
    if (editsLocked() || (!next && (openDocs.isError || openDocs.isFetching)))
      return
    setAllocDoc(next)
    const row = (openDocs.data ?? []).find((item) => item.document_id === next)
    setAllocAmt(row?.open_amount ?? "")
  }

  const submit = async () => {
    if (
      pendingRef.current ||
      posted ||
      sessionRuntime.getSnapshot().epoch !== taskEpoch.current
    )
      return
    if (!attemptedCommand.current && !canPost) {
      setError(
        "Open period, party, positive tender, and complete allocation required."
      )
      return
    }
    setError(null)
    pendingRef.current = true
    setPending(true)
    onBusyChange(true)
    const dispatchEpoch = taskEpoch.current
    const retrying = attemptedCommand.current !== null
    let refreshOwnerId: string | null = null
    const reportRefreshFailure = () => {
      if (
        sessionRuntime.getSnapshot().epoch === dispatchEpoch &&
        refreshOwnerId !== null &&
        postedDocumentId.current === refreshOwnerId
      )
        setError("Payment posted. Some displayed data could not refresh.")
    }
    let dispatched = false
    let succeeded = false
    try {
      // Prepare before dispatch. Explicit retry never reads today's draft or
      // date/prerequisite rules. Freeze every payload level, including key.
      const command = attemptedCommand.current ?? {
        ...(historicalOperation ? transactionDate.prepare() : {}),
        period_id: periodId,
        party_id: partyId,
        settlements: buildSettlements(settlement, false),
        allocations:
          allocDoc && allocAmt
            ? [
                {
                  document_id: allocDoc,
                  amount: parseStaffMoney(allocAmt) ?? allocAmt,
                },
              ]
            : [],
        idempotency_key: moneyKey.key,
      }
      command.settlements.forEach(Object.freeze)
      command.allocations.forEach(Object.freeze)
      Object.freeze(command.settlements)
      Object.freeze(command.allocations)
      Object.freeze(command)
      if (!retrying) {
        setAttemptedReview(
          Object.freeze({
            partyName:
              parties.data?.find((party) => party.id === command.party_id)
                ?.display_name ?? `Selected ${partyMode}`,
            period: periodLabel,
            transactionDate:
              command.transaction_date ?? transactionDate.reviewDate,
            backdateReason: command.backdate_reason ?? null,
            tenderTotal: tenderTotal!,
            allocationSummary: command.allocations.length
              ? `${command.allocations[0].amount} to ${selectedOpenDoc?.doc_number ?? "selected outstanding document"}`
              : allocationSummary,
          })
        )
      }
      attemptedCommand.current = command
      onGuardChange?.(true)
      dispatched = true
      const document = await onSubmit(command)
      if (sessionRuntime.getSnapshot().epoch !== dispatchEpoch) return
      // Missing success bodies are uncertain too (including HTTP 204).
      if (!document?.id || !document.doc_number)
        throw new Error("Posted document response is unavailable.")
      succeeded = true
      attemptedCommand.current = null
      setAttemptedReview(null)
      setUncertain(false)
      refreshOwnerId = document.id
      postedDocumentId.current = document.id
      setPosted(document)
      transactionDate.reset()
      void transactionDate.refresh().catch(reportRefreshFailure)
      setPeriodId("")
      setReviewPeriodLabel(undefined)
      resetPeriodDefault()
      setPartyId(initialPartyId ?? "")
      setAllocDoc("")
      setAllocAmt("")
      setSettlement(EMPTY_SETTLEMENT)
      moneyKey.rotate()
      setStep(0)
      queryClient.setQueryData(keys.document(document.id), document)
      for (const queryKey of [
        businessQueryKey(["documents"]),
        keys.party(command.party_id),
        keys.partyOpenDocuments(command.party_id, allocateKind ?? ""),
        keys.partyStatement(command.party_id),
        keys.cash,
        businessQueryKey(["reports"]),
        businessQueryKey(["document-balances"]),
      ]) {
        void queryClient
          .invalidateQueries({ queryKey })
          .catch(reportRefreshFailure)
      }
      toast.success(`Posted ${document.doc_number}`)
    } catch (err) {
      if (sessionRuntime.getSnapshot().epoch !== dispatchEpoch) return
      // UI/cache failure after authoritative success is not another attempt.
      // Current rejection cannot erase an older unknown; mismatch may itself
      // follow a prior commit. No reviewed-release or replacement-key escape.
      if (succeeded) {
        setError("Payment posted. Some displayed data could not refresh.")
      } else {
        const keepCommand =
          dispatched &&
          (retrying ||
            !isDefiniteRejection(err, { 400: ["unbalanced_journal"] }))
        if (!keepCommand) {
          attemptedCommand.current = null
          setAttemptedReview(null)
        }
        setUncertain(keepCommand)
        setError(err instanceof Error ? err.message : "Failed")
      }
    } finally {
      pendingRef.current = false
      if (sessionRuntime.getSnapshot().epoch === dispatchEpoch) {
        setPending(false)
        onBusyChange(false)
        onGuardChange?.(attemptedCommand.current !== null)
      }
    }
  }

  const startAnother = () => {
    if (
      editsLocked() ||
      sessionRuntime.getSnapshot().epoch !== taskEpoch.current
    )
      return
    postedDocumentId.current = null
    setPosted(null)
    setError(null)
    setStep(0)
  }

  if (hosted) return hosted
  return {
    fieldId,
    partyLabel,
    periodId,
    periodLabel,
    reviewedPeriodUnavailable,
    setPeriodId: (value) => {
      if (!editsLocked()) {
        markPeriodTouched()
        setReviewPeriodLabel(undefined)
        setPeriodId(value)
      }
    },
    partyId,
    allocDoc,
    setAllocDoc: (value) => {
      if (!editsLocked()) setAllocDoc(value)
    },
    allocAmt,
    setAllocAmt: (value) => {
      if (!editsLocked()) setAllocAmt(value)
    },
    settlement,
    setSettlement: (value) => {
      if (!editsLocked()) setSettlement(value)
    },
    transactionDate: {
      ...transactionDate,
      setDraft: (value) => {
        if (!editsLocked()) transactionDate.setDraft(value)
      },
    },
    moneyKey,
    error,
    pending,
    uncertain,
    attemptedReview,
    posted,
    step,
    setStep: (value) => {
      if (editsLocked()) return
      if (step === 0 && value > 0) {
        markPeriodTouched()
        setReviewPeriodLabel(periodLabel)
      }
      setStep(value)
    },
    parties,
    openDocs,
    tenderTotal,
    allocationError,
    allocationValid,
    allocationSummary,
    canPost,
    dirty,
    submit,
    startAnother,
    chooseParty,
    chooseAllocDoc,
  }
}

/**
 * Holds one Money task above responsive presentation. Key the host per
 * selected action (and unmount it on close) so a breakpoint keeps the
 * complete task while another action never inherits its draft.
 */
export function MoneyFormTaskHost({
  children,
  ...props
}: MoneyFormProps & { children: ReactNode }) {
  const task = useMoneyFormTask(props)
  return (
    <MoneyFormTaskContext.Provider value={task}>
      {children}
    </MoneyFormTaskContext.Provider>
  )
}

export function MoneyForm(props: MoneyFormProps) {
  const {
    description,
    partyMode,
    allowAllocations,
    submitLabel,
    historicalOperation,
  } = props
  const {
    fieldId,
    partyLabel,
    periodId,
    periodLabel,
    reviewedPeriodUnavailable,
    setPeriodId,
    partyId,
    allocDoc,
    allocAmt,
    setAllocAmt,
    settlement,
    setSettlement,
    transactionDate,
    moneyKey,
    error,
    pending,
    uncertain,
    attemptedReview,
    posted,
    step,
    setStep,
    parties,
    openDocs,
    tenderTotal,
    allocationError,
    allocationSummary,
    canPost,
    submit,
    startAnother,
    chooseParty,
    chooseAllocDoc,
  } = useMoneyFormTask(props)
  const frozenReview = pending || uncertain ? attemptedReview : null
  const reviewTender = frozenReview?.tenderTotal ?? tenderTotal

  return (
    <section className="flex max-w-[40rem] flex-1 flex-col gap-5">
      <p className="sr-only">{description}</p>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {uncertain ? (
        <Alert variant="warning">
          <AlertTitle>Payment outcome unknown</AlertTitle>
          <AlertDescription>
            The payment may already be posted. Editing and closing this task are
            locked. Use {submitLabel} to retry only the exact original payment
            with the same key. A later rejection does not resolve the earlier
            unknown outcome.
          </AlertDescription>
        </Alert>
      ) : null}
      {posted ? (
        <MoneyActionCompletion
          title={`Posted ${posted.doc_number}`}
          description="The posted document sets balances and allocations. The draft is cleared."
          document={posted}
          onStartAnother={startAnother}
        />
      ) : (
        <StepFlow
          fill
          key={moneyKey.key}
          pending={pending || uncertain}
          step={step}
          onStepChange={setStep}
          finalAction={
            <Button
              type="button"
              disabled={pending || (!uncertain && !canPost)}
              onClick={submit}
            >
              {pending ? (
                <>
                  <Spinner data-icon="inline-start" />
                  Posting…
                </>
              ) : (
                submitLabel
              )}
            </Button>
          }
          steps={[
            {
              title:
                partyMode === "customer"
                  ? "Choose customer"
                  : "Choose supplier",
              description: `Choose the ${partyMode} and an open accounting period.`,
              valid:
                uncertain ||
                pending ||
                Boolean(
                  periodId &&
                  parties.data?.some(
                    (party) =>
                      party.id === partyId &&
                      party.is_active &&
                      (partyMode === "customer"
                        ? party.is_customer
                        : party.is_supplier)
                  )
                ),
              hint: `Choose an open period and an active ${partyMode}.`,
            },
            {
              title: "Payment and allocation",
              description:
                "Record the payment and optionally apply it to an outstanding document.",
              valid: uncertain || pending || Boolean(canPost),
              hint: "Enter a positive payment, card reference if needed, and an allocation within the outstanding amount.",
            },
            {
              title: "Review payment",
              description: "Check the amount and allocation before posting.",
            },
          ]}
        >
          <StepPanel step={0}>
            {historicalOperation ? (
              <PostingDateFields
                date={transactionDate}
                idPrefix={fieldId}
                pending={pending || uncertain}
              />
            ) : null}
            <FieldGroup density="compact" layout="responsive-two-column">
              <FieldGroup density="compact">
                <PeriodField
                  id={`${fieldId}-period`}
                  value={reviewedPeriodUnavailable ? "" : periodId}
                  onChange={setPeriodId}
                />
                {reviewedPeriodUnavailable ? (
                  <p className="text-sm text-muted-foreground">
                    Selected period: {periodLabel}. It is unavailable; choose
                    another period to continue.
                  </p>
                ) : null}
              </FieldGroup>
              <Field>
                <FieldLabel htmlFor={`${fieldId}-party`}>
                  {partyLabel}
                </FieldLabel>
                <AppSelect
                  id={`${fieldId}-party`}
                  value={partyId}
                  onChange={chooseParty}
                  placeholder={`Choose ${partyMode}`}
                  options={(parties.data ?? [])
                    .filter(
                      (party) =>
                        party.is_active &&
                        (partyMode === "customer"
                          ? party.is_customer
                          : party.is_supplier)
                    )
                    .map((party) => ({
                      value: party.id,
                      label: party.display_name,
                    }))}
                  aria-describedby={`${fieldId}-party-state`}
                />
                <div id={`${fieldId}-party-state`}>
                  {parties.isFetching ? (
                    <p role="status" className="text-sm text-muted-foreground">
                      Loading {partyMode}s…
                    </p>
                  ) : parties.isError ? (
                    <Alert variant="destructive">
                      <AlertTitle>{partyLabel}s could not be loaded</AlertTitle>
                      <AlertDescription layout="inline-action">
                        Existing selection is retained. Retry to check available{" "}
                        {partyMode}s.
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            void parties.refetch()
                          }}
                        >
                          Retry {partyMode}s
                        </Button>
                      </AlertDescription>
                    </Alert>
                  ) : parties.isSuccess &&
                    !parties.data.some(
                      (party) =>
                        party.is_active &&
                        (partyMode === "customer"
                          ? party.is_customer
                          : party.is_supplier)
                    ) ? (
                    <p role="status" className="text-sm text-muted-foreground">
                      No active {partyMode}s available.
                    </p>
                  ) : null}
                </div>
              </Field>
            </FieldGroup>
          </StepPanel>
          <StepPanel step={1}>
            {historicalOperation && !frozenReview ? (
              <PostingDateNotice date={transactionDate} />
            ) : null}
            <SettlementFields
              value={settlement}
              onChange={setSettlement}
              allowOnAccount={false}
              showCashSession
            />
            {allowAllocations ? (
              <FieldGroup density="compact" layout="responsive-two-column">
                <Field>
                  <FieldLabel htmlFor={`${fieldId}-adoc`}>
                    Outstanding document
                  </FieldLabel>
                  <AppSelect
                    id={`${fieldId}-adoc`}
                    value={allocDoc}
                    onChange={chooseAllocDoc}
                    placeholder="Party-scoped open document"
                    options={(openDocs.data ?? []).map((row) => ({
                      value: row.document_id,
                      label: `${row.doc_number} · open ${row.open_amount}`,
                    }))}
                    aria-describedby={`${fieldId}-adoc-state`}
                  />
                  <div id={`${fieldId}-adoc-state`}>
                    {openDocs.isFetching ? (
                      <p
                        role="status"
                        className="text-sm text-muted-foreground"
                      >
                        Loading outstanding documents…
                      </p>
                    ) : openDocs.isError ? (
                      <Alert variant="destructive">
                        <AlertTitle>
                          Outstanding documents could not be loaded
                        </AlertTitle>
                        <AlertDescription layout="inline-action">
                          Allocation is optional. Existing selection is
                          retained; availability has not been checked.
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              void openDocs.refetch()
                            }}
                          >
                            Retry outstanding documents
                          </Button>
                        </AlertDescription>
                      </Alert>
                    ) : openDocs.isSuccess && openDocs.data.length === 0 ? (
                      <p
                        role="status"
                        className="text-sm text-muted-foreground"
                      >
                        No outstanding documents. Allocation is optional.
                      </p>
                    ) : null}
                  </div>
                </Field>
                <Field data-invalid={allocationError != null}>
                  <FieldLabel htmlFor={`${fieldId}-aamt`}>
                    Allocation amount
                  </FieldLabel>
                  <Input
                    id={`${fieldId}-aamt`}
                    value={allocAmt}
                    onChange={(event) => setAllocAmt(event.target.value)}
                    inputMode="decimal"
                    autoComplete="off"
                    aria-invalid={allocationError != null}
                    aria-describedby={
                      allocationError ? `${fieldId}-aamt-error` : undefined
                    }
                  />
                  {allocationError ? (
                    <FieldError id={`${fieldId}-aamt-error`}>
                      {allocationError}
                    </FieldError>
                  ) : null}
                </Field>
              </FieldGroup>
            ) : null}
          </StepPanel>
          <StepPanel step={2}>
            {historicalOperation && !frozenReview ? (
              <PostingDateNotice date={transactionDate} />
            ) : null}
            <PostingReview
              items={[
                ...(historicalOperation || frozenReview
                  ? [
                      {
                        label: "Transaction date",
                        value:
                          frozenReview?.transactionDate ??
                          transactionDate.reviewDate,
                      },
                      {
                        label: "Recorded time",
                        value: "Actual time when posted",
                      },
                    ]
                  : []),
                { label: "Period", value: frozenReview?.period ?? periodLabel },
                ...(frozenReview?.backdateReason
                  ? [
                      {
                        label: "Earlier date reason",
                        value: frozenReview.backdateReason,
                      },
                    ]
                  : []),
                {
                  label: partyLabel,
                  value:
                    frozenReview?.partyName ??
                    parties.data?.find((party) => party.id === partyId)
                      ?.display_name ??
                    "No party",
                },
                {
                  label: "Tender",
                  value: reviewTender ? (
                    <MoneyText value={reviewTender} />
                  ) : (
                    "Check the amount"
                  ),
                },
                {
                  label: "Allocation",
                  value: frozenReview?.allocationSummary ?? allocationSummary,
                },
                {
                  label: "Posted record",
                  value: "Posted receipt governs AR/AP and ledger.",
                },
              ]}
              warning={
                !frozenReview && (!periodId || !partyId) ? (
                  <p className="text-sm text-muted-foreground">
                    {!periodId ? "Open period required before post. " : null}
                    {!partyId ? "Party required before post." : null}
                  </p>
                ) : undefined
              }
            />
            <p className="text-sm text-muted-foreground">
              {frozenReview
                ? `Original payment details are locked. If the outcome is unknown, use ${submitLabel} to retry this exact payment, even if current date or period availability changes.`
                : "Posting creates the final financial record. Check the details before you confirm."}
            </p>
          </StepPanel>
        </StepFlow>
      )}
    </section>
  )
}

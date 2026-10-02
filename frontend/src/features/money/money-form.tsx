import {
  PostingDateFields,
  PostingDateNotice,
} from "@/components/posting-date-fields"
import { useTransactionDate } from "@/lib/use-transaction-date"
import { businessQueryKey } from "@/lib/session-runtime"
import { useStepSheetClose } from "@/hooks/use-step-sheet-close"
import { StepFlow, StepPanel } from "@/components/step-flow"
import { useEffect, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { PeriodField } from "@/components/period-field"
import { MoneyText } from "@/components/money-text"
import { PostingReview } from "@/components/posting-review"
import { SettlementFields } from "@/components/settlement-fields"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { fetchParties, fetchPartyOpenDocuments } from "@/lib/api"
import { useIdempotencyKey } from "@/lib/idempotency"
import { keys } from "@/lib/query-keys"
import { moneyAtLeast, parseStaffMoney } from "@/lib/money"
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

export function MoneyForm({
  title,
  description,
  partyMode,
  allowAllocations,
  allocateKind,
  submitLabel,
  onSubmit,
  initialPartyId,
  onBusyChange,
  onDirtyChange,
  historicalOperation,
}: {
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
  onSubmit: (
    payload: TransactionDateInput & {
      period_id: string
      party_id: string
      settlements: ReturnType<typeof buildSettlements>
      allocations: { document_id: string; amount: string }[]
      idempotency_key: string
    }
  ) => Promise<DocumentView>
}) {
  const queryClient = useQueryClient()
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
  const [periodId, setPeriodId] = useState("")
  const [partyId, setPartyId] = useState(initialPartyId ?? "")
  const [allocDoc, setAllocDoc] = useState("")
  const [allocAmt, setAllocAmt] = useState("")
  const [settlement, setSettlement] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)
  const moneyKey = useIdempotencyKey("mo")
  const transactionDate = useTransactionDate(periodId, {
    workflow: historicalOperation,
    unsupportedReason: buildSettlements(settlement, false).some(
      (entry) => entry.method !== "bank_transfer"
    )
      ? "Historical money operations require bank transfer only."
      : null,
  })
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [posted, setPosted] = useState<DocumentView | null>(null)
  const partyLabel = partyMode === "customer" ? "Customer" : "Supplier"
  const fieldId = title.toLowerCase().replace(/[^a-z0-9]+/g, "-")
  const openDocs = useQuery({
    queryKey: keys.partyOpenDocuments(partyId, allocateKind ?? ""),
    queryFn: () =>
      fetchPartyOpenDocuments(partyId, allocateKind ?? "receivable"),
    enabled: allowAllocations && Boolean(partyId && allocateKind),
  })

  useEffect(() => {
    onDirtyChange?.(
      !posted &&
        Boolean(
          transactionDate.dirty ||
          periodId ||
          partyId !== (initialPartyId ?? "") ||
          allocDoc ||
          allocAmt ||
          JSON.stringify(settlement) !== JSON.stringify(EMPTY_SETTLEMENT)
        )
    )
  }, [
    periodId,
    transactionDate.dirty,
    partyId,
    initialPartyId,
    allocDoc,
    allocAmt,
    settlement,
    posted,
    onDirtyChange,
  ])

  if (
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
  const allocationOpenAmount = (openDocs.data ?? []).find(
    (item) => item.document_id === allocDoc
  )?.open_amount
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
      ? `${allocAmt.trim()} to open document`
      : allowAllocations
        ? "No allocation"
        : "No allocation needed"

  return (
    <section className="flex max-w-[40rem] flex-1 flex-col gap-5">
      <p className="sr-only">{description}</p>
      {posted ? (
        <MoneyActionCompletion
          title={`Posted ${posted.doc_number}`}
          description="Server document governs balances and allocations. Draft cleared."
          document={posted}
          onStartAnother={() => setPosted(null)}
        />
      ) : (
        <StepFlow
          fill
          key={moneyKey.key}
          pending={pending}
          finalAction={
            <Button
              type="button"
              disabled={pending || !canPost}
              onClick={async () => {
                if (!canPost) {
                  setError(
                    "Open period, party, positive tender, and complete allocation required."
                  )
                  return
                }
                setError(null)
                setPending(true)
                onBusyChange(true)
                try {
                  const document = await onSubmit({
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
                  })
                  transactionDate.reset()
                  void transactionDate.refresh()
                  setPeriodId("")
                  setPartyId(initialPartyId ?? "")
                  setAllocDoc("")
                  setAllocAmt("")
                  setSettlement(EMPTY_SETTLEMENT)
                  moneyKey.rotate()
                  queryClient.setQueryData(keys.document(document.id), document)
                  void queryClient.invalidateQueries({
                    queryKey: businessQueryKey(["documents"]),
                  })
                  void queryClient.invalidateQueries({
                    queryKey: keys.party(partyId),
                  })
                  void queryClient.invalidateQueries({
                    queryKey: keys.partyOpenDocuments(
                      partyId,
                      allocateKind ?? ""
                    ),
                  })
                  void queryClient.invalidateQueries({
                    queryKey: keys.partyStatement(partyId),
                  })
                  void queryClient.invalidateQueries({ queryKey: keys.cash })
                  void queryClient.invalidateQueries({
                    queryKey: businessQueryKey(["reports"]),
                  })
                  void queryClient.invalidateQueries({
                    queryKey: businessQueryKey(["document-balances"]),
                  })
                  setPosted(document)
                  toast.success(`Posted ${document.doc_number}`)
                } catch (err) {
                  if (historicalOperation) void transactionDate.refresh()
                  setError(err instanceof Error ? err.message : "Failed")
                } finally {
                  setPending(false)
                  onBusyChange(false)
                }
              }}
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
              valid: Boolean(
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
              valid: Boolean(canPost),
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
                pending={pending}
              />
            ) : null}
            <FieldGroup density="compact" layout="responsive-two-column">
              <PeriodField
                id={`${fieldId}-period`}
                value={periodId}
                onChange={setPeriodId}
              />
              <Field>
                <FieldLabel htmlFor={`${fieldId}-party`}>
                  {partyLabel}
                </FieldLabel>
                <AppSelect
                  id={`${fieldId}-party`}
                  value={partyId}
                  onChange={(next) => {
                    setPartyId(next)
                    setAllocDoc("")
                    setAllocAmt("")
                  }}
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
                />
              </Field>
            </FieldGroup>
          </StepPanel>
          <StepPanel step={1}>
            {historicalOperation ? (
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
                    onChange={(next) => {
                      setAllocDoc(next)
                      const row = (openDocs.data ?? []).find(
                        (item) => item.document_id === next
                      )
                      setAllocAmt(row?.open_amount ?? "")
                    }}
                    placeholder="Party-scoped open document"
                    options={(openDocs.data ?? []).map((row) => ({
                      value: row.document_id,
                      label: `${row.doc_number} · open ${row.open_amount}`,
                    }))}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${fieldId}-aamt`}>
                    Allocation amount
                  </FieldLabel>
                  <Input
                    id={`${fieldId}-aamt`}
                    value={allocAmt}
                    onChange={(event) => setAllocAmt(event.target.value)}
                    autoComplete="off"
                  />
                </Field>
              </FieldGroup>
            ) : null}
          </StepPanel>
          <StepPanel step={2}>
            {historicalOperation ? (
              <PostingDateNotice date={transactionDate} />
            ) : null}
            <PostingReview
              items={[
                ...(historicalOperation
                  ? [
                      {
                        label: "Transaction date",
                        value: transactionDate.reviewDate,
                      },
                      {
                        label: "Recorded time",
                        value: "Actual server time when posted",
                      },
                    ]
                  : []),
                {
                  label: partyLabel,
                  value:
                    parties.data?.find((party) => party.id === partyId)
                      ?.display_name ?? "No party",
                },
                {
                  label: "Tender",
                  value: tenderTotal ? (
                    <MoneyText value={tenderTotal} />
                  ) : (
                    "invalid"
                  ),
                },
                { label: "Allocation", value: allocationSummary },
                {
                  label: "Server truth",
                  value: "Posted receipt governs AR/AP and ledger.",
                },
              ]}
              warning={
                !periodId || !partyId ? (
                  <p className="text-sm text-muted-foreground">
                    {!periodId ? "Open period required before post. " : null}
                    {!partyId ? "Party required before post." : null}
                  </p>
                ) : undefined
              }
            />
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}

            <p className="text-sm text-muted-foreground">
              Posting creates the final financial record. Check the details
              before you confirm.
            </p>
          </StepPanel>
        </StepFlow>
      )}
    </section>
  )
}

import { useBusinessAction } from "@/lib/use-business-action"
import { StepFlow, StepPanel } from "@/components/step-flow"
import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "@/lib/toast"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { DatabaseLinesTotals } from "@/components/database/database-lines-table"
import { useRetainedPostingGuard } from "@/components/command-palette/retained-posting-guard"
import { MoneyText } from "@/components/money-text"
import { PeriodField } from "@/components/period-field"
import { PostingReview } from "@/components/posting-review"
import { SectionTitle } from "@/components/workspace-heading"
import { ErrorAlert } from "@/components/query-state"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  fetchAccounts,
  fetchOpenPeriods,
  fetchPeriods,
  postJournal,
} from "@/lib/api"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import { useIdempotencyKey } from "@/lib/idempotency"
import { useBusinessToday } from "@/lib/use-business-today"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { isDefiniteRejection } from "@/lib/http"
import { BusinessScopeChangedError } from "@/lib/business-scope"
import { sessionRuntime } from "@/lib/session-runtime"
import { isRecord } from "@/lib/utils"
import {
  addMoney,
  isMoneyString,
  moneyEqual,
  moneyPositive,
  zeroMoney,
} from "@/lib/money"
import { journalAmount, validJournalSide } from "./accounting-model"
import { JournalLinesTable, type JournalLineDraft } from "./journal-lines-table"

type JournalCommand = Readonly<{
  idempotency_key: string
  period_id: string
  memo: string
  lines: readonly Readonly<{
    account_id: string
    debit: string
    credit: string
  }>[]
}>
type JournalReviewIdentity = Readonly<{
  periodName: string | undefined
  accounts: readonly [
    Readonly<{ code: string; name: string }> | undefined,
    Readonly<{ code: string; name: string }> | undefined,
  ]
}>

function journalIdentity(label: string | undefined, id: string, code?: string) {
  return label ? (
    <>
      {code ? (
        <>
          <bdi dir="ltr">{code}</bdi>{" "}
        </>
      ) : null}
      <bdi>{label}</bdi> (<bdi dir="ltr">{id}</bdi>)
    </>
  ) : (
    <bdi dir="ltr">{id}</bdi>
  )
}

type JournalAttempt = Readonly<{
  command: JournalCommand
  inFlight: boolean
  uncertain: boolean
  posted: boolean
}>

function assertPostedJournal(
  value: unknown,
  command: JournalCommand
): asserts value is { id: string } {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    !value.id.trim() ||
    value.id !== value.id.trim() ||
    typeof value.document_id !== "string" ||
    !value.document_id.trim() ||
    value.document_id !== value.document_id.trim() ||
    value.id === value.document_id ||
    value.period_id !== command.period_id ||
    value.memo !== command.memo ||
    typeof value.posted_at !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
      value.posted_at
    ) ||
    !Number.isFinite(Date.parse(value.posted_at)) ||
    !Array.isArray(value.lines) ||
    !value.lines.every((line: unknown, index: number) => {
      const input = command.lines[index]
      return (
        isRecord(line) &&
        input !== undefined &&
        line.line_no === index + 1 &&
        line.account_id === input.account_id &&
        typeof line.debit === "string" &&
        isMoneyString(line.debit) &&
        moneyEqual(line.debit, input.debit) &&
        typeof line.credit === "string" &&
        isMoneyString(line.credit) &&
        moneyEqual(line.credit, input.credit) &&
        line.party_id === null &&
        line.memo === ""
      )
    }) ||
    value.lines.length !== command.lines.length
  ) {
    throw new Error(
      "We couldn't confirm the original journal entry was saved. Check the journal list before trying again."
    )
  }
}

export function JournalPanel({
  onBusyChange,
}: { onBusyChange?: (busy: boolean) => void } = {}) {
  const businessAction = useBusinessAction()
  const queryClient = useQueryClient()
  // Observe the directories already loaded by the fields without issuing GETs.
  const periods = useQuery({
    queryKey: keys.periods,
    queryFn: fetchPeriods,
    enabled: false,
  })
  const openPeriods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: false,
  })
  const accounts = useQuery({
    queryKey: keys.accounts,
    queryFn: fetchAccounts,
    enabled: false,
  })
  const [mountedAuthority] = useState(() => sessionRuntime.capture(true))
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  // Leaving mid-post must not leave the view tabs locked.
  useEffect(() => () => onBusyChange?.(false), [onBusyChange])
  const isCurrent = useCallback(() => {
    if (!mounted.current) return false
    try {
      mountedAuthority.assertCurrent()
      return true
    } catch (error) {
      if (error instanceof BusinessScopeChangedError) return false
      throw error
    }
  }, [mountedAuthority])

  const [periodId, setPeriodId] = useState("")
  const [memo, setMemo] = useState("")
  const [a1, setA1] = useState("")
  const [d1, setD1] = useState(zeroMoney)
  const [c1, setC1] = useState(zeroMoney)
  const [a2, setA2] = useState("")
  const [d2, setD2] = useState(zeroMoney)
  const [c2, setC2] = useState(zeroMoney)
  const journalKey = useIdempotencyKey("je")
  const [pending, setPending] = useState(false)
  const attemptRef = useRef<JournalAttempt | null>(null)
  const [retainedCommand, setRetainedCommand] = useState<JournalCommand | null>(
    null
  )
  const [retainedReviewIdentity, setRetainedReviewIdentity] =
    useState<JournalReviewIdentity | null>(null)
  const accountIdentity = (
    accountId: string
  ): Readonly<{ code: string; name: string }> | undefined => {
    const account = accounts.data?.find((entry) => entry.id === accountId)
    return account
      ? Object.freeze({ code: account.code, name: account.name })
      : undefined
  }
  const reviewIdentity: JournalReviewIdentity = retainedReviewIdentity ?? {
    periodName:
      openPeriods.data?.find((period) => period.id === periodId)?.name ??
      periods.data?.find((period) => period.id === periodId)?.name,
    accounts: [accountIdentity(a1), accountIdentity(a2)],
  }
  const [uncertain, setUncertain] = useState(false)
  const [postingError, setPostingError] = useState<unknown>(null)
  const [step, setStep] = useState(0)
  const locked = pending || uncertain
  const changeStep = useCallback(
    (nextStep: number) => {
      if (
        !isCurrent() ||
        attemptRef.current?.inFlight ||
        attemptRef.current?.uncertain ||
        attemptRef.current?.posted
      )
        return
      setStep(nextStep)
    },
    [isCurrent]
  )
  const [postedJournalId, setPostedJournalId] = useState<string | null>(null)
  // Default the period to the one holding the shop's business date (FU-01).
  const businessToday = useBusinessToday()
  const { markTouched: markPeriodTouched } = useDefaultPeriod({
    periods: openPeriods.data,
    effectiveDate: businessToday,
    value: periodId,
    onChange: setPeriodId,
    locked: locked || postedJournalId !== null,
  })

  const changeLine = (
    id: string,
    patch: Partial<Omit<JournalLineDraft, "id">>
  ) => {
    const first = id === "1"
    if (patch.account !== undefined) (first ? setA1 : setA2)(patch.account)
    if (patch.debit !== undefined) (first ? setD1 : setD2)(patch.debit)
    if (patch.credit !== undefined) (first ? setC1 : setC2)(patch.credit)
  }

  const debitTotal = (() => {
    try {
      const left = retainedCommand?.lines[0]?.debit ?? journalAmount(d1)
      const right = retainedCommand?.lines[1]?.debit ?? journalAmount(d2)
      if (!left || !right) {
        return null
      }
      return addMoney(left, right)
    } catch {
      return null
    }
  })()
  const creditTotal = (() => {
    try {
      const left = retainedCommand?.lines[0]?.credit ?? journalAmount(c1)
      const right = retainedCommand?.lines[1]?.credit ?? journalAmount(c2)
      if (!left || !right) {
        return null
      }
      return addMoney(left, right)
    } catch {
      return null
    }
  })()
  const balanced =
    debitTotal && creditTotal ? moneyEqual(debitTotal, creditTotal) : false
  const valid = Boolean(
    periodId &&
    a1 &&
    a2 &&
    balanced &&
    moneyPositive(debitTotal ?? "") &&
    validJournalSide(d1, c1) &&
    validJournalSide(d2, c2)
  )

  // Leaving with an unconfirmed entry could have it posted twice.
  useRetainedPostingGuard(() =>
    Boolean(attemptRef.current && !attemptRef.current.posted)
  )

  const submitJournal = async () => {
    if (
      !isCurrent() ||
      attemptRef.current?.inFlight ||
      attemptRef.current?.posted
    )
      return
    let attempt = attemptRef.current
    if (!attempt) {
      if (!valid) return
      const debit1 = journalAmount(d1)
      const credit1 = journalAmount(c1)
      const debit2 = journalAmount(d2)
      const credit2 = journalAmount(c2)
      if (!debit1 || !credit1 || !debit2 || !credit2) return
      const command: JournalCommand = Object.freeze({
        idempotency_key: journalKey.key,
        period_id: periodId,
        memo,
        lines: Object.freeze([
          Object.freeze({ account_id: a1, debit: debit1, credit: credit1 }),
          Object.freeze({ account_id: a2, debit: debit2, credit: credit2 }),
        ]),
      })
      attempt = { command, inFlight: false, uncertain: false, posted: false }
      attemptRef.current = attempt
      setRetainedCommand(command)
      setRetainedReviewIdentity(
        Object.freeze({
          periodName: reviewIdentity.periodName,
          accounts: Object.freeze([
            reviewIdentity.accounts[0],
            reviewIdentity.accounts[1],
          ] as const),
        })
      )
    }
    const activeAttempt: JournalAttempt = { ...attempt, inFlight: true }
    attemptRef.current = activeAttempt
    onBusyChange?.(true)
    setPending(true)
    setPostingError(null)
    try {
      const journal = await businessAction(() =>
        postJournal(activeAttempt.command)
      )
      if (!isCurrent() || attemptRef.current !== activeAttempt) return
      assertPostedJournal(journal, activeAttempt.command)
      attemptRef.current = { ...activeAttempt, posted: true, uncertain: false }
      setUncertain(false)
      journalKey.rotate()
      setPostedJournalId(journal.id)
      toast.success("Journal saved.")
      // Reports, statements and Home totals now include the journal.
      void refreshAfterPosting(queryClient).then((refreshed) => {
        if (!refreshed)
          toast.warning(
            "Journal posted. Reload the page to see the latest details."
          )
      })
    } catch (error) {
      if (!isCurrent() || attemptRef.current !== activeAttempt) return
      if (
        !activeAttempt.uncertain &&
        isDefiniteRejection(error, { 400: ["unbalanced_journal"] })
      ) {
        attemptRef.current = null
        setRetainedCommand(null)
        setRetainedReviewIdentity(null)
        setUncertain(false)
      } else {
        attemptRef.current = { ...activeAttempt, uncertain: true }
        setUncertain(true)
      }
      setPostingError(error)
    } finally {
      if (
        isCurrent() &&
        (attemptRef.current?.command === activeAttempt.command ||
          attemptRef.current === null)
      ) {
        if (attemptRef.current) {
          attemptRef.current = { ...attemptRef.current, inFlight: false }
        }
        setPending(false)
        onBusyChange?.(attemptRef.current?.uncertain ?? false)
      }
    }
  }

  if (postedJournalId) {
    return (
      <section className="flex flex-col gap-4">
        <header className="flex flex-col gap-1">
          <SectionTitle>Journal posted</SectionTitle>
          <p className="text-sm text-muted-foreground">
            The ledger now uses journal <bdi dir="ltr">{postedJournalId}</bdi>{" "}
            as the posted record.
          </p>
        </header>
        <Button
          type="button"
          onClick={() => {
            if (!isCurrent() || attemptRef.current?.inFlight) return
            attemptRef.current = null
            setRetainedCommand(null)
            setRetainedReviewIdentity(null)
            setPostingError(null)
            setUncertain(false)
            setStep(0)
            setPostedJournalId(null)
          }}
        >
          Post another journal
        </Button>
      </section>
    )
  }

  return (
    <section className="flex flex-col gap-4">
      {postingError ? (
        <ErrorAlert
          error={postingError}
          title={
            uncertain
              ? "We couldn't confirm the entry was saved"
              : "Entry not saved"
          }
        />
      ) : null}
      {uncertain ? (
        <p
          id="journal-retry-description"
          className="text-sm text-muted-foreground"
        >
          The entry may already be saved. Keep the original accounting period,
          accounts and amounts, then try again — it won't be saved twice. Do not
          enter a replacement.
        </p>
      ) : null}
      <StepFlow
        step={step}
        onStepChange={changeStep}
        finalAction={
          <Button
            type="button"
            disabled={pending}
            onClick={submitJournal}
            aria-describedby={
              uncertain ? "journal-retry-description" : undefined
            }
          >
            {pending ? (
              <>
                <Spinner data-icon="inline-start" />
                Posting…
              </>
            ) : uncertain ? (
              "Try again"
            ) : (
              "Post journal"
            )}
          </Button>
        }
        key={journalKey.key}
        pending={locked}
        steps={[
          {
            title: "Journal entries",
            description:
              "Choose the accounting period and enter the balanced journal lines.",
            valid: retainedCommand !== null || valid,
            hint: "Choose an accounting period and two accounts. Each line needs a positive debit or credit, and totals must balance.",
          },
          {
            title: "Review journal",
            description: "Confirm both totals before posting to the ledger.",
          },
        ]}
      >
        <StepPanel step={0}>
          <PeriodField
            id="je-period"
            value={periodId}
            onChange={(value) => {
              markPeriodTouched()
              setPeriodId(value)
            }}
          />
          <Field>
            <FieldLabel htmlFor="je-memo">Memo</FieldLabel>
            <Input
              id="je-memo"
              value={memo}
              onChange={(event) => setMemo(event.target.value)}
              maxLength={500}
              autoComplete="off"
            />
          </Field>
          <JournalLinesTable
            label="Journal lines"
            storageKey="kawave.journal-lines"
            idPrefix="je"
            manualOnly
            readOnly={locked}
            lines={[
              { id: "1", account: a1, debit: d1, credit: c1 },
              { id: "2", account: a2, debit: d2, credit: c2 },
            ]}
            onChange={changeLine}
            totals={
              <DatabaseLinesTotals
                rows={[
                  {
                    label: "Debit total",
                    value: debitTotal ? <MoneyText value={debitTotal} /> : "—",
                  },
                  {
                    label: "Credit total",
                    value: creditTotal ? (
                      <MoneyText value={creditTotal} />
                    ) : (
                      "—"
                    ),
                  },
                ]}
              />
            }
          />
        </StepPanel>
        <StepPanel step={1}>
          <PostingReview
            items={[
              {
                label: "Period",
                value: journalIdentity(
                  reviewIdentity.periodName,
                  retainedCommand?.period_id ?? periodId
                ),
              },
              { label: "Memo", value: (retainedCommand?.memo ?? memo) || "—" },
              {
                label: "Account 1",
                value: journalIdentity(
                  reviewIdentity.accounts[0]?.name,
                  retainedCommand?.lines[0]?.account_id ?? a1,
                  reviewIdentity.accounts[0]?.code
                ),
              },
              {
                label: "Account 2",
                value: journalIdentity(
                  reviewIdentity.accounts[1]?.name,
                  retainedCommand?.lines[1]?.account_id ?? a2,
                  reviewIdentity.accounts[1]?.code
                ),
              },
              {
                label: "Debit total",
                value: debitTotal ? <MoneyText value={debitTotal} /> : "—",
              },
              {
                label: "Credit total",
                value: creditTotal ? <MoneyText value={creditTotal} /> : "—",
              },
              {
                label: "Balanced",
                value: balanced ? (
                  <Badge variant="secondary">Matches</Badge>
                ) : (
                  <Badge variant="outline">Not yet</Badge>
                ),
              },
              {
                label: "After posting",
                value: "Posted journal governs ledger.",
              },
            ]}
            warning={
              !periodId || !a1 || !a2 ? (
                <p className="text-sm text-muted-foreground">
                  {!periodId
                    ? "Choose an open accounting period before posting. "
                    : null}
                  {!a1 || !a2 ? "Two accounts required." : null}
                </p>
              ) : undefined
            }
          />
        </StepPanel>
      </StepFlow>
    </section>
  )
}

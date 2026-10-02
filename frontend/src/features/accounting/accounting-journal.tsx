import { useBusinessAction } from "@/lib/use-business-action"
import { StepFlow, StepPanel } from "@/components/step-flow"
import { useEffect, useState } from "react"
import { toast } from "sonner"

import { AccountField } from "@/components/account-field"
import { MoneyText } from "@/components/money-text"
import { PeriodField } from "@/components/period-field"
import { PostingReview } from "@/components/posting-review"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { postJournal } from "@/lib/api"
import { useIdempotencyKey } from "@/lib/idempotency"
import { addMoney, moneyEqual, parseStaffMoney } from "@/lib/money"
import { validJournalSide } from "./accounting-model"

export function JournalPanel({
  onBusyChange,
}: { onBusyChange?: (busy: boolean) => void } = {}) {
  const businessAction = useBusinessAction()

  const [periodId, setPeriodId] = useState("")
  const [memo, setMemo] = useState("")
  const [a1, setA1] = useState("")
  const [d1, setD1] = useState("0.00")
  const [c1, setC1] = useState("0.00")
  const [a2, setA2] = useState("")
  const [d2, setD2] = useState("0.00")
  const [c2, setC2] = useState("0.00")
  const journalKey = useIdempotencyKey("je")
  const [pending, setPending] = useState(false)
  useEffect(() => {
    onBusyChange?.(pending)
  }, [pending, onBusyChange])
  const [postedJournalId, setPostedJournalId] = useState<string | null>(null)

  const debitTotal = (() => {
    try {
      const left = parseStaffMoney(d1.trim() || "0.00")
      const right = parseStaffMoney(d2.trim() || "0.00")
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
      const left = parseStaffMoney(c1.trim() || "0.00")
      const right = parseStaffMoney(c2.trim() || "0.00")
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

  if (postedJournalId) {
    return (
      <section className="flex flex-col gap-5">
        <header className="flex flex-col gap-1">
          <h2 className="font-heading text-lg font-semibold">Journal posted</h2>
          <p className="text-sm text-muted-foreground">
            The ledger now uses journal {postedJournalId} as server truth.
          </p>
        </header>
        <Button type="button" onClick={() => setPostedJournalId(null)}>
          Post another journal
        </Button>
      </section>
    )
  }

  return (
    <section className="flex flex-col gap-5">
      <StepFlow
        finalAction={
          <Button
            type="button"
            disabled={pending}
            onClick={async () => {
              setPending(true)
              try {
                const journal = await businessAction(() =>
                  postJournal({
                    idempotency_key: journalKey.key,
                    period_id: periodId,
                    memo,
                    lines: [
                      { account_id: a1, debit: d1, credit: c1 },
                      { account_id: a2, debit: d2, credit: c2 },
                    ],
                  })
                )
                journalKey.rotate()
                setPostedJournalId(journal.id)
                toast.success(`Journal ${journal.id}`)
              } catch (error) {
                toast.error(error instanceof Error ? error.message : "Failed")
              } finally {
                setPending(false)
              }
            }}
          >
            {pending ? (
              <>
                <Spinner data-icon="inline-start" />
                Posting…
              </>
            ) : (
              "Post journal"
            )}
          </Button>
        }
        key={journalKey.key}
        pending={pending}
        steps={[
          {
            title: "Journal entries",
            description:
              "Choose the period and enter the balanced journal lines.",
            valid: Boolean(
              periodId &&
              a1 &&
              a2 &&
              balanced &&
              debitTotal !== "0.00" &&
              validJournalSide(d1, c1) &&
              validJournalSide(d2, c2)
            ),
            hint: "Choose a period and two accounts. Each line needs a positive debit or credit, and totals must balance.",
          },
          {
            title: "Review journal",
            description: "Confirm both totals before posting to the ledger.",
          },
        ]}
      >
        <StepPanel step={0}>
          <PeriodField id="je-period" value={periodId} onChange={setPeriodId} />
          <Field>
            <FieldLabel htmlFor="je-memo">Memo</FieldLabel>
            <Input
              id="je-memo"
              value={memo}
              onChange={(event) => setMemo(event.target.value)}
              autoComplete="off"
            />
          </Field>
          <FieldGroup density="compact" className="grid lg:grid-cols-3">
            <AccountField
              id="je-a1"
              label="Account 1"
              value={a1}
              onChange={setA1}
              manualOnly
            />
            <Field>
              <FieldLabel htmlFor="je-d1">Debit 1</FieldLabel>
              <Input
                id="je-d1"
                value={d1}
                onChange={(event) => setD1(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="je-c1">Credit 1</FieldLabel>
              <Input
                id="je-c1"
                value={c1}
                onChange={(event) => setC1(event.target.value)}
              />
            </Field>
            <AccountField
              id="je-a2"
              label="Account 2"
              value={a2}
              onChange={setA2}
              manualOnly
            />
            <Field>
              <FieldLabel htmlFor="je-d2">Debit 2</FieldLabel>
              <Input
                id="je-d2"
                value={d2}
                onChange={(event) => setD2(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="je-c2">Credit 2</FieldLabel>
              <Input
                id="je-c2"
                value={c2}
                onChange={(event) => setC2(event.target.value)}
                autoComplete="off"
              />
            </Field>
          </FieldGroup>
        </StepPanel>
        <StepPanel step={1}>
          <PostingReview
            items={[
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
                  <Badge variant="secondary">Match</Badge>
                ) : (
                  <Badge variant="outline">Must match</Badge>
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
                  {!periodId ? "Open period required before post. " : null}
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

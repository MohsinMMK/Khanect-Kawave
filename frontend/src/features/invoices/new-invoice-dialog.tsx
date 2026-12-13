import { useId, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { ErrorAlert } from "@/components/query-state"
import { ConvertToInvoiceSheet } from "@/features/quotes/convert-to-invoice-sheet"
import { CustomerCombobox } from "@/features/parties/customer-combobox"
import { fetchParties, fetchSalesWorkItem } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { formatMoney } from "@/lib/money"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import { formatShopDay } from "@/lib/shop-time"
import { toast } from "@/lib/toast"
import type { SalesWorkFulfillmentResult, SalesWorkItem } from "@/lib/types"
import { StepSegments } from "@/components/step-segments"

import { fetchInvoiceSources, invoiceKpiKeys } from "./invoices-kpi-api"

/** The draft note keeps at most this many characters. */
const MEMO_LIMIT = 500

type Step = 1 | 2 | 3

const STEP_TITLES: Record<Step, string> = {
  1: "Who is this invoice for?",
  2: "Pick a customer",
  3: "How should it start?",
}

/**
 * New invoice (owner decision, 12 Dec 2026): three short steps before the
 * editor. Step 1 asks who the invoice is for, with an optional private
 * note (kept as the draft's internal memo, never printed); step 2 asks for
 * the customer when only a note was given (empty is a walk-in customer);
 * step 3 starts from a blank invoice or one of the customer's approved
 * quotes (the quote's own Convert to invoice). Sales
 * already on the customer's account only show as a way to their page:
 * there is no way yet to gather them on one invoice.
 */
export function NewInvoiceDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const ids = useId()
  const [step, setStep] = useState<Step>(1)
  const [description, setDescription] = useState("")
  // Whether step 2 was shown, so Back from step 3 retraces it.
  const [askedCustomer, setAskedCustomer] = useState(false)
  const [partyId, setPartyId] = useState<string | null>(null)
  const [source, setSource] = useState("blank")
  const [opening, setOpening] = useState(false)
  const [openError, setOpenError] = useState(false)
  const [convert, setConvert] = useState<SalesWorkItem | null>(null)

  const parties = useQuery({
    queryKey: keys.parties,
    queryFn: fetchParties,
    enabled: open,
  })
  const customer = parties.data?.find((party) => party.id === partyId)
  const sources = useQuery({
    queryKey: invoiceKpiKeys.sources(partyId ?? ""),
    queryFn: ({ signal }) => fetchInvoiceSources(partyId!, signal),
    enabled: open && step === 3 && Boolean(partyId),
    retry: false,
  })
  const quotes = sources.data?.approved_quotes ?? []
  const onAccount = sources.data?.unpaid_counter_sales

  function reset() {
    setStep(1)
    setDescription("")
    setAskedCustomer(false)
    setPartyId(null)
    setSource("blank")
    setOpenError(false)
  }

  /** A new customer has their own quotes: start again from Blank. */
  function chooseCustomer(next: string | null) {
    setPartyId(next)
    setSource("blank")
  }

  function close() {
    onOpenChange(false)
    reset()
  }

  function next() {
    if (step === 1) {
      setAskedCustomer(!partyId)
      setStep(partyId ? 3 : 2)
    } else if (step === 2) setStep(3)
  }

  function back() {
    if (step === 3) setStep(askedCustomer ? 2 : 1)
    else if (step === 2) setStep(1)
  }

  async function start() {
    if (source === "blank") {
      const memo = description.trim().slice(0, MEMO_LIMIT)
      close()
      void navigate({
        to: "/invoices/new",
        search: {
          ...(partyId ? { customer: partyId } : {}),
          ...(memo ? { memo } : {}),
        },
      })
      return
    }
    const workId = source.replace(/^quote:/, "")
    setOpening(true)
    setOpenError(false)
    try {
      const work = await queryClient.fetchQuery({
        queryKey: keys.salesWorkItem(workId),
        queryFn: () => fetchSalesWorkItem(workId),
      })
      close()
      setConvert(work)
    } catch {
      setOpenError(true)
    } finally {
      setOpening(false)
    }
  }

  async function posted(result: SalesWorkFulfillmentResult) {
    queryClient.setQueryData(
      keys.salesWorkItem(result.work_item.id),
      result.work_item
    )
    const refreshed = await refreshAfterPosting(queryClient)
    if (!refreshed)
      toast.warning("Invoice saved. Reload the page to see the latest details.")
  }

  const canNext = step === 1 ? Boolean(description.trim() || partyId) : true

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (next) onOpenChange(true)
          else close()
        }}
      >
        <DialogContent size="lg" bottomStickOnMobile>
          <DialogHeader>
            <StepSegments
              label="Step"
              count={3}
              current={step}
              text={`Step ${step} of 3`}
              className="me-6 mb-2"
            />
            <DialogTitle>{STEP_TITLES[step]}</DialogTitle>
            <DialogDescription className="sr-only">
              New invoice, step {step} of 3
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-6 md:grid-cols-[14rem_1fr]">
              <BlankPreview customer={customer?.display_name ?? null} />
              <div className="flex min-w-0 flex-col gap-4">
                {step === 1 ? (
                  <>
                    <CustomerCombobox
                      value={partyId}
                      onChange={chooseCustomer}
                      parties={parties.data ?? []}
                      disabled={parties.isPending}
                      canAdd={can(user, "party_write")}
                    />
                    <Field>
                      <FieldLabel htmlFor={`${ids}-about`}>
                        Note for yourself
                      </FieldLabel>
                      <Textarea
                        id={`${ids}-about`}
                        aria-describedby={`${ids}-about-hint`}
                        value={description}
                        maxLength={MEMO_LIMIT}
                        placeholder="Shop fit-out for March, two visits"
                        onChange={(event) => setDescription(event.target.value)}
                      />
                      <FieldDescription id={`${ids}-about-hint`}>
                        Not printed on the invoice
                      </FieldDescription>
                    </Field>
                  </>
                ) : null}
                {step === 2 ? (
                  <CustomerCombobox
                    value={partyId}
                    onChange={chooseCustomer}
                    parties={parties.data ?? []}
                    disabled={parties.isPending}
                    canAdd={can(user, "party_write")}
                    description="Leave empty for a walk-in customer"
                  />
                ) : null}
                {step === 3 ? (
                  <>
                    {sources.isError ? (
                      <ErrorAlert
                        error={sources.error}
                        title="Could not load quotes"
                        recovery="The customer's quotes could not be loaded. Try again."
                        onRetry={() => void sources.refetch()}
                        isRetrying={sources.isFetching}
                      />
                    ) : null}
                    <RadioGroup
                      aria-label="Start from"
                      value={source}
                      onValueChange={(value) => setSource(String(value))}
                    >
                      <SourceOption
                        value="blank"
                        title="Blank invoice"
                        note="Add the lines yourself."
                      />
                      {partyId && sources.isPending ? (
                        <Skeleton className="h-12 w-full" />
                      ) : null}
                      {quotes.map((quote) => (
                        <SourceOption
                          key={quote.work_item_id}
                          value={`quote:${quote.work_item_id}`}
                          title={`From quote ${quote.number}${
                            quote.revision_number
                              ? ` v${quote.revision_number}`
                              : ""
                          }`}
                          note={[
                            formatMoney(quote.total),
                            quote.approved_at
                              ? `approved ${formatShopDay(quote.approved_at)}`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        />
                      ))}
                    </RadioGroup>
                    {partyId && onAccount && onAccount.count > 0 ? (
                      <p className="text-sm text-muted-foreground">
                        {onAccount.count === 1
                          ? "1 sale is"
                          : `${onAccount.count} sales are`}{" "}
                        on the account ({formatMoney(onAccount.total)}).{" "}
                        <Button
                          variant="link"
                          size="inline-link"
                          nativeButton={false}
                          render={
                            <Link
                              to="/customers/$customerId"
                              params={{ customerId: partyId }}
                              onClick={close}
                            />
                          }
                        >
                          See them on the customer
                        </Button>
                      </p>
                    ) : null}
                    {openError ? (
                      <Alert variant="destructive">
                        <AlertDescription>
                          The quote could not be opened. Try again.
                        </AlertDescription>
                      </Alert>
                    ) : null}
                  </>
                ) : null}
              </div>
            </div>
          </DialogPanel>
          <DialogFooter>
            {step === 1 && !canNext ? (
              <p
                id={`${ids}-next-reason`}
                className="order-last text-sm text-muted-foreground sm:order-first sm:me-auto sm:self-center"
              >
                Choose a customer or write a note to continue.
              </p>
            ) : null}
            {step > 1 ? (
              <Button variant="ghost" onClick={back}>
                Back
              </Button>
            ) : (
              <Button variant="ghost" onClick={close}>
                Cancel
              </Button>
            )}
            {step < 3 ? (
              <Button
                disabled={!canNext}
                aria-describedby={
                  step === 1 && !canNext ? `${ids}-next-reason` : undefined
                }
                onClick={next}
              >
                Next
              </Button>
            ) : (
              <Button disabled={opening} onClick={() => void start()}>
                {source === "blank" ? "Open invoice" : "Convert to invoice"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {convert ? (
        <ConvertToInvoiceSheet
          key={convert.id}
          open
          onOpenChange={(next) => {
            if (!next) setConvert(null)
          }}
          work={convert}
          onPosted={posted}
        />
      ) : null}
    </>
  )
}

function SourceOption({
  value,
  title,
  note,
}: {
  value: string
  title: string
  note: string
}) {
  const id = useId()
  // The shared choice card (FieldLabel around a horizontal Field).
  return (
    <FieldLabel htmlFor={id}>
      <Field orientation="horizontal">
        <FieldContent>
          <FieldTitle>{title}</FieldTitle>
          <FieldDescription>{note}</FieldDescription>
        </FieldContent>
        <RadioGroupItem id={id} value={value} />
      </Field>
    </FieldLabel>
  )
}

/** The invoice as it will start: a blank page that fills in as you go. */
function BlankPreview({ customer }: { customer: string | null }) {
  return (
    <div
      aria-hidden="true"
      data-slot="new-invoice-preview"
      className="hidden aspect-[1/1.3] flex-col gap-3 border bg-muted/40 p-4 text-xs md:flex"
    >
      <span className="text-sm font-medium">Invoice</span>
      <span className="text-muted-foreground">Bill to</span>
      <span className={customer ? undefined : "text-muted-foreground"}>
        {customer ?? "—"}
      </span>
      <span className="mt-auto border-t pt-2 text-muted-foreground">
        No lines yet
      </span>
    </div>
  )
}

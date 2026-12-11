import { useId, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"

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
import { cn } from "@/lib/utils"

import { fetchInvoiceSources, invoiceKpiKeys } from "./invoices-kpi-api"

/** The draft note keeps at most this many characters. */
const MEMO_LIMIT = 500

type Step = 1 | 2 | 3

const STEP_TITLES: Record<Step, string> = {
  1: "What's this invoice for?",
  2: "Who is it for?",
  3: "How should it start?",
}

/**
 * New invoice (owner decision, 12 Dec 2026): three short steps before the
 * editor. Step 1 takes a few words about the invoice, kept as the draft's
 * internal note, or the customer; step 2 asks for the customer when only
 * words were given; step 3 starts from one of the customer's approved
 * quotes (the quote's own Convert to invoice) or a blank invoice. Sales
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
    if (step === 1) setStep(partyId ? 3 : 2)
    else if (step === 2) setStep(3)
  }

  function back() {
    if (step === 3) setStep(partyId && !description.trim() ? 1 : 2)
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
            <StepBar step={step} />
            <DialogTitle>{STEP_TITLES[step]}</DialogTitle>
            <DialogDescription className="sr-only">
              New invoice, step {step} of 3
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-6 md:grid-cols-[14rem_1fr]">
              <BlankPreview
                customer={customer?.display_name ?? null}
                description={description.trim()}
              />
              <div className="flex min-w-0 flex-col gap-4">
                {step === 1 ? (
                  <>
                    <Field>
                      <FieldLabel htmlFor={`${ids}-about`}>
                        Describe it
                      </FieldLabel>
                      <Textarea
                        id={`${ids}-about`}
                        value={description}
                        maxLength={MEMO_LIMIT}
                        placeholder="Shop fit-out for March, two visits"
                        onChange={(event) => setDescription(event.target.value)}
                      />
                    </Field>
                    <p className="text-sm text-muted-foreground">
                      Or pick the customer.
                    </p>
                    <CustomerCombobox
                      value={partyId}
                      onChange={chooseCustomer}
                      parties={parties.data ?? []}
                      disabled={parties.isPending}
                      canAdd={can(user, "party_write")}
                    />
                  </>
                ) : null}
                {step === 2 ? (
                  <CustomerCombobox
                    value={partyId}
                    onChange={chooseCustomer}
                    parties={parties.data ?? []}
                    disabled={parties.isPending}
                    canAdd={can(user, "party_write")}
                  />
                ) : null}
                {step === 3 ? (
                  <>
                    {sources.isError ? (
                      <div
                        role="alert"
                        className="flex items-center justify-between gap-3 text-sm"
                      >
                        <span>The customer's quotes could not be loaded.</span>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void sources.refetch()}
                        >
                          Retry
                        </Button>
                      </div>
                    ) : null}
                    <RadioGroup
                      aria-label="Start from"
                      value={source}
                      onValueChange={(value) => setSource(String(value))}
                    >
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
                      <SourceOption
                        value="blank"
                        title="Blank invoice"
                        note="Add the lines yourself."
                      />
                    </RadioGroup>
                    {partyId && onAccount && onAccount.count > 0 ? (
                      <p className="text-sm text-muted-foreground">
                        {onAccount.count === 1
                          ? "1 sale is"
                          : `${onAccount.count} sales are`}{" "}
                        on the account ({formatMoney(onAccount.total)}).{" "}
                        <Link
                          to="/customers/$customerId"
                          params={{ customerId: partyId }}
                          className="text-foreground underline underline-offset-4"
                          onClick={close}
                        >
                          See them on the customer
                        </Link>
                      </p>
                    ) : null}
                    {openError ? (
                      <p role="alert" className="text-sm text-destructive">
                        The quote could not be opened. Try again.
                      </p>
                    ) : null}
                  </>
                ) : null}
              </div>
            </div>
          </DialogPanel>
          <DialogFooter>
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
              <Button disabled={!canNext} onClick={next}>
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

/** Three bars: the steps done and the open one are filled. */
function StepBar({ step }: { step: Step }) {
  return (
    <div
      role="progressbar"
      aria-label="Step"
      aria-valuemin={1}
      aria-valuemax={3}
      aria-valuenow={step}
      aria-valuetext={`Step ${step} of 3`}
      data-slot="new-invoice-steps"
      className="mb-2 flex items-center gap-1"
    >
      {([1, 2, 3] as const).map((place) => (
        <span
          key={place}
          className={cn(
            "h-1 flex-1 rounded-full",
            place <= step ? "bg-foreground" : "bg-muted"
          )}
        />
      ))}
      <span className="ms-2 text-xs text-muted-foreground tabular-nums">
        {step}/3
      </span>
    </div>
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
function BlankPreview({
  customer,
  description,
}: {
  customer: string | null
  description: string
}) {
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
      {description ? (
        <span className="line-clamp-4 break-words text-muted-foreground">
          {description}
        </span>
      ) : null}
      <span className="mt-auto border-t pt-2 text-muted-foreground">
        No lines yet
      </span>
    </div>
  )
}

import { GiftIcon, Money03Icon } from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"
import { useEffect, useId, useMemo, useState } from "react"
import { toast } from "@/lib/toast"

import { AppSelect } from "@/components/app-select"
import { DatePickerField } from "@/components/date-picker-field"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { characterCount, hasControlCharacter } from "@/lib/profile-api"
import { DEFAULT_SHOP_ZONE } from "@/lib/shop-time"

import { ConsoleActionDialog, ConsoleActionSheet } from "./console-action"
import { AiTextField } from "./console-ai-fields"
import {
  aiAmount,
  aiLastDay,
  AI_METHOD_KEYS,
  aiMonthsLabel,
  aiPaidUntil,
  aiPlainAmount,
  aiPlanPrice,
  aiPlanTerms,
  aiReversalMoves,
  aiReversedIds,
  aiTermDates,
  aiTypedAmount,
} from "./console-ai-model"
import { aiActionWords, sendOrReread, wholeNumber } from "./console-ai-write"
import {
  CONSOLE_AI_METHODS,
  consoleGone,
  consoleKeys,
  fetchConsoleAi,
  fetchConsoleShopAi,
  fetchConsoleShops,
  giveConsoleAiQuestions,
  recordConsoleAiPayment,
  reverseConsoleAiPayment,
  type ConsoleAiMethod,
  type ConsoleAiPayment,
  type ConsoleAiPaymentWrite,
  type ConsoleAiPlan,
  type ConsoleAiReversed,
  type ConsoleShopAi,
  type ConsoleTableAction,
} from "./console-api"
import {
  consoleToday,
  formatConsoleDate,
  formatConsoleNumber,
  useConsoleWords,
  type ConsoleWords,
} from "./console-format"
import { useConsoleEnded, useConsoleOperator } from "./console-session"
import { useRefreshAi } from "./console-shop-hooks"
import { useNow } from "./use-now"

const REFERENCE_MAX_CHARS = 120
const GIFT_QUESTIONS_MAX = 100_000
const GIFT_DAYS_MAX = 366

/** The shop an AI action is for. */
export type AiActionShop = { business_id: string; shop_name: string }

const SAVE_WORDS = aiActionWords(
  "console.ai.payment.title",
  "console.ai.payment.description",
  "console.ai.payment.submit"
)
const SWITCH_ON_WORDS = aiActionWords(
  "console.ai.payment.title",
  "console.ai.payment.description",
  "console.ai.payment.submitOn"
)

/**
 * What was on record when the shop was chosen. The sheet keeps it: a reread
 * behind an open sheet must not change the payment being sent, because a
 * retry after a lost answer has to be the same request.
 */
type Basis = {
  business_id: string
  ai: ConsoleShopAi
  plans: readonly ConsoleAiPlan[]
}

/** What the operator typed or chose; null still shows the suggested value. */
type PaymentForm = {
  businessId: string
  planId: string | null
  months: number | null
  amount: string | null
  method: ConsoleAiMethod
  reference: string
  receivedOn: string
  start: ConsoleAiPaymentWrite["start"]
}

type PaymentProblems = Partial<
  Record<
    "shop" | "plan" | "months" | "amount" | "reference" | "receivedOn",
    string
  >
>

function emptyPayment(businessId: string, today: string): PaymentForm {
  return {
    businessId,
    planId: null,
    months: null,
    amount: null,
    method: "bank_transfer",
    reference: "",
    receivedOn: today,
    start: "after_current",
  }
}

/**
 * The form with its suggestions filled in: the shop's open request, else
 * the plan it paid for last, and the matching price until an amount is typed.
 */
function filledPayment(form: PaymentForm, basis: Basis | null) {
  if (!basis) return null
  const { ai, plans } = basis
  const reversed = aiReversedIds(ai.payments)
  const last = ai.payments
    .filter((payment) => payment.kind === "plan" && !reversed.has(payment.id))
    .reduce<ConsoleAiPayment | null>(
      (latest, payment) =>
        latest &&
        Date.parse(latest.created_at) >= Date.parse(payment.created_at)
          ? latest
          : payment,
      null
    )
  const planId = form.planId ?? ai.request?.plan_id ?? last?.plan_id ?? ""
  const plan = plans.find((item) => item.id === planId) ?? null
  const asked = ai.request?.plan_id === plan?.id ? ai.request : null
  const terms: number[] = plan ? aiPlanTerms(plan) : []
  // A length the owner already asked for stays, even when its price was removed.
  if (asked && plan?.kind === "plan" && !terms.includes(asked.months))
    terms.push(asked.months)
  const suggested =
    asked?.months ??
    (last?.plan_id === plan?.id ? last?.months : null) ??
    (terms.length === 1 ? terms[0] : null)
  const wanted = form.months ?? suggested
  const months = !plan
    ? null
    : plan.kind === "extra"
      ? 1
      : wanted !== null && terms.includes(wanted)
        ? wanted
        : null
  const matches =
    asked !== null && (plan?.kind === "extra" || asked.months === months)
  const currency = matches ? asked.currency : (plan?.currency ?? "")
  const price = matches
    ? asked.amount
    : plan && months !== null
      ? aiPlanPrice(plan, months)
      : null
  return {
    plan,
    terms: terms.sort((a, b) => a - b),
    months,
    currency,
    amount: form.amount ?? (price ? aiPlainAmount(price, currency) : ""),
    questions: matches ? asked.questions : (plan?.questions ?? 0),
    // Paying another plan or length still answers the request; a pack bought
    // beside a plan request, or the other way, leaves it waiting.
    request: ai.request?.kind === plan?.kind ? ai.request : null,
  }
}

/**
 * Record money a shop paid for AI. The shop's open request, or what it paid
 * for last, fills in the plan, the length and the amount; the box above the
 * reason says in words which days it pays for before anything is saved.
 */
export function AiPaymentSheet({
  shop,
  open,
  onClose,
}: {
  /** The shop it is for; left out, the sheet asks. */
  shop: AiActionShop | null
  open: boolean
  onClose: () => void
}) {
  const words = useConsoleWords()
  const { t, language } = words
  const operator = useConsoleOperator()
  const timeZone = operator?.time_zone ?? DEFAULT_SHOP_ZONE
  const ended = useConsoleEnded()
  const refresh = useRefreshAi()
  const id = useId().replace(/[^\w-]/g, "")
  const now = useNow()
  const today = consoleToday(timeZone, new Date(now))
  const [form, setForm] = useState(() =>
    emptyPayment(shop?.business_id ?? "", today)
  )
  const [problems, setProblems] = useState<PaymentProblems>({})
  const [basis, setBasis] = useState<Basis | null>(null)
  const [wasOpen, setWasOpen] = useState(false)
  const [fixedShop, setFixedShop] = useState(shop)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setForm(emptyPayment(shop?.business_id ?? "", today))
      setFixedShop(shop)
      setProblems({})
      setBasis(null)
    }
  }

  const ai = useQuery({
    queryKey: consoleKeys.ai,
    queryFn: ({ signal }) => fetchConsoleAi(signal),
    enabled: open,
    retry: false,
  })
  const shops = useQuery({
    queryKey: consoleKeys.shops,
    queryFn: ({ signal }) => fetchConsoleShops(signal),
    enabled: open && fixedShop === null,
    retry: false,
  })
  const detail = useQuery({
    queryKey: consoleKeys.shopAi(form.businessId),
    queryFn: ({ signal }) => fetchConsoleShopAi(form.businessId, signal),
    enabled: open && form.businessId !== "",
    // Always the latest record, never one kept from an earlier visit.
    staleTime: 0,
    retry: false,
  })
  const gone = [ai.error, shops.error, detail.error].some(consoleGone)
  useEffect(() => {
    if (open && gone) ended()
  }, [ended, open, gone])

  let current = basis
  if (
    open &&
    form.businessId &&
    basis?.business_id !== form.businessId &&
    detail.data &&
    !detail.isFetching &&
    ai.data
  ) {
    current = {
      business_id: form.businessId,
      ai: detail.data,
      plans: ai.data.plans,
    }
    setBasis(current)
  }
  if (current?.business_id !== form.businessId) current = null

  const filled = filledPayment(form, current)
  const names = useMemo(
    () =>
      new Map(
        (shops.data?.shops ?? [])
          .filter((item) => item.status === "ready" && !item.closed_at)
          .map((item) => [item.business_id, item.shop_name])
      ),
    [shops.data]
  )
  const shopIds = useMemo(() => [...names.keys()], [names])

  const update = (patch: Partial<PaymentForm>) =>
    setForm((value) => ({ ...value, ...patch }))
  const clear = (...keys: (keyof PaymentProblems)[]) =>
    setProblems((value) => {
      const next = { ...value }
      for (const key of keys) delete next[key]
      return next
    })

  // A plan's months and days follow the shop's clock, not the operator's.
  const shopZone = current?.ai.time_zone ?? timeZone
  // Never behind the record just read.
  const termsNow = Math.max(now, detail.dataUpdatedAt)
  const paidUntil = current
    ? aiPaidUntil(current.ai.allowances, termsNow)
    : null
  // A pack and a first term have nothing to wait for.
  const mayWait = filled?.plan?.kind === "plan" && paidUntil !== null
  // The server starts it now when nothing runs. Decided there, as this clock
  // can be behind a term that has just begun.
  const start = form.start

  const amount = filled ? aiTypedAmount(filled.amount, filled.currency) : null
  const write: ConsoleAiPaymentWrite | null =
    filled?.plan && filled.months !== null && amount !== null
      ? {
          plan_id: filled.plan.id,
          months: filled.months,
          amount,
          currency: filled.currency,
          method: form.method,
          reference: form.reference.trim(),
          received_on: form.receivedOn,
          ...(filled.request ? { request_id: filled.request.id } : {}),
          start,
        }
      : null

  function check(): boolean {
    const next: PaymentProblems = {}
    const reference = form.reference.trim()
    if (!form.businessId) next.shop = t("console.ai.payment.shopRequired")
    else if (filled) {
      if (!filled.plan) next.plan = t("console.ai.payment.planRequired")
      else if (filled.months === null)
        next.months = t("console.ai.payment.monthsRequired")
      if (filled.plan && amount === null)
        next.amount = t("console.ai.payment.amountInvalid", {
          currency: filled.currency,
        })
    }
    if (
      characterCount(reference) > REFERENCE_MAX_CHARS ||
      hasControlCharacter(reference)
    )
      next.reference = t("console.ai.payment.referenceInvalid", {
        max: REFERENCE_MAX_CHARS,
      })
    if (!form.receivedOn || form.receivedOn > today)
      next.receivedOn = t("console.ai.payment.receivedInvalid")
    setProblems(next)
    return Object.keys(next).length === 0 && write !== null
  }

  async function run(action: ConsoleTableAction) {
    if (!write) return
    await sendOrReread(
      () => recordConsoleAiPayment(form.businessId, write, action),
      refresh
    )
    toast.success(t("console.ai.payment.done"))
    onClose()
    await refresh()
  }

  const sheetWords = current?.ai.payer === "off" ? SWITCH_ON_WORDS : SAVE_WORDS
  const loadError = [ai, detail].find((query) => query.isError && !query.data)

  return (
    <ConsoleActionSheet
      icon={Money03Icon}
      words={sheetWords}
      title={t(sheetWords.title)}
      description={t(sheetWords.description)}
      open={open}
      onOpenChange={(value) => {
        if (!value) onClose()
      }}
      run={run}
      check={check}
      payload={{ businessId: form.businessId, write }}
      dirty={
        form.planId !== null ||
        form.months !== null ||
        form.amount !== null ||
        form.reference !== ""
      }
      fields={(locked) => (
        <>
          <Field data-invalid={problems.shop ? true : undefined}>
            <FieldLabel htmlFor={`${id}-shop`}>
              {t("console.ai.shop")}
            </FieldLabel>
            {fixedShop ? (
              <Input id={`${id}-shop`} value={fixedShop.shop_name} readOnly />
            ) : (
              <Combobox<string>
                autoHighlight
                items={shopIds}
                value={form.businessId || null}
                onValueChange={(businessId) => {
                  // Another shop starts from its own request and plan.
                  setForm((value) => ({
                    ...emptyPayment(businessId ?? "", today),
                    method: value.method,
                    reference: value.reference,
                    receivedOn: value.receivedOn,
                  }))
                  clear("shop", "plan", "months", "amount")
                }}
                itemToStringLabel={(shopId) => names.get(shopId) ?? shopId}
                disabled={locked}
              >
                <ComboboxInput
                  id={`${id}-shop`}
                  className="w-full"
                  placeholder={t("console.ai.payment.shopChoose")}
                  triggerLabel={t("console.ai.payment.shopShow")}
                  aria-invalid={problems.shop ? true : undefined}
                  aria-describedby={
                    problems.shop ? `${id}-shop-error` : undefined
                  }
                />
                <ComboboxContent>
                  <ComboboxEmpty>
                    {shops.isPending
                      ? t("console.ai.payment.shopsLoading")
                      : t("console.ai.payment.shopsNone")}
                  </ComboboxEmpty>
                  <ComboboxList>
                    {(shopId: string) => (
                      <ComboboxItem key={shopId} value={shopId}>
                        {names.get(shopId)}
                      </ComboboxItem>
                    )}
                  </ComboboxList>
                </ComboboxContent>
              </Combobox>
            )}
            <FieldError id={`${id}-shop-error`}>{problems.shop}</FieldError>
          </Field>
          {shops.isError && fixedShop === null && !consoleGone(shops.error) ? (
            <ErrorAlert
              error={shops.error}
              title={t("console.ai.payment.shopsFailed")}
              onRetry={() => void shops.refetch()}
              isRetrying={shops.isFetching}
            />
          ) : null}
          {!form.businessId ? null : filled && current ? (
            <PaymentFields
              id={id}
              form={form}
              filled={filled}
              plans={current.plans}
              problems={problems}
              today={today}
              mayWait={mayWait}
              locked={locked}
              words={words}
              onChange={(patch, ...keys) => {
                update(patch)
                clear(...keys)
              }}
            />
          ) : loadError && !gone ? (
            <ErrorAlert
              error={loadError.error}
              title={t("console.ai.loadFailed")}
              onRetry={() => void loadError.refetch()}
              isRetrying={loadError.isFetching}
            />
          ) : (
            <LoadingBlock label={t("console.ai.loading")} />
          )}
          {filled?.plan && filled.months !== null && current ? (
            <PaymentMeaning
              title={t("console.ai.payment.runs", {
                ...termWords(
                  aiTermDates({
                    kind: filled.plan.kind,
                    months: filled.months,
                    start,
                    allowances: current.ai.allowances,
                    now: termsNow,
                    timeZone: shopZone,
                  })
                ),
              })}
              lines={[
                filled.plan.kind === "extra"
                  ? t("console.ai.payment.extraMeaning", {
                      count: formatConsoleNumber(filled.questions, language),
                    })
                  : t("console.ai.payment.planMeaning", {
                      count: formatConsoleNumber(filled.questions, language),
                    }),
                mayWait
                  ? t(
                      start === "now"
                        ? "console.ai.payment.beside"
                        : "console.ai.payment.after"
                    )
                  : null,
                filled.request
                  ? t("console.ai.payment.closes", {
                      code: filled.request.code,
                    })
                  : null,
                current.ai.payer === "own_key"
                  ? t("console.ai.payment.ownKey")
                  : null,
              ]}
            />
          ) : null}
        </>
      )}
    />
  )

  function termWords({ starts, ends }: { starts: number; ends: number }) {
    return {
      start: formatConsoleDate(
        new Date(starts).toISOString(),
        language,
        shopZone
      ),
      end: aiLastDay(ends, language, shopZone),
    }
  }
}

/** What saving will do, in words, right above the reason. */
function PaymentMeaning({
  title,
  lines,
}: {
  title: string
  lines: readonly (string | null)[]
}) {
  return (
    <Alert role="status">
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        {lines
          .filter((line) => line !== null)
          .map((line) => (
            <p key={line}>{line}</p>
          ))}
      </AlertDescription>
    </Alert>
  )
}

/** What was paid for and how, once the shop's records are known. */
function PaymentFields({
  id,
  form,
  filled,
  plans,
  problems,
  today,
  mayWait,
  locked,
  words: { t, language },
  onChange,
}: {
  id: string
  form: PaymentForm
  filled: NonNullable<ReturnType<typeof filledPayment>>
  plans: readonly ConsoleAiPlan[]
  problems: PaymentProblems
  today: string
  /** Paid days are still running, so the new ones may wait or start now. */
  mayWait: boolean
  locked: boolean
  words: ConsoleWords
  onChange: (
    patch: Partial<PaymentForm>,
    ...solved: (keyof PaymentProblems)[]
  ) => void
}) {
  const planLabel = (plan: ConsoleAiPlan) => {
    const name = t("console.ai.payment.planOption", {
      name: plan.name,
      count: formatConsoleNumber(plan.questions, language),
    })
    return plan.offered ? name : t("console.ai.payment.planOff", { plan: name })
  }
  // What is sold now comes first; an old plan can still be paid for.
  const choices = [...plans].sort(
    (a, b) => Number(b.offered) - Number(a.offered) || a.position - b.position
  )
  return (
    <>
      <Field data-invalid={problems.plan ? true : undefined}>
        <FieldLabel htmlFor={`${id}-plan`}>{t("console.ai.plan")}</FieldLabel>
        <AppSelect
          id={`${id}-plan`}
          value={filled.plan?.id ?? ""}
          disabled={locked || choices.length === 0}
          placeholder={t(
            choices.length === 0
              ? "console.ai.payment.planNone"
              : "console.ai.payment.planChoose"
          )}
          aria-invalid={problems.plan ? true : undefined}
          aria-describedby={problems.plan ? `${id}-plan-error` : undefined}
          options={choices.map((plan) => ({
            value: plan.id,
            label: planLabel(plan),
          }))}
          // Another plan has its own price, so a typed amount goes with the old one.
          onChange={(planId) =>
            onChange(
              { planId, months: null, amount: null },
              "plan",
              "months",
              "amount"
            )
          }
        />
        <FieldError id={`${id}-plan-error`}>{problems.plan}</FieldError>
      </Field>
      {filled.plan?.kind === "plan" ? (
        <Field data-invalid={problems.months ? true : undefined}>
          <FieldLabel htmlFor={`${id}-months`}>
            {t("console.ai.paidFor")}
          </FieldLabel>
          <AppSelect
            id={`${id}-months`}
            value={filled.months === null ? "" : String(filled.months)}
            disabled={locked}
            placeholder={t("console.ai.payment.monthsChoose")}
            aria-invalid={problems.months ? true : undefined}
            aria-describedby={
              problems.months ? `${id}-months-error` : undefined
            }
            options={filled.terms.map((months) => ({
              value: String(months),
              label: aiMonthsLabel(months, t),
            }))}
            onChange={(months) =>
              onChange(
                { months: Number(months), amount: null },
                "months",
                "amount"
              )
            }
          />
          <FieldError id={`${id}-months-error`}>{problems.months}</FieldError>
        </Field>
      ) : null}
      {filled.plan ? (
        <AiTextField
          id={`${id}-amount`}
          label={t("console.ai.payment.amount")}
          unit={filled.currency}
          inputMode="decimal"
          value={filled.amount}
          locked={locked}
          problem={problems.amount}
          onChange={(amount) => onChange({ amount }, "amount")}
        />
      ) : null}
      <Field>
        <FieldLabel htmlFor={`${id}-method`}>
          {t("console.ai.payment.method")}
        </FieldLabel>
        <AppSelect
          id={`${id}-method`}
          value={form.method}
          disabled={locked}
          placeholder={t("console.ai.payment.method")}
          options={CONSOLE_AI_METHODS.map((method) => ({
            value: method,
            label: t(AI_METHOD_KEYS[method]),
          }))}
          onChange={(method) => onChange({ method: method as ConsoleAiMethod })}
        />
      </Field>
      <AiTextField
        id={`${id}-reference`}
        label={t("console.ai.payment.reference")}
        placeholder={t("console.ai.payment.referenceHint")}
        value={form.reference}
        locked={locked}
        problem={problems.reference}
        onChange={(reference) => onChange({ reference }, "reference")}
      />
      <div className="flex min-w-0 flex-col gap-2">
        <DatePickerField
          id={`${id}-received`}
          label={t("console.ai.payment.received")}
          value={form.receivedOn}
          maxDate={today}
          today={today}
          clearable={false}
          disabled={locked}
          aria-invalid={problems.receivedOn ? true : undefined}
          aria-describedby={
            problems.receivedOn ? `${id}-received-error` : undefined
          }
          onChange={(receivedOn) => onChange({ receivedOn }, "receivedOn")}
        />
        <FieldError id={`${id}-received-error`}>
          {problems.receivedOn}
        </FieldError>
      </div>
      {mayWait ? (
        <Field>
          <FieldLabel htmlFor={`${id}-start`}>
            {t("console.ai.payment.start")}
          </FieldLabel>
          <AppSelect
            id={`${id}-start`}
            value={form.start}
            disabled={locked}
            placeholder={t("console.ai.payment.start")}
            options={[
              {
                value: "after_current",
                label: t("console.ai.payment.startAfter"),
              },
              { value: "now", label: t("console.ai.payment.startNow") },
            ]}
            onChange={(start) =>
              onChange({ start: start as PaymentForm["start"] })
            }
          />
        </Field>
      ) : null}
    </>
  )
}

const MOVED_TOAST_MS = 12_000

const REVERSE_WORDS = aiActionWords(
  "console.ai.reverse.title",
  "console.ai.reverse.description",
  "console.ai.reverse.submit",
  true
)

/**
 * Correct a mistyped payment: the payment stays on record, a reversal is
 * added and the questions it gave stop from that moment. Plans paid after it
 * that have not started move forward: said before, with the new dates after.
 */
export function AiReverseDialog({
  shop,
  payment,
  ai,
  loadedAt,
  timeZone,
  onClose,
}: {
  shop: AiActionShop
  payment: ConsoleAiPayment | null
  ai: ConsoleShopAi
  /** When `ai` was read. */
  loadedAt: number
  /** The shop's own, which its plan months follow. */
  timeZone: string
  onClose: () => void
}) {
  const { t, language } = useConsoleWords()
  const refresh = useRefreshAi()
  const now = useNow(loadedAt)
  const moves = payment
    ? aiReversalMoves(ai.allowances, payment.id, now)
    : false
  // Keeps its words while the dialog closes.
  const [shown, setShown] = useState({ payment, moves })
  if (payment && (payment !== shown.payment || moves !== shown.moves))
    setShown({ payment, moves })
  const amount = shown.payment
    ? aiAmount(shown.payment.amount, shown.payment.currency)
    : ""

  /** "Standard now runs 17 Dec 2026 to 16 Jan 2027.", one for each plan moved. */
  const movedWords = (moved: ConsoleAiReversed["moved"]) =>
    moved
      .map((term) =>
        t("console.ai.reverse.moved", {
          plan:
            ai.payments.find((item) => item.id === term.payment_id)
              ?.plan_name ?? t("console.ai.kind.plan"),
          start: formatConsoleDate(term.starts_at, language, timeZone),
          end: aiLastDay(term.ends_at, language, timeZone),
        })
      )
      .join(" ")

  async function run(action: ConsoleTableAction) {
    if (!payment) return
    const { moved } = await sendOrReread(
      () => reverseConsoleAiPayment(shop.business_id, payment.id, action),
      refresh
    )
    if (moved.length > 0)
      toast.success(t("console.ai.reverse.done"), {
        description: movedWords(moved),
        // Dates take longer to read than one short line.
        duration: MOVED_TOAST_MS,
      })
    else toast.success(t("console.ai.reverse.done"))
    onClose()
    await refresh()
  }

  return (
    <ConsoleActionDialog
      words={REVERSE_WORDS}
      title={t(REVERSE_WORDS.title, { amount })}
      description={[
        t(REVERSE_WORDS.description, { name: shop.shop_name }),
        ...(shown.moves ? [t("console.ai.reverse.moves")] : []),
      ].join(" ")}
      open={payment !== null}
      onOpenChange={(value) => {
        if (!value) onClose()
      }}
      run={run}
    />
  )
}

const GIFT_WORDS = aiActionWords(
  "console.ai.gift.title",
  "console.ai.gift.description",
  "console.ai.gift.submit"
)

/** Give a shop free questions that last a number of days from today. */
export function AiGiftSheet({
  shop,
  onClose,
}: {
  shop: AiActionShop | null
  onClose: () => void
}) {
  const { t } = useConsoleWords()
  const refresh = useRefreshAi()
  const id = useId().replace(/[^\w-]/g, "")
  const [shown, setShown] = useState(shop)
  const [wasOpen, setWasOpen] = useState(false)
  const [questions, setQuestions] = useState("")
  const [days, setDays] = useState("30")
  const [problems, setProblems] = useState<{
    questions?: string
    days?: string
  }>({})
  const open = shop !== null
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setShown(shop)
      setQuestions("")
      setDays("30")
      setProblems({})
    }
  }
  const gift = {
    questions: wholeNumber(questions, 1, GIFT_QUESTIONS_MAX),
    days: wholeNumber(days, 1, GIFT_DAYS_MAX),
  }

  function check(): boolean {
    const next: typeof problems = {}
    if (gift.questions === null)
      next.questions = t("console.ai.wholeNumber", {
        min: 1,
        max: GIFT_QUESTIONS_MAX.toLocaleString("en-GB"),
      })
    if (gift.days === null)
      next.days = t("console.ai.wholeNumber", { min: 1, max: GIFT_DAYS_MAX })
    setProblems(next)
    return Object.keys(next).length === 0
  }

  async function run(action: ConsoleTableAction) {
    if (!shop || gift.questions === null || gift.days === null) return
    const { questions: count, days: length } = gift
    await sendOrReread(
      () => giveConsoleAiQuestions(shop.business_id, count, length, action),
      refresh
    )
    toast.success(t("console.ai.gift.done"))
    onClose()
    await refresh()
  }

  return (
    <ConsoleActionSheet
      icon={GiftIcon}
      words={GIFT_WORDS}
      title={t(GIFT_WORDS.title, { name: shown?.shop_name ?? "" })}
      description={t(GIFT_WORDS.description)}
      open={open}
      onOpenChange={(value) => {
        if (!value) onClose()
      }}
      run={run}
      check={check}
      payload={{ businessId: shop?.business_id, ...gift }}
      dirty={questions !== "" || days !== "30"}
      fields={(locked) => (
        <>
          <AiTextField
            id={`${id}-questions`}
            label={t("console.ai.questions")}
            autoFocus
            inputMode="numeric"
            value={questions}
            locked={locked}
            problem={problems.questions}
            onChange={(value) => {
              setQuestions(value)
              setProblems((all) => ({ ...all, questions: undefined }))
            }}
          />
          <AiTextField
            id={`${id}-days`}
            label={t("console.ai.gift.days")}
            inputMode="numeric"
            value={days}
            locked={locked}
            problem={problems.days}
            onChange={(value) => {
              setDays(value)
              setProblems((all) => ({ ...all, days: undefined }))
            }}
          />
        </>
      )}
    />
  )
}

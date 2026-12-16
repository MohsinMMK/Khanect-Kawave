import { SparklesIcon } from "@hugeicons/core-free-icons"
import { useId, useState } from "react"
import { toast } from "@/lib/toast"

import { AppSelect } from "@/components/app-select"
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { characterCount, hasControlCharacter } from "@/lib/profile-api"

import { ConsoleActionSheet } from "./console-action"
import { AiTextField } from "./console-ai-fields"
import {
  AI_CURRENCIES,
  AI_TERMS,
  aiMonthsLabel,
  aiPlainAmount,
  aiTypedAmount,
  type AiTerm,
} from "./console-ai-model"
import {
  AI_QUESTIONS_MAX,
  aiActionWords,
  sendOrReread,
  wholeNumber,
} from "./console-ai-write"
import {
  createConsoleAiPlan,
  updateConsoleAiPlan,
  updateConsoleAiService,
  type ConsoleAiPlan,
  type ConsoleAiPlanKind,
  type ConsoleAiPlanWrite,
  type ConsoleAiService,
  type ConsoleTableAction,
} from "./console-api"
import { useConsoleWords } from "./console-format"
import { useRefreshAi } from "./console-shop-hooks"

const PLAN_NAME_MAX_CHARS = 60
const POSITION_MAX = 10_000
const HOW_TO_PAY_MAX_CHARS = 2_000
const DAILY_MAX = 1_000_000

const CREATE_WORDS = aiActionWords(
  "console.ai.planForm.new",
  "console.ai.planForm.newDescription",
  "console.ai.planForm.create"
)
const EDIT_WORDS = aiActionWords(
  "console.plans.edit.title",
  "console.ai.planForm.editDescription",
  "console.ai.planForm.save"
)

export type AiPlanEditing =
  | { kind: "create"; position: number }
  | { kind: "edit"; plan: ConsoleAiPlan }

type PlanForm = {
  kind: ConsoleAiPlanKind
  name: string
  questions: string
  currency: string
  prices: Record<AiTerm, string>
  offered: boolean
  position: string
}

type PlanProblems = Partial<
  Record<"name" | "questions" | "currency" | "position" | AiTerm, string>
>

function planForm(editing: AiPlanEditing): PlanForm {
  const plan = editing.kind === "edit" ? editing.plan : null
  const price = (value: string | null | undefined) =>
    plan && value ? aiPlainAmount(value, plan.currency) : ""
  return {
    kind: plan?.kind ?? "plan",
    name: plan?.name ?? "",
    questions: plan ? String(plan.questions) : "",
    currency: plan?.currency ?? "QAR",
    prices: {
      1: price(plan?.price_1),
      6: price(plan?.price_6),
      12: price(plan?.price_12),
    },
    offered: plan?.offered ?? true,
    position: String(
      editing.kind === "edit" ? editing.plan.position : editing.position
    ),
  }
}

/**
 * Add or change what shops can buy: a monthly plan with a price for each
 * length, or an extra pack with one price. Changing one changes what is sold
 * from now on; what a shop already paid for stays as it was.
 */
export function AiPlanSheet({
  editing,
  onClose,
}: {
  editing: AiPlanEditing | null
  onClose: () => void
}) {
  const { t } = useConsoleWords()
  const refresh = useRefreshAi()
  const id = useId().replace(/[^\w-]/g, "")
  // What was opened, version included; it stays while the sheet closes.
  const [shown, setShown] = useState<AiPlanEditing>(
    editing ?? { kind: "create", position: 1 }
  )
  const [opened, setOpened] = useState(editing)
  const [form, setForm] = useState(() => planForm(shown))
  const [first, setFirst] = useState(form)
  const [problems, setProblems] = useState<PlanProblems>({})
  if (editing !== opened) {
    setOpened(editing)
    if (editing) {
      const next = planForm(editing)
      setShown(editing)
      setForm(next)
      setFirst(next)
      setProblems({})
    }
  }
  const plan = shown.kind === "edit" ? shown.plan : null
  const words = plan ? EDIT_WORDS : CREATE_WORDS
  const isPack = form.kind === "extra"
  const terms: readonly AiTerm[] = isPack ? [1] : AI_TERMS

  const update = (
    patch: Partial<PlanForm>,
    ...solved: (keyof PlanProblems)[]
  ) => {
    setForm((value) => ({ ...value, ...patch }))
    setProblems((value) => {
      const next = { ...value }
      for (const key of solved) delete next[key]
      return next
    })
  }

  function check(): boolean {
    const next: PlanProblems = {}
    const name = form.name.trim()
    if (!name) next.name = t("console.plans.nameRequired")
    else if (
      characterCount(name) > PLAN_NAME_MAX_CHARS ||
      hasControlCharacter(name)
    )
      next.name = t("console.plans.nameTooLong")
    if (wholeNumber(form.questions, 1, AI_QUESTIONS_MAX) === null)
      next.questions = t("console.ai.wholeNumber", {
        min: 1,
        max: AI_QUESTIONS_MAX.toLocaleString("en-GB"),
      })
    if (!AI_CURRENCIES.has(form.currency))
      next.currency = t("console.ai.planForm.currencyRequired")
    for (const months of terms)
      if (
        form.prices[months].trim() &&
        aiTypedAmount(form.prices[months], form.currency) === null
      )
        next[months] = t("console.ai.planForm.priceInvalid", {
          currency: form.currency,
        })
    if (form.offered && terms.every((months) => !form.prices[months].trim()))
      next[1] = t(
        isPack
          ? "console.ai.planForm.priceRequired"
          : "console.ai.planForm.onePrice"
      )
    if (wholeNumber(form.position, 0, POSITION_MAX) === null)
      next.position = t("console.ai.wholeNumber", {
        min: 0,
        max: POSITION_MAX.toLocaleString("en-GB"),
      })
    setProblems(next)
    return Object.keys(next).length === 0
  }

  function planWrite(): ConsoleAiPlanWrite {
    const price = (months: AiTerm) =>
      terms.includes(months)
        ? aiTypedAmount(form.prices[months], form.currency)
        : null
    return {
      kind: form.kind,
      name: form.name.trim(),
      questions: Number(form.questions.trim()),
      currency: form.currency,
      price_1: price(1),
      price_6: price(6),
      price_12: price(12),
      offered: form.offered,
      position: Number(form.position.trim()),
    }
  }

  async function run(action: ConsoleTableAction) {
    const write = planWrite()
    await sendOrReread(
      () =>
        plan
          ? updateConsoleAiPlan(plan.id, write, plan.version, action)
          : createConsoleAiPlan(write, action),
      refresh
    )
    toast.success(
      t(plan ? "console.ai.planForm.saved" : "console.ai.planForm.created")
    )
    onClose()
    await refresh()
  }

  return (
    <ConsoleActionSheet
      icon={SparklesIcon}
      words={words}
      title={t(words.title, { name: plan?.name ?? "" })}
      description={t(words.description)}
      open={editing !== null}
      onOpenChange={(value) => {
        if (!value) onClose()
      }}
      run={run}
      check={check}
      payload={form}
      dirty={JSON.stringify(form) !== JSON.stringify(first)}
      fields={(locked) => (
        <>
          {plan ? null : (
            <Field>
              <FieldLabel htmlFor={`${id}-kind`}>
                {t("console.ai.planForm.kind")}
              </FieldLabel>
              <AppSelect
                id={`${id}-kind`}
                value={form.kind}
                disabled={locked}
                placeholder={t("console.ai.planForm.kind")}
                options={[
                  { value: "plan", label: t("console.ai.kind.plan") },
                  { value: "extra", label: t("console.ai.kind.extra") },
                ]}
                onChange={(kind) =>
                  update({ kind: kind as ConsoleAiPlanKind }, 1, 6, 12)
                }
              />
            </Field>
          )}
          <AiTextField
            id={`${id}-name`}
            label={t("console.plans.name")}
            autoFocus
            value={form.name}
            locked={locked}
            problem={problems.name}
            onChange={(name) => update({ name }, "name")}
          />
          <AiTextField
            id={`${id}-questions`}
            label={t(
              isPack
                ? "console.ai.questions"
                : "console.ai.planForm.questionsMonth"
            )}
            hint={isPack ? t("console.ai.planForm.packLasts") : null}
            inputMode="numeric"
            value={form.questions}
            locked={locked}
            problem={problems.questions}
            onChange={(questions) => update({ questions }, "questions")}
          />
          <Field data-invalid={problems.currency ? true : undefined}>
            <FieldLabel htmlFor={`${id}-currency`}>
              {t("console.ai.planForm.currency")}
            </FieldLabel>
            <Combobox<string>
              autoHighlight
              items={CURRENCY_CODES}
              value={form.currency || null}
              onValueChange={(currency) =>
                update({ currency: currency ?? "" }, "currency", 1, 6, 12)
              }
              itemToStringLabel={(code) => AI_CURRENCIES.get(code) ?? code}
              disabled={locked}
            >
              <ComboboxInput
                id={`${id}-currency`}
                className="w-full"
                placeholder={t("console.ai.planForm.currencyChoose")}
                triggerLabel={t("console.ai.planForm.currencyShow")}
                aria-invalid={problems.currency ? true : undefined}
                aria-describedby={
                  problems.currency ? `${id}-currency-error` : undefined
                }
              />
              <ComboboxContent>
                <ComboboxEmpty>
                  {t("console.ai.planForm.currencyNone")}
                </ComboboxEmpty>
                <ComboboxList>
                  {(code: string) => (
                    <ComboboxItem key={code} value={code}>
                      {AI_CURRENCIES.get(code)}
                    </ComboboxItem>
                  )}
                </ComboboxList>
              </ComboboxContent>
            </Combobox>
            <FieldError id={`${id}-currency-error`}>
              {problems.currency}
            </FieldError>
          </Field>
          {terms.map((months) => (
            <AiTextField
              key={months}
              id={`${id}-price-${months}`}
              label={
                isPack
                  ? t("console.ai.planForm.price")
                  : t("console.ai.planForm.priceFor", {
                      months: aiMonthsLabel(months, t),
                    })
              }
              unit={form.currency}
              placeholder={
                isPack ? undefined : t("console.ai.planForm.notSold")
              }
              inputMode="decimal"
              value={form.prices[months]}
              locked={locked}
              problem={problems[months]}
              onChange={(price) =>
                update(
                  { prices: { ...form.prices, [months]: price } },
                  months,
                  1
                )
              }
            />
          ))}
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor={`${id}-offered`}>
                {t("console.ai.planForm.offered")}
              </FieldLabel>
              {form.offered ? null : (
                <FieldDescription>
                  {t("console.ai.planForm.offeredOff")}
                </FieldDescription>
              )}
            </FieldContent>
            <Switch
              id={`${id}-offered`}
              checked={form.offered}
              disabled={locked}
              onCheckedChange={(offered) => update({ offered }, 1)}
            />
          </Field>
          <AiTextField
            id={`${id}-position`}
            label={t("console.ai.planForm.position")}
            hint={t("console.ai.planForm.positionHint")}
            inputMode="numeric"
            value={form.position}
            locked={locked}
            problem={problems.position}
            onChange={(position) => update({ position }, "position")}
          />
        </>
      )}
    />
  )
}

const CURRENCY_CODES = [...AI_CURRENCIES.keys()]

const SERVICE_WORDS = aiActionWords(
  "console.ai.service.change",
  "console.ai.service.description",
  "console.ai.service.save"
)

/** A control character other than a line break, which this text may hold. */
const CONTROL_CHARACTER = /(?!\n)\p{Cc}/u

type ServiceForm = { paused: boolean; howToPay: string; daily: string }

function serviceForm(service: ConsoleAiService): ServiceForm {
  return {
    paused: service.paused,
    howToPay: service.how_to_pay,
    daily: String(service.daily_questions),
  }
}

/**
 * The settings every shop on Kawave AI shares: pause, the text owners read
 * about paying and the most questions a day. Keys are never here.
 */
export function AiServiceSheet({
  service,
  open,
  onClose,
}: {
  service: ConsoleAiService
  open: boolean
  onClose: () => void
}) {
  const { t } = useConsoleWords()
  const refresh = useRefreshAi()
  const id = useId().replace(/[^\w-]/g, "")
  // The settings as they were on opening: a reread behind the sheet must not
  // let this save overwrite someone else's change.
  const [base, setBase] = useState(service)
  const [form, setForm] = useState(() => serviceForm(service))
  const [wasOpen, setWasOpen] = useState(open)
  const [problems, setProblems] = useState<{
    howToPay?: string
    daily?: string
  }>({})
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setBase(service)
      setForm(serviceForm(service))
      setProblems({})
    }
  }
  const update = (patch: Partial<ServiceForm>) => {
    setForm((value) => ({ ...value, ...patch }))
    setProblems({})
  }

  function check(): boolean {
    const next: typeof problems = {}
    const text = form.howToPay.trim()
    if (
      characterCount(text) > HOW_TO_PAY_MAX_CHARS ||
      CONTROL_CHARACTER.test(text)
    )
      next.howToPay = t("console.ai.service.howToPayInvalid", {
        max: HOW_TO_PAY_MAX_CHARS.toLocaleString("en-GB"),
      })
    if (wholeNumber(form.daily, 0, DAILY_MAX) === null)
      next.daily = t("console.ai.wholeNumber", {
        min: 0,
        max: DAILY_MAX.toLocaleString("en-GB"),
      })
    setProblems(next)
    return Object.keys(next).length === 0
  }

  async function run(action: ConsoleTableAction) {
    await sendOrReread(
      () =>
        updateConsoleAiService(
          {
            paused: form.paused,
            how_to_pay: form.howToPay.trim(),
            daily_questions: Number(form.daily.trim()),
          },
          base.version,
          action
        ),
      refresh
    )
    toast.success(t("console.ai.service.saved"))
    onClose()
    await refresh()
  }

  return (
    <ConsoleActionSheet
      icon={SparklesIcon}
      words={SERVICE_WORDS}
      title={t(SERVICE_WORDS.title)}
      description={t(SERVICE_WORDS.description)}
      open={open}
      onOpenChange={(value) => {
        if (!value) onClose()
      }}
      run={run}
      check={check}
      payload={form}
      dirty={JSON.stringify(form) !== JSON.stringify(serviceForm(base))}
      fields={(locked) => (
        <>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor={`${id}-paused`}>
                {t("console.ai.service.pause")}
              </FieldLabel>
              {form.paused ? (
                <FieldDescription>
                  {t("console.ai.service.pausedHint")}
                </FieldDescription>
              ) : null}
            </FieldContent>
            <Switch
              id={`${id}-paused`}
              checked={form.paused}
              disabled={locked}
              onCheckedChange={(paused) => update({ paused })}
            />
          </Field>
          <Field data-invalid={problems.howToPay ? true : undefined}>
            <FieldLabel htmlFor={`${id}-how`}>
              {t("console.ai.service.howToPay")}
            </FieldLabel>
            <Textarea
              id={`${id}-how`}
              rows={4}
              dir="auto"
              value={form.howToPay}
              readOnly={locked}
              aria-invalid={problems.howToPay ? true : undefined}
              aria-describedby={`${id}-how-hint${problems.howToPay ? ` ${id}-how-error` : ""}`}
              onChange={(event) => update({ howToPay: event.target.value })}
            />
            <FieldDescription id={`${id}-how-hint`}>
              {t("console.ai.service.howToPayHint")}
            </FieldDescription>
            <FieldError id={`${id}-how-error`}>{problems.howToPay}</FieldError>
          </Field>
          <AiTextField
            id={`${id}-daily`}
            label={t("console.ai.service.daily")}
            hint={t("console.ai.service.dailyHint")}
            inputMode="numeric"
            value={form.daily}
            locked={locked}
            problem={problems.daily}
            onChange={(daily) => update({ daily })}
          />
        </>
      )}
    />
  )
}

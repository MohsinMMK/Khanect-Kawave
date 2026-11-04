import {
  Add01Icon,
  Delete02Icon,
  Layers01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { useEffect, useId, useState } from "react"
import { toast } from "@/lib/toast"

import { DatePickerField } from "@/components/date-picker-field"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { RecordRow, RecordSection } from "@/components/record-profile"
import { SheetMoreMenu } from "@/components/record-sheet-parts"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { QATAR_ZONE } from "@/lib/qatar"

import {
  assignConsolePlan,
  consoleGone,
  consoleKeys,
  fetchConsolePlans,
  setConsoleShopAllowance,
  type ConsoleLimit,
  type ConsoleLimitUse,
  type ConsoleShopLimits,
  type ConsoleTableAction,
} from "./console-api"
import {
  consoleToday,
  endOfConsoleDay,
  formatConsoleDate,
  LIMIT_LABEL_KEYS,
  useConsoleWords,
  type ConsoleWords,
} from "./console-format"
import { useConsoleEnded, useConsoleOperator } from "./console-session"
import { useRefreshShops } from "./console-shop-hooks"
import {
  ConsoleActionDialog,
  ConsoleActionSheet,
  type ConsoleActionWords,
} from "./console-action"

const EXTRA_MAX = 100_000

const LIMIT_NOUN_KEYS = {
  members: "console.limitNoun.members",
  owners: "console.limitNoun.owners",
  accountants: "console.limitNoun.accountants",
  cashiers: "console.limitNoun.cashiers",
  locations: "console.limitNoun.locations",
  products: "console.limitNoun.products",
  document_emails: "console.limitNoun.document_emails",
} as const

type Chosen =
  | { kind: "plan" }
  | { kind: "allowance"; use: ConsoleLimitUse }
  | { kind: "removeAllowance"; use: ConsoleLimitUse }

/**
 * The shop's plan and each limit's use, with any extra the Console gave.
 * A super admin changes the plan and gives or removes extra; other roles
 * read it.
 */
export function ShopLimits({
  businessId,
  shopName,
  limits,
}: {
  businessId: string
  shopName: string
  limits: ConsoleShopLimits
}) {
  const words = useConsoleWords()
  const { t, language } = words
  const operator = useConsoleOperator()
  const canChange = operator?.role === "super_admin"
  const [chosen, setChosen] = useState<Chosen | null>(null)
  const plan = limits.plan
  if (!plan)
    return (
      <p className="text-sm text-muted-foreground">
        {t("console.limits.notReady")}
      </p>
    )
  const trialLine = plan.trial_ends_at
    ? t(
        plan.trial_ended
          ? "console.limits.trialEnded"
          : "console.limits.trialEnds",
        { date: formatConsoleDate(plan.trial_ends_at, language) }
      )
    : null

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <RecordSection title={t("console.limits.title")}>
        <RecordRow
          label={t("console.limits.changePlan.plan")}
          actions={
            canChange ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setChosen({ kind: "plan" })}
              >
                {t("console.limits.changePlan.action")}
              </Button>
            ) : null
          }
        >
          {trialLine ? `${plan.name}\n${trialLine}` : plan.name}
        </RecordRow>
        {limits.limits.map((use) => (
          <RecordRow
            key={use.limit}
            label={t(LIMIT_LABEL_KEYS[use.limit])}
            actions={
              canChange ? (
                <SheetMoreMenu
                  label={t("console.limits.menu", {
                    limit: t(LIMIT_LABEL_KEYS[use.limit]),
                  })}
                >
                  <DropdownMenuGroup>
                    <DropdownMenuItem
                      onClick={() => setChosen({ kind: "allowance", use })}
                    >
                      <HugeiconsIcon icon={Add01Icon} aria-hidden="true" />
                      {t("console.limits.allowance.action")}
                    </DropdownMenuItem>
                    {use.extra !== null ? (
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() =>
                          setChosen({ kind: "removeAllowance", use })
                        }
                      >
                        <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
                        {t("console.limits.removeAllowance.action")}
                      </DropdownMenuItem>
                    ) : null}
                  </DropdownMenuGroup>
                </SheetMoreMenu>
              ) : null
            }
          >
            {limitUseText(use, words)}
          </RecordRow>
        ))}
      </RecordSection>
      {canChange ? (
        <>
          <ChangePlanDialog
            businessId={businessId}
            shopName={shopName}
            currentPlanId={plan.plan_id}
            open={chosen?.kind === "plan"}
            onClose={() => setChosen(null)}
          />
          <AllowanceDialog
            businessId={businessId}
            shopName={shopName}
            chosen={chosen?.kind === "plan" ? null : chosen}
            onClose={() => setChosen(null)}
          />
        </>
      ) : null}
    </div>
  )
}

/** "2 of 3", with the extra on its own line when the Console gave some. */
function limitUseText(
  use: ConsoleLimitUse,
  { t, language }: ConsoleWords
): string {
  const main =
    use.allowed === null
      ? t("console.limits.useNoLimit", { used: use.used })
      : t("console.limits.use", { used: use.used, allowed: use.allowed })
  if (use.extra === null) return main
  const extra = use.extra_ends_at
    ? t("console.limits.extraUntil", {
        extra: use.extra,
        date: formatConsoleDate(use.extra_ends_at, language),
      })
    : t("console.limits.extra", { extra: use.extra })
  return `${main}\n${extra}`
}

function actionWords(
  title: ConsoleActionWords["title"],
  description: ConsoleActionWords["description"],
  submit: ConsoleActionWords["submit"],
  destructive = false
): ConsoleActionWords {
  return {
    title,
    description,
    reason: "console.approve.reason",
    reasonRequired: "console.person.reasonRequired",
    submit,
    pending: "console.saving",
    failed: "console.person.failed",
    destructive,
  }
}

const CHANGE_PLAN_WORDS = actionWords(
  "console.limits.changePlan.title",
  "console.limits.changePlan.description",
  "console.limits.changePlan.submit"
)

/**
 * Move the shop to another plan, optionally as a trial that falls back to
 * the default plan at the end of the chosen day in the operator's zone.
 */
function ChangePlanDialog({
  businessId,
  shopName,
  currentPlanId,
  open,
  onClose,
}: {
  businessId: string
  shopName: string
  currentPlanId: string
  open: boolean
  onClose: () => void
}) {
  const { t } = useConsoleWords()
  const operator = useConsoleOperator()
  const timeZone = operator?.time_zone ?? QATAR_ZONE
  const refresh = useRefreshShops()
  const id = useId().replace(/[^\w-]/g, "")
  const plans = useQuery({
    queryKey: consoleKeys.plans,
    queryFn: ({ signal }) => fetchConsolePlans(signal),
    enabled: open,
    retry: false,
  })
  const ended = useConsoleEnded()
  const plansGone = consoleGone(plans.error)
  useEffect(() => {
    if (open && plansGone) ended()
  }, [ended, open, plansGone])
  const [planId, setPlanId] = useState(currentPlanId)
  const [trialEnds, setTrialEnds] = useState("")
  const [trialError, setTrialError] = useState<string | null>(null)
  const [wasOpen, setWasOpen] = useState(open)
  if (wasOpen !== open) {
    setWasOpen(open)
    if (open) {
      setPlanId(currentPlanId)
      setTrialEnds("")
      setTrialError(null)
    }
  }
  const today = consoleToday(timeZone)

  function check(): boolean {
    const problem =
      trialEnds && trialEnds <= today
        ? t("console.limits.changePlan.trialPast")
        : null
    setTrialError(problem)
    return problem === null && Boolean(plans.data)
  }

  async function run(action: ConsoleTableAction) {
    await assignConsolePlan(
      planId,
      [businessId],
      trialEnds ? endOfConsoleDay(trialEnds, timeZone) : null,
      action
    )
    toast.success(t("console.limits.changePlan.done"))
    onClose()
    await refresh()
  }

  return (
    <ConsoleActionSheet
      icon={Layers01Icon}
      words={CHANGE_PLAN_WORDS}
      title={t(CHANGE_PLAN_WORDS.title, { name: shopName })}
      description={t(CHANGE_PLAN_WORDS.description)}
      open={open}
      onOpenChange={(value) => {
        if (!value) onClose()
      }}
      run={run}
      check={check}
      payload={{ planId, trialEnds }}
      fields={(locked) =>
        plans.data ? (
          <>
            <Field>
              <FieldLabel htmlFor={`${id}-plan`}>
                {t("console.limits.changePlan.plan")}
              </FieldLabel>
              <NativeSelect
                id={`${id}-plan`}
                className="w-full"
                value={planId}
                disabled={locked}
                onChange={(event) => setPlanId(event.target.value)}
              >
                {plans.data.plans.map((plan) => (
                  <NativeSelectOption key={plan.plan_id} value={plan.plan_id}>
                    {plan.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <div className="flex min-w-0 flex-col gap-2">
              <DatePickerField
                id={`${id}-trial`}
                label={t("console.limits.changePlan.trial")}
                placeholder={t("console.limits.changePlan.noTrial")}
                value={trialEnds}
                minDate={nextDay(today)}
                disabled={locked}
                aria-invalid={trialError ? true : undefined}
                aria-describedby={trialError ? `${id}-trial-error` : undefined}
                onChange={(value) => {
                  setTrialEnds(value)
                  setTrialError(null)
                }}
              />
              <FieldError id={`${id}-trial-error`}>{trialError}</FieldError>
            </div>
          </>
        ) : plans.isError && !plansGone ? (
          <ErrorAlert
            error={plans.error}
            title={t("console.plans.loadFailed")}
            onRetry={() => void plans.refetch()}
            isRetrying={plans.isFetching}
          />
        ) : (
          <LoadingBlock label={t("console.plans.loading")} />
        )
      }
    />
  )
}

/** The YYYY-MM-DD after `date`. */
function nextDay(date: string): string {
  const [year, month, day] = date.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10)
}

const ALLOWANCE_WORDS = actionWords(
  "console.limits.allowance.title",
  "console.limits.allowance.description",
  "console.limits.allowance.submit"
)
const REMOVE_ALLOWANCE_WORDS = actionWords(
  "console.limits.removeAllowance.title",
  "console.limits.removeAllowance.description",
  "console.limits.removeAllowance.submit",
  true
)

/** Give one limit extra room for this shop, or take the extra away. */
function AllowanceDialog({
  businessId,
  shopName,
  chosen,
  onClose,
}: {
  businessId: string
  shopName: string
  chosen: Exclude<Chosen, { kind: "plan" }> | null
  onClose: () => void
}) {
  const words = useConsoleWords()
  const { t } = words
  const operator = useConsoleOperator()
  const timeZone = operator?.time_zone ?? QATAR_ZONE
  const refresh = useRefreshShops()
  const id = useId().replace(/[^\w-]/g, "")
  const removing = chosen?.kind === "removeAllowance"
  const limit: ConsoleLimit = chosen?.use.limit ?? "members"
  const [extra, setExtra] = useState("")
  const [ends, setEnds] = useState("")
  const [extraError, setExtraError] = useState<string | null>(null)
  const [shown, setShown] = useState(chosen)
  if (shown !== chosen) {
    setShown(chosen)
    setExtra(chosen?.use.extra === null ? "" : String(chosen?.use.extra ?? ""))
    setEnds("")
    setExtraError(null)
  }
  const dialog = removing ? REMOVE_ALLOWANCE_WORDS : ALLOWANCE_WORDS
  const values = { name: shopName, limit: t(LIMIT_NOUN_KEYS[limit]) }
  const today = consoleToday(timeZone)

  function parsedExtra(): number | null {
    const text = extra.trim()
    if (!/^\d+$/.test(text)) return null
    const value = Number(text)
    return value >= 1 && value <= EXTRA_MAX ? value : null
  }

  function check(): boolean {
    if (removing) return true
    const problem =
      parsedExtra() === null ? t("console.limits.allowance.extraInvalid") : null
    setExtraError(problem)
    return problem === null
  }

  async function run(action: ConsoleTableAction) {
    if (removing) {
      await setConsoleShopAllowance(businessId, limit, null, null, action)
      toast.success(t("console.limits.removeAllowance.done"))
    } else {
      await setConsoleShopAllowance(
        businessId,
        limit,
        parsedExtra(),
        ends ? endOfConsoleDay(ends, timeZone) : null,
        action
      )
      toast.success(t("console.limits.allowance.done"))
    }
    onClose()
    await refresh()
  }

  const shared = {
    words: dialog,
    title: t(dialog.title, values),
    description: t(dialog.description),
    open: chosen !== null,
    onOpenChange: (value: boolean) => {
      if (!value) onClose()
    },
    run,
  }
  // Taking the extra away only asks why; giving it has fields.
  if (removing) return <ConsoleActionDialog {...shared} />
  return (
    <ConsoleActionSheet
      icon={Layers01Icon}
      {...shared}
      check={check}
      payload={{ extra, ends }}
      dirty={extra !== "" || ends !== ""}
      fields={(locked) => (
        <>
          <Field data-invalid={extraError ? true : undefined}>
            <FieldLabel htmlFor={`${id}-extra`}>
              {t("console.limits.allowance.extra")}
            </FieldLabel>
            <Input
              id={`${id}-extra`}
              autoFocus
              inputMode="numeric"
              autoComplete="off"
              value={extra}
              readOnly={locked}
              aria-invalid={extraError ? true : undefined}
              aria-describedby={extraError ? `${id}-extra-error` : undefined}
              onChange={(event) => {
                setExtra(event.target.value)
                setExtraError(null)
              }}
            />
            <FieldError id={`${id}-extra-error`}>{extraError}</FieldError>
          </Field>
          <DatePickerField
            id={`${id}-ends`}
            label={t("console.limits.allowance.ends")}
            placeholder={t("console.limits.allowance.noEnd")}
            value={ends}
            minDate={nextDay(today)}
            disabled={locked}
            onChange={setEnds}
          />
        </>
      )}
    />
  )
}

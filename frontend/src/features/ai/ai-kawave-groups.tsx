import { Alert02Icon, Clock01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { cn } from "cn"

import { SettingsGroup, SettingsRow } from "@/components/settings-rows"
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Progress,
  ProgressIndicator,
  ProgressTrack,
} from "@/components/ui/progress"
import { useLanguage, useT } from "@/lib/i18n/i18n"
import { formatCount } from "@/lib/money"

import type { AiIncluded, AiPage, AiPlan, AiRequest } from "./ai-api"
import {
  aiDay,
  aiPrice,
  countOf,
  daysUntil,
  lastPaid,
  planTerm,
} from "./ai-format"

/** A row's value where nothing can be changed. */
export function AiValue({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <span
      dir="auto"
      className={cn(
        "text-sm wrap-anywhere text-muted-foreground tabular-nums",
        className
      )}
    >
      {children}
    </span>
  )
}

/** The plan ends soon or has ended, and how to go on. */
export function AiPlanNotice({
  plan,
  onRenew,
}: {
  plan: AiPlan
  onRenew: () => void
}) {
  const t = useT()
  const language = useLanguage()
  // A term that waits to start needs no renewal.
  if (plan.state === "active" || plan.next_starts_at) return null
  const ended = plan.state === "ended"
  const days = daysUntil(lastPaid(plan.ends_at))
  return (
    <Alert variant={ended ? "destructive" : "warning"}>
      <HugeiconsIcon icon={Alert02Icon} aria-hidden="true" />
      <AlertTitle>
        {ended
          ? t("settings.ai.ended", {
              date: aiDay(lastPaid(plan.ends_at), language) ?? "",
            })
          : days < 1
            ? t("settings.ai.endsToday")
            : countOf(t, language, "settings.ai.daysLeft", days)}
      </AlertTitle>
      <AlertDescription>
        {t(ended ? "settings.ai.endedText" : "settings.ai.endingText")}
      </AlertDescription>
      <AlertAction>
        <Button type="button" onClick={onRenew}>
          {t("settings.ai.renew")}
        </Button>
      </AlertAction>
    </Alert>
  )
}

/** A request that waits for its payment, and everything needed to pay it. */
export function AiWaiting({
  request,
  howToPay,
  cancelling,
  onCancel,
}: {
  request: AiRequest
  howToPay: string
  cancelling: boolean
  onCancel: () => void
}) {
  const t = useT()
  const language = useLanguage()
  return (
    <>
      <Alert role="status">
        <HugeiconsIcon icon={Clock01Icon} aria-hidden="true" />
        <AlertTitle>{t("settings.ai.waiting")}</AlertTitle>
        <AlertDescription>
          {t("settings.ai.requested", {
            date: aiDay(request.requested_at, language, true) ?? "",
          })}
        </AlertDescription>
        <AlertAction>
          <Button
            type="button"
            variant="outline"
            disabled={cancelling}
            onClick={onCancel}
          >
            {t("settings.ai.cancelRequest")}
          </Button>
        </AlertAction>
      </Alert>
      <SettingsGroup title={t("settings.ai.howToPay")}>
        <SettingsRow
          label={t(
            request.kind === "plan" ? "settings.ai.plan" : "settings.ai.extra"
          )}
          inline
        >
          <AiValue>
            {request.kind === "plan"
              ? planTerm(request.plan_name, request.months, t, language)
              : countOf(
                  t,
                  language,
                  "settings.ai.questions",
                  request.questions
                )}
          </AiValue>
        </SettingsRow>
        <SettingsRow label={t("settings.ai.amount")} inline>
          <AiValue>
            <bdi dir="ltr">{aiPrice(request.amount, request.currency)}</bdi>
          </AiValue>
        </SettingsRow>
        <SettingsRow label={t("settings.ai.payBy")}>
          <AiValue className="whitespace-pre-line @md/field-group:text-end">
            {howToPay.trim() || t("settings.ai.payByAsk")}
          </AiValue>
        </SettingsRow>
        <SettingsRow label={t("settings.ai.code")} inline>
          <AiValue className="font-medium text-foreground">
            <bdi dir="ltr">{request.code}</bdi>
          </AiValue>
        </SettingsRow>
      </SettingsGroup>
    </>
  )
}

/** Questions left of what one plan gives this month, with their own dates. */
function Meter({
  name,
  text,
  when,
  given,
  used,
  running,
}: {
  /** Whose questions these are; needed only beside another plan's. */
  name?: string
  /** Absent while these questions wait to start. */
  text?: string
  when: string
  given: number
  used: number
  running: boolean
}) {
  const t = useT()
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="text-sm font-medium tabular-nums">
          {name ? (
            <>
              <bdi>{name}</bdi>
              {text ? " · " : null}
            </>
          ) : null}
          {text}
        </span>
        <AiValue>{when}</AiValue>
      </div>
      <Progress
        value={running ? Math.min(100, (used / given) * 100) : 100}
        aria-label={
          name ? `${name}, ${t("settings.ai.used")}` : t("settings.ai.used")
        }
        getAriaValueText={() =>
          running
            ? `${formatCount(used)} / ${formatCount(given)}`
            : t("settings.ai.planEnded")
        }
      >
        <ProgressTrack>
          <ProgressIndicator tone={running ? "primary" : "neutral"} />
        </ProgressTrack>
      </Progress>
    </div>
  )
}

/** How many questions are left now, and until when. */
export function AiQuestionsLeft({
  included,
  plan,
  extra,
  onAdd,
}: {
  included: AiIncluded | null
  plan: AiPlan | null
  extra: AiPage["extra"]
  /** Absent while Kawave sells no extra questions. */
  onAdd?: () => void
}) {
  const t = useT()
  const language = useLanguage()
  const running = plan !== null && plan.state !== "ended"
  const leftOf = ({ questions, used }: { questions: number; used: number }) =>
    Math.max(0, questions - used)
  const anyLeft =
    extra.left > 0 ||
    (included !== null && leftOf(included) > 0) ||
    (running && leftOf(plan) > 0)
  // Nothing left is said only when nothing is left anywhere.
  const leftText = (month: { questions: number; used: number }) =>
    anyLeft
      ? t("settings.ai.left", {
          left: formatCount(leftOf(month)),
          questions: countOf(
            t,
            language,
            "settings.ai.questions",
            month.questions
          ),
        })
      : t("settings.ai.noneLeft")
  const day = (instant: string) => aiDay(instant, language) ?? ""
  const extraWords = countOf(t, language, "settings.ai.questions", extra.left)
  const extraDay = extra.ends_at
    ? aiDay(lastPaid(extra.ends_at), language)
    : null
  const both = included !== null && plan !== null
  const counts = included !== null || running
  const add = onAdd ? (
    <Button
      type="button"
      variant="outline"
      className="max-sm:w-full"
      onClick={onAdd}
    >
      {t("settings.ai.addQuestions")}
    </Button>
  ) : null
  return (
    <SettingsGroup title={t("settings.ai.thisMonth")}>
      {included ? (
        <Meter
          name={both ? included.plan_name : undefined}
          text={leftText(included)}
          when={
            included.resets_at
              ? t("settings.ai.resets", { date: day(included.resets_at) })
              : t("settings.ai.until", {
                  date: day(lastPaid(included.ends_at)),
                })
          }
          given={included.questions}
          used={included.used}
          running
        />
      ) : null}
      {plan ? (
        <Meter
          name={both ? plan.name : undefined}
          text={
            running
              ? leftText(plan)
              : both
                ? undefined
                : t("settings.ai.noneLeft")
          }
          when={
            !running
              ? plan.next_starts_at
                ? t("settings.ai.startsOn", { date: day(plan.next_starts_at) })
                : t("settings.ai.planEnded")
              : // The last month does not start again on its own.
                plan.state === "ending" && plan.resets_at >= plan.ends_at
                ? t("settings.ai.until", { date: day(lastPaid(plan.ends_at)) })
                : t("settings.ai.resets", { date: day(plan.resets_at) })
          }
          given={plan.questions}
          used={plan.used}
          running={running}
        />
      ) : null}
      {counts ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">
            {t("settings.ai.notCounted")}
          </span>
          {add}
        </div>
      ) : null}
      {extra.left > 0 ? (
        <SettingsRow label={t("settings.ai.extra")} inline>
          <AiValue>
            {extraDay
              ? t("settings.ai.extraUntil", {
                  questions: extraWords,
                  date: extraDay,
                })
              : t("settings.ai.justLeft", { questions: extraWords })}
          </AiValue>
        </SettingsRow>
      ) : null}
      {counts || !add ? null : <div className="flex justify-end">{add}</div>}
    </SettingsGroup>
  )
}

/** The shop's own Kawave plan and the questions in it. */
export function AiIncludedGroup({ included }: { included: AiIncluded }) {
  const t = useT()
  const language = useLanguage()
  return (
    <SettingsGroup title={t("settings.ai.shopPlan")}>
      <SettingsRow label={<bdi>{included.plan_name}</bdi>} inline>
        <AiValue>
          {t("settings.ai.aMonth", {
            questions: countOf(
              t,
              language,
              "settings.ai.questions",
              included.questions
            ),
          })}
        </AiValue>
      </SettingsRow>
    </SettingsGroup>
  )
}

/** The plan and the day it is paid until. */
export function AiPlanGroup({
  plan,
  onChange,
}: {
  plan: AiPlan
  /** Absent while there is no other plan to choose. */
  onChange?: () => void
}) {
  const t = useT()
  const language = useLanguage()
  return (
    <SettingsGroup title={t("settings.ai.plan")}>
      <SettingsRow label={planTerm(plan.name, plan.months, t, language)} inline>
        {onChange ? (
          <Button type="button" variant="outline" onClick={onChange}>
            {t("settings.ai.changePlan")}
          </Button>
        ) : null}
      </SettingsRow>
      <SettingsRow label={t("settings.ai.paidUntil")} inline>
        <AiValue
          className={
            plan.state === "ended" && !plan.next_starts_at
              ? "text-destructive-foreground"
              : plan.state === "ending"
                ? "text-warning-foreground"
                : "text-foreground"
          }
        >
          {aiDay(lastPaid(plan.ends_at), language, true)}
        </AiValue>
      </SettingsRow>
      {plan.next_starts_at ? (
        <SettingsRow label={t("settings.ai.nextStarts")} inline>
          <AiValue>{aiDay(plan.next_starts_at, language, true)}</AiValue>
        </SettingsRow>
      ) : null}
    </SettingsGroup>
  )
}

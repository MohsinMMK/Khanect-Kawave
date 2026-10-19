import {
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  CircleIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "@tanstack/react-router"
import type { UseQueryResult } from "@tanstack/react-query"

import { QueryGate } from "@/components/query-state"
import { SettingsList, SettingsListItem } from "@/components/settings-rows"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { buttonVariants } from "@/components/ui/button"
import { useT, type Translate } from "@/lib/i18n/i18n"
import type { LocalReadiness } from "@/lib/types"

import { SectionHeader } from "./settings-chrome"
import { errorMessage, readinessTarget } from "./settings-model"

export function ReadinessSection({
  readiness,
}: {
  readiness: UseQueryResult<LocalReadiness, Error>
}) {
  const t = useT()
  return (
    <section
      className="flex min-w-0 flex-col gap-4"
      aria-labelledby="readiness-heading"
    >
      <SectionHeader
        section="readiness"
        id="readiness-heading"
        title={t("settings.section.readiness")}
        description={t("settings.readiness.description")}
      />
      <QueryGate
        isPending={readiness.isPending}
        error={readiness.error}
        errorTitle={t("settings.readiness.loadError")}
        recovery={errorMessage(readiness.error)}
        onRetry={() => void readiness.refetch()}
        isRetrying={readiness.isFetching}
      >
        {readiness.data ? <ReadinessBody data={readiness.data} /> : null}
      </QueryGate>
    </section>
  )
}

function ReadinessBody({ data }: { data: LocalReadiness }) {
  const t = useT()
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Alert>
        <AlertTitle dir="auto">
          {data.overall_status === "recorded_facts_require_review"
            ? t("settings.readiness.needsReview")
            : t("settings.readiness.notFinished")}
        </AlertTitle>
        <AlertDescription dir="auto">
          {progressSummary(data, t)}
        </AlertDescription>
      </Alert>
      <SettingsList aria-label={t("settings.readiness.steps")}>
        {data.steps.map((step, index) => {
          const observed =
            step.status === "observed" || step.status === "optional_observed"
          return (
            <SettingsListItem
              key={step.id}
              media={
                <HugeiconsIcon
                  icon={observed ? CheckmarkCircle02Icon : CircleIcon}
                  aria-hidden="true"
                  className={
                    observed
                      ? "size-5 text-primary"
                      : "size-5 text-muted-foreground"
                  }
                />
              }
              title={
                <>
                  <span className="sr-only">
                    {t("settings.readiness.step", { number: index + 1 })}
                    {": "}
                  </span>
                  <span dir="auto">{step.label}</span>
                </>
              }
              description={<span dir="auto">{step.description}</span>}
              actions={
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Badge
                    variant={observed ? "secondary" : "outline"}
                    className="whitespace-normal"
                  >
                    {statusLabel(step.status, t)}
                  </Badge>
                  <ReadinessActionLink
                    href={step.action_href}
                    label={step.action_label}
                  />
                </div>
              }
            />
          )
        })}
      </SettingsList>
    </div>
  )
}

function ReadinessActionLink({ href, label }: { href: string; label: string }) {
  const target = readinessTarget(href)
  return (
    <Link
      // Server hrefs are internal app paths; the types below are dynamic.
      to={target.to as never}
      search={target.search as never}
      className={buttonVariants({ variant: "ghost", size: "sm" })}
    >
      {label}
      <HugeiconsIcon
        icon={ArrowRight01Icon}
        data-icon="inline-end"
        aria-hidden="true"
        className="rtl:rotate-180"
      />
    </Link>
  )
}

/**
 * Required steps are the ones that can be done or not done; optional steps
 * and the owner's own check are listed too, so the count names them.
 */
function progressSummary(data: LocalReadiness, t: Translate): string {
  const optional = Math.max(
    0,
    data.total_steps - data.required_steps - data.manual_review_steps
  )
  const checks = data.manual_review_steps
  const extras = [
    optional
      ? t(
          optional === 1
            ? "settings.readiness.optionalStep"
            : "settings.readiness.optionalSteps",
          { count: optional }
        )
      : "",
    checks
      ? t(
          checks === 1
            ? "settings.readiness.ownerCheck"
            : "settings.readiness.ownerChecks",
          { count: checks }
        )
      : "",
  ].filter(Boolean)
  const progress = t("settings.readiness.progress", {
    done: data.observed_required_steps,
    required: data.required_steps,
  })
  if (!extras.length) return progress
  const joined =
    extras.length === 2
      ? t("settings.readiness.extrasJoin", {
          first: extras[0],
          second: extras[1],
        })
      : extras[0]
  return t("settings.readiness.progressWithExtras", {
    progress,
    extras: joined,
  })
}

function statusLabel(
  status: LocalReadiness["steps"][number]["status"],
  t: Translate
) {
  switch (status) {
    case "observed":
      return t("settings.readiness.status.done")
    case "missing":
      return t("settings.readiness.status.notDone")
    case "review_required":
      return t("settings.readiness.status.review")
    case "optional_observed":
      return t("settings.readiness.status.optionalDone")
    case "optional_not_recorded":
      return t("settings.readiness.status.optionalNotDone")
  }
}

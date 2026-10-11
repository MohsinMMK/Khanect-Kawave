import { RecordPanel } from "@/components/ui/record-panel"
import {
  CheckmarkCircle02Icon,
  CircleArrowRightIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "@tanstack/react-router"
import type { UseQueryResult } from "@tanstack/react-query"

import { QueryGate } from "@/components/query-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { buttonVariants } from "@/components/ui/button"
import type { LocalReadiness } from "@/lib/types"

import { SectionHeader } from "./settings-chrome"
import { errorMessage, readinessTarget } from "./settings-model"

export function ReadinessSection({
  readiness,
}: {
  readiness: UseQueryResult<LocalReadiness, Error>
}) {
  return (
    <section
      className="flex min-w-0 flex-col gap-4"
      aria-labelledby="readiness-heading"
    >
      <SectionHeader
        id="readiness-heading"
        title="Setup checklist"
        description="Finishing these steps does not confirm that tax, hardware or online services are ready."
      />
      <QueryGate
        isPending={readiness.isPending}
        error={readiness.error}
        errorTitle="The setup checklist could not be loaded"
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
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Alert>
        <AlertTitle dir="auto">
          {data.overall_status === "recorded_facts_require_review"
            ? "Some setup steps need your review"
            : "Some setup steps are not finished"}
        </AlertTitle>
        <AlertDescription dir="auto">{progressSummary(data)}</AlertDescription>
      </Alert>
      <RecordPanel render={<ol />} divided aria-label="Setup steps">
        {data.steps.map((step, index) => (
          <li key={step.id} className="px-4 py-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-medium text-muted-foreground">
                  Step {index + 1}
                </p>
                <h3 className="font-heading font-medium">{step.label}</h3>
              </div>
              <Badge
                variant={step.status === "observed" ? "secondary" : "outline"}
                className="whitespace-normal"
              >
                {statusLabel(step.status)}
              </Badge>
            </div>
            <p dir="auto" className="mt-1 text-sm text-muted-foreground">
              {step.description}
            </p>
            <ReadinessActionLink
              href={step.action_href}
              label={step.action_label}
              observed={
                step.status === "observed" ||
                step.status === "optional_observed"
              }
            />
          </li>
        ))}
      </RecordPanel>
    </div>
  )
}

function ReadinessActionLink({
  href,
  label,
  observed,
}: {
  href: string
  label: string
  observed: boolean
}) {
  const target = readinessTarget(href)
  return (
    <Link
      // Server hrefs are internal app paths; the types below are dynamic.
      to={target.to as never}
      search={target.search as never}
      className={buttonVariants({
        variant: "ghost",
        size: "sm",
        className: "-ms-3 mt-2",
      })}
    >
      {observed ? (
        <HugeiconsIcon icon={CheckmarkCircle02Icon} aria-hidden="true" />
      ) : (
        <HugeiconsIcon icon={CircleArrowRightIcon} aria-hidden="true" />
      )}
      {label}
    </Link>
  )
}

/**
 * Required steps are the ones that can be done or not done; optional steps
 * and the owner's own check are listed too, so the count names them.
 */
export function progressSummary(data: LocalReadiness): string {
  const optional = Math.max(
    0,
    data.total_steps - data.required_steps - data.manual_review_steps
  )
  const extras = [
    optional ? `${optional} optional ${optional === 1 ? "step" : "steps"}` : "",
    data.manual_review_steps
      ? `${data.manual_review_steps} ${data.manual_review_steps === 1 ? "check" : "checks"} only you can do`
      : "",
  ].filter(Boolean)
  const done = `${data.observed_required_steps} of ${data.required_steps} required steps are done.`
  return extras.length
    ? `${done} The list also has ${extras.join(" and ")}.`
    : done
}

function statusLabel(status: LocalReadiness["steps"][number]["status"]) {
  switch (status) {
    case "observed":
      return "Done"
    case "missing":
      return "Not done"
    case "review_required":
      return "Needs your review"
    case "optional_observed":
      return "Optional — done"
    case "optional_not_recorded":
      return "Optional — not done"
  }
}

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
        title="Readiness"
        description="A source-backed walkthrough. Completing it does not certify tax, hardware, providers, or production deployment."
      />
      <QueryGate
        isPending={readiness.isPending}
        error={readiness.error}
        errorTitle="Readiness facts are unavailable"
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
            ? "Recorded prerequisites need owner review"
            : "Recorded prerequisites are incomplete"}
        </AlertTitle>
        <AlertDescription dir="auto">
          {data.observed_required_steps} of {data.required_steps} required facts
          observed for the {data.business_profile.replace("_", " ")} profile;{" "}
          {data.manual_review_steps} manual review step(s) remain. This
          inventory does not certify one linked pilot run.
        </AlertDescription>
      </Alert>
      <RecordPanel render={<ol />} divided aria-label="Readiness steps">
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
      <RecordPanel render={<section />} padding="default">
        <h3 className="font-heading font-medium">
          Outside this readiness check
        </h3>
        <ul className="mt-2 flex list-disc flex-col gap-1 ps-5 text-sm text-muted-foreground">
          {data.deferred_scope.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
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

function statusLabel(status: LocalReadiness["steps"][number]["status"]) {
  switch (status) {
    case "observed":
      return "Observed"
    case "missing":
      return "Missing fact"
    case "review_required":
      return "Owner review required"
    case "optional_observed":
      return "Optional history observed"
    case "optional_not_recorded":
      return "Optional — not recorded"
  }
}

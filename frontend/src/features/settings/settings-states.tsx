import { Clock01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import type { ReactNode } from "react"

import { ErrorAlert } from "@/components/query-state"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { useT } from "@/lib/i18n/i18n"

import { SettingsPermissionNotice } from "./settings-chrome"
import { isForbidden, isNotYetAvailable } from "./settings-states-model"

/**
 * Loading state of a Settings page: the title block, then one framed group
 * of three rows, so the page does not jump when it arrives.
 */
export function SettingsPageSkeleton({ rows = 3 }: { rows?: number }) {
  const t = useT()
  return (
    <div
      aria-busy="true"
      aria-label={t("shell.state.loading")}
      data-slot="settings-page-skeleton"
      className="flex flex-col gap-6"
    >
      <div className="flex flex-col gap-2">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-4 w-full max-w-md" />
      </div>
      <div className="flex flex-col gap-2">
        {Array.from({ length: rows }, (_, index) => (
          <Skeleton key={index} className="h-12 w-full" />
        ))}
      </div>
    </div>
  )
}

/** Rows-only loading state, for a group whose title is already shown. */
export function SettingsRowsSkeleton({ rows = 3 }: { rows?: number }) {
  const t = useT()
  return (
    <div
      aria-busy="true"
      aria-label={t("shell.state.loading")}
      className="flex flex-col gap-2"
    >
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-12 w-full" />
      ))}
    </div>
  )
}

/**
 * One short message where a Settings list or group has nothing to show, with
 * an optional next step (a link or button) under it.
 */
export function SettingsEmpty({
  children,
  action,
  kind = "nothing-yet",
}: {
  children: ReactNode
  action?: ReactNode
  kind?: "nothing-yet" | "no-results"
}) {
  return (
    <Empty data-slot="settings-empty" variant="compact" kind={kind}>
      <EmptyHeader>
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  )
}

/** Calm notice while this shop's server does not offer the page yet. */
export function SettingsNotAvailable({
  title,
  description,
}: {
  title?: string
  description?: string
}) {
  const t = useT()
  return (
    <Empty data-slot="settings-not-available" variant="compact">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={Clock01Icon} aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{title ?? t("settings.states.notYet")}</EmptyTitle>
        <EmptyDescription>
          {description ?? t("settings.states.notYetDescription")}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

/**
 * One gate for a Settings page's own data (pages added 12 Dec 2026):
 * loading rows, then the page; a 404 shows "not available yet", a 403 the
 * view-only notice, anything else the error with Retry.
 */
export function SettingsDataGate({
  isPending,
  error,
  onRetry,
  isRetrying = false,
  rows,
  children,
}: {
  isPending: boolean
  error: unknown
  onRetry: () => void
  isRetrying?: boolean
  rows?: number
  children: ReactNode
}) {
  const t = useT()
  if (error) {
    if (isNotYetAvailable(error)) return <SettingsNotAvailable />
    if (isForbidden(error))
      return (
        <SettingsPermissionNotice>
          {t("settings.states.forbidden")}
        </SettingsPermissionNotice>
      )
    return (
      <ErrorAlert
        error={error}
        title={t("settings.states.loadFailed")}
        onRetry={onRetry}
        isRetrying={isRetrying}
      />
    )
  }
  if (isPending) return <SettingsRowsSkeleton rows={rows} />
  return children
}

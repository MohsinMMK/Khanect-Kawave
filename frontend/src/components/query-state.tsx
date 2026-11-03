import type { ReactNode } from "react"
import { Cancel01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { ApiRequestError, serverRefusalReason } from "@/lib/http"
import { useT } from "@/lib/i18n/i18n"
import { GENERIC_FAILURE_MESSAGE } from "@/lib/plain-messages"

// Every label below defaults to the interface language; a prop overrides it.

export function LoadingBlock({ label }: { label?: string }) {
  const t = useT()
  return (
    <div
      className="flex flex-col gap-2"
      aria-busy="true"
      aria-label={label ?? t("shell.state.loading")}
    >
      <Skeleton className="h-10 w-full max-w-xl" />
      <Skeleton className="h-24 w-full" />
    </div>
  )
}

/**
 * A failed load or action. A server refusal shows its own reason first, with
 * `recovery` under it as the next step; any other failure shows `recovery`
 * in place of the raw message. `onDismiss` adds a Hide button for a notice
 * that would otherwise stay until the next attempt.
 */
export function ErrorAlert({
  error,
  title,
  onRetry,
  isRetrying = false,
  recovery,
  retryLabel,
  onDismiss,
}: {
  error: unknown
  title?: string
  onRetry?: () => void
  isRetrying?: boolean
  recovery?: string
  retryLabel?: string
  onDismiss?: () => void
}) {
  const message =
    error instanceof ApiRequestError
      ? error.message
      : error instanceof Error
        ? error.message
        : GENERIC_FAILURE_MESSAGE
  const code = error instanceof ApiRequestError ? error.code : undefined
  const reason = serverRefusalReason(error)
  const hint = reason && recovery && recovery !== reason ? recovery : null
  const t = useT()
  return (
    <Alert variant="destructive">
      <AlertTitle>{title ?? t("shell.state.failed")}</AlertTitle>
      <AlertDescription layout="inline-action">
        {hint ? (
          <span data-error-code={code} className="flex min-w-0 flex-col gap-1">
            <span>{reason}</span>
            <span>{hint}</span>
          </span>
        ) : (
          <span data-error-code={code}>{reason ?? recovery ?? message}</span>
        )}
        {onRetry ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRetry}
            disabled={isRetrying}
          >
            {isRetrying
              ? t("shell.state.working")
              : (retryLabel ?? t("table.tryAgain"))}
          </Button>
        ) : null}
      </AlertDescription>
      {onDismiss ? (
        <AlertAction>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("shell.state.dismiss")}
            onClick={onDismiss}
          >
            <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
          </Button>
        </AlertAction>
      ) : null}
    </Alert>
  )
}

/**
 * Says the person cannot do something here. Most limits come from the role,
 * which the owner or an accountant can help with; `ownerOnly` is for what
 * only the owner may do, where pointing to an accountant would mislead.
 */
export function PermissionAlert({
  action,
  ownerOnly = false,
}: {
  /** What is blocked, for example "make stock corrections". */
  action?: string
  ownerOnly?: boolean
}) {
  const t = useT()
  const message = ownerOnly
    ? action
      ? t("shell.permission.ownerOnly", { action })
      : t("shell.permission.ownerOnlyAny")
    : action
      ? t("shell.permission.role", { action })
      : t("shell.permission.roleAny")
  return (
    <Alert>
      <AlertTitle>{t("shell.permission.title")}</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  )
}

export function QueryGate({
  isPending,
  error,
  children,
  onRetry,
  isRetrying = false,
  errorTitle,
  recovery,
}: {
  isPending: boolean
  error: unknown
  children: ReactNode
  onRetry?: () => void
  isRetrying?: boolean
  errorTitle?: string
  recovery?: string
}) {
  if (isPending) {
    return <LoadingBlock />
  }
  if (error) {
    return (
      <ErrorAlert
        error={error}
        title={errorTitle}
        recovery={recovery}
        onRetry={onRetry}
        isRetrying={isRetrying}
      />
    )
  }
  return children
}

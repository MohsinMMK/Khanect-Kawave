import type { ReactNode } from "react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { ApiRequestError } from "@/lib/http"
import { GENERIC_FAILURE_MESSAGE } from "@/lib/plain-messages"

export function LoadingBlock({ label = "Loading" }: { label?: string }) {
  return (
    <div className="flex flex-col gap-2" aria-busy="true" aria-label={label}>
      <Skeleton className="h-10 w-full max-w-xl" />
      <Skeleton className="h-24 w-full" />
    </div>
  )
}

export function ErrorAlert({
  error,
  title = "Request failed",
  onRetry,
  isRetrying = false,
  recovery,
  retryLabel = "Try again",
}: {
  error: unknown
  title?: string
  onRetry?: () => void
  isRetrying?: boolean
  recovery?: string
  retryLabel?: string
}) {
  const message =
    error instanceof ApiRequestError
      ? error.message
      : error instanceof Error
        ? error.message
        : GENERIC_FAILURE_MESSAGE
  const code = error instanceof ApiRequestError ? error.code : undefined
  return (
    <Alert variant="destructive">
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription layout="inline-action">
        <span data-error-code={code}>{recovery ?? message}</span>
        {onRetry ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRetry}
            disabled={isRetrying}
          >
            {isRetrying ? "Working" : retryLabel}
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  )
}

/**
 * Says the person cannot do something here. Most limits come from the role,
 * which the owner or an accountant can help with; `ownerOnly` is for what
 * only the owner may do, where pointing to an accountant would mislead.
 */
export function PermissionAlert({
  action = "do this",
  ownerOnly = false,
}: {
  /** What is blocked, for example "make stock corrections". */
  action?: string
  ownerOnly?: boolean
}) {
  return (
    <Alert>
      <AlertTitle>Not permitted</AlertTitle>
      <AlertDescription>
        {ownerOnly ? (
          <>Only the owner can {action}. Ask the owner.</>
        ) : (
          <>Your role can&apos;t {action}. Ask the owner or an accountant.</>
        )}
      </AlertDescription>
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

import type { ReactNode } from "react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { ApiRequestError } from "@/lib/http"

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
        : "Unknown error"
  const code = error instanceof ApiRequestError ? error.code : undefined
  return (
    <Alert variant="destructive">
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription layout="inline-action">
        <span>
          {recovery ?? message}
          {code ? ` (${code})` : ""}
        </span>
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

export function PermissionAlert({
  action = "this action",
}: {
  action?: string
}) {
  return (
    <Alert>
      <AlertTitle>Not permitted</AlertTitle>
      <AlertDescription>
        Server role cannot {action}. Owner or accountant required for books
        writes and reports.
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

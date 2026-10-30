import type { UseQueryResult } from "@tanstack/react-query"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"

/**
 * Shown on a posted document's full page when the shop's print settings could
 * not load. Print stays available on the default style; the notice says so
 * and offers another try.
 */
export function PrintSettingsNotice({
  settings,
}: {
  settings: Pick<UseQueryResult, "isError" | "isFetching" | "refetch">
}) {
  if (!settings.isError) return null
  return (
    <Alert variant="warning">
      <AlertTitle>Print settings unavailable</AlertTitle>
      <AlertDescription layout="inline-action">
        <span>
          The shop&apos;s print settings could not load, so the default style is
          used.
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={settings.isFetching}
          onClick={() => void settings.refetch()}
        >
          {settings.isFetching ? "Working" : "Try again"}
        </Button>
      </AlertDescription>
    </Alert>
  )
}

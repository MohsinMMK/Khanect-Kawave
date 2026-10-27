import { useEffect } from "react"
import { createFileRoute } from "@tanstack/react-router"

import { AccountPage, AccountStep } from "@/components/account-page"
import {
  googleResultMessage,
  parseGoogleResult,
  parseGoogleWindowTag,
  reportGoogleWindowResult,
} from "@/lib/google-sign-in"

/**
 * Where the small Google window lands after connecting Google or
 * confirming a change with Google. It reports the result to the page that
 * opened it, then closes. Opened directly, it only explains itself.
 */
export const Route = createFileRoute("/auth/google/done")({
  validateSearch: (search: Record<string, unknown>) => {
    const result =
      search.result === "linked" || search.result === "confirmed"
        ? search.result
        : undefined
    const google = parseGoogleResult(search.google)
    const tag = parseGoogleWindowTag(search.window)
    return {
      ...(result ? { result } : {}),
      ...(google ? { google } : {}),
      ...(tag ? { window: tag } : {}),
    } as {
      result?: "linked" | "confirmed"
      google?: typeof google
      window?: string
    }
  },
  component: GoogleDone,
})

function GoogleDone() {
  const { result, google, window: tag } = Route.useSearch()
  useEffect(() => {
    const tagged = tag ? { window: tag } : {}
    if (result) reportGoogleWindowResult({ result, ...tagged })
    else reportGoogleWindowResult({ error: google ?? "expired", ...tagged })
    window.close()
  }, [result, google, tag])
  const failure = result ? null : googleResultMessage(google ?? "expired")
  return (
    <AccountPage title="Google check">
      <AccountStep
        title={failure ? failure.title : "Google check finished"}
        description={
          failure
            ? `${failure.message} You can close this window.`
            : "You can close this window and go back to Kawave."
        }
      />
    </AccountPage>
  )
}

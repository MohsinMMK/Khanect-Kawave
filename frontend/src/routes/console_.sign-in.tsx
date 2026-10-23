import { createFileRoute, redirect } from "@tanstack/react-router"

import { AuthLayout } from "@/components/auth-layout"
import { LoginForm } from "@/features/auth/login-form"
import { readCurrentSession } from "@/lib/session-api"
import { keys } from "@/lib/query-keys"
import { STALE } from "@/lib/query-policy"

/**
 * The product owner's own way into the Console, linked only from the landing
 * page footer: email and password with the same Kawave account, then the
 * Console. Shop staff never see a Console link; any other account that signs
 * in here is signed straight out (`LoginForm` `console`) and comes back with
 * `refused`, which shows why.
 */
export const Route = createFileRoute("/console_/sign-in")({
  validateSearch: (search: Record<string, unknown>): { refused?: true } =>
    search.refused === true || search.refused === "true"
      ? { refused: true }
      : {},
  staleTime: STALE.session,
  beforeLoad: async ({ context }) => {
    const user = await (
      context.authQueryClient ?? context.queryClient
    ).fetchQuery({
      queryKey: keys.me,
      queryFn: readCurrentSession,
      staleTime: 0,
    })
    if (user) {
      throw redirect({ to: user.identity?.console === true ? "/console" : "/" })
    }
  },
  component: ConsoleSignInPage,
})

function ConsoleSignInPage() {
  const { refused } = Route.useSearch()
  return (
    <AuthLayout variant="sign-in" title="Sign in to the Console">
      {/* The sign-out remounts the form before `refused` lands in the URL, so
          the key mounts it once more to show why. */}
      <LoginForm
        key={refused ? "refused" : "form"}
        destination="console"
        consoleRefused={refused === true}
      />
    </AuthLayout>
  )
}

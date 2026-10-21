import { useEffect } from "react"
import { useAuth } from "@/lib/auth"
import { createFileRoute, Link, redirect } from "@tanstack/react-router"

import { AuthLayout } from "@/components/auth-layout"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { needsFirstPassword } from "@/features/auth/first-password"
import { WaitingOtherShops } from "@/features/auth/waiting-other-shops"
import { waitingForAccess } from "@/features/auth/shop-access"
import {
  clearOnboardingCompletionHandoff,
  onboardingGate,
  onboardingJustCompleted,
  showsSetupWizard,
} from "@/features/onboarding/onboarding-access"
import { OnboardingWizard } from "@/features/onboarding/onboarding-wizard"
import { readCurrentSession } from "@/lib/session-api"
import { keys } from "@/lib/query-keys"

export function onboardingSearch(search: Record<string, unknown>): {
  step?: number
} {
  const step = Number(search.step)
  return Number.isInteger(step) && step >= 1 && step <= 5 ? { step } : {}
}

export const Route = createFileRoute("/onboarding")({
  validateSearch: onboardingSearch,
  beforeLoad: async ({ context, search }) => {
    const user = await (
      context.authQueryClient ?? context.queryClient
    ).fetchQuery({
      queryKey: keys.me,
      queryFn: readCurrentSession,
      staleTime: 0,
    })
    if (needsFirstPassword(user)) throw redirect({ to: "/create-password" })
    const destination = onboardingGate(user, search)
    if (destination === "/" && waitingForAccess(user))
      throw redirect({ to: "/access" })
    if (destination) throw redirect({ to: destination })
  },
  component: OnboardingPage,
})

function OnboardingPage() {
  const { user } = useAuth()
  // Leaving this page ends the Done handoff. A later visit uses the normal gate.
  useEffect(() => {
    return () => {
      clearOnboardingCompletionHandoff()
    }
  }, [])
  // Keep this tab's wizard mounted after the session flips to complete,
  // until Done has rendered. Only the business and user that just finished match.
  if (showsSetupWizard(user) || onboardingJustCompleted(user)) {
    return (
      <AuthLayout
        title="Set up your shop"
        description="One decision at a time. You can change these later."
      >
        <div className="flex flex-col gap-6">
          <OnboardingWizard />
          {/* A shop added from another one can be left and finished later. */}
          <WaitingOtherShops message="Your other shops stay open. Come back to finish this one any time." />
        </div>
      </AuthLayout>
    )
  }
  return (
    <AuthLayout
      title="Make Kawave yours"
      description="Save your shop details and document defaults."
      navigation={
        <Button
          variant="outline"
          role="link"
          nativeButton={false}
          render={<Link to="/" />}
        >
          Open workspace
        </Button>
      }
    >
      <Alert>
        <AlertTitle>Existing installation</AlertTitle>
        <AlertDescription>
          This account uses the existing shop setup. Open Settings to manage its
          saved shop details.
        </AlertDescription>
      </Alert>
    </AuthLayout>
  )
}

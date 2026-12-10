import { useEffect, useState } from "react"
import { useAuth } from "@/lib/auth"
import { createFileRoute, Link, redirect } from "@tanstack/react-router"

import { AccountPage, AccountStep } from "@/components/account-page"
import { ShellPreview } from "@/components/shell-preview"
import { SignOutButton } from "@/components/sign-out-button"
import { StepDots } from "@/components/step-flow"
import { YourShopsButton } from "@/components/your-shops-button"
import { Button } from "@/components/ui/button"
import { needsFirstPassword } from "@/features/auth/first-password"
import { waitingForAccess } from "@/features/auth/shop-access"
import {
  clearOnboardingCompletionHandoff,
  onboardingGate,
  onboardingJustCompleted,
  showsSetupWizard,
} from "@/features/onboarding/onboarding-access"
import { ONBOARDING_STEPS } from "@/features/onboarding/onboarding-model"
import {
  OnboardingWizard,
  type SetupProgress,
} from "@/features/onboarding/onboarding-wizard"
import { loadMessages } from "@/lib/i18n/i18n"
import { readCurrentSession } from "@/lib/session-api"
import { keys } from "@/lib/query-keys"

export function onboardingSearch(search: Record<string, unknown>): {
  step?: number
} {
  const step = Number(search.step)
  return Number.isInteger(step) && step >= 1 && step <= ONBOARDING_STEPS
    ? { step }
    : {}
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
  // The shop types and features use the Settings words.
  loader: () => loadMessages("settings"),
  component: OnboardingPage,
})

function OnboardingPage() {
  const { user } = useAuth()
  const [progress, setProgress] = useState<SetupProgress | null>(null)
  // Leaving this page ends the Done handoff. A later visit uses the normal gate.
  useEffect(() => {
    return () => {
      clearOnboardingCompletionHandoff()
    }
  }, [])
  // Keep this tab's wizard mounted after the session flips to complete,
  // until Done has rendered. Only the business and user that just finished match.
  if (showsSetupWizard(user) || onboardingJustCompleted(user)) {
    // Setup is the only page until it is done, so it keeps the ways out.
    return (
      <AccountPage
        title="Set up your shop"
        headerAction={
          <>
            <YourShopsButton />
            <SignOutButton />
          </>
        }
        aside={
          <ShellPreview
            shopName={progress?.shopName ?? ""}
            personName={progress?.personName ?? ""}
          />
        }
        progress={
          progress ? (
            <StepDots
              label="Setup progress"
              step={progress.step}
              count={ONBOARDING_STEPS}
            />
          ) : null
        }
      >
        <OnboardingWizard onProgress={setProgress} />
      </AccountPage>
    )
  }
  return (
    <AccountPage title="Make Kawave yours">
      <AccountStep
        title="Existing installation"
        description="This account uses the existing shop setup. Open Settings to manage its saved shop details."
        action={
          <Button role="link" nativeButton={false} render={<Link to="/" />}>
            Open workspace
          </Button>
        }
      />
    </AccountPage>
  )
}

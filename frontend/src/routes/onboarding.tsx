import { useEffect, useState } from "react"
import { useAuth } from "@/lib/auth"
import {
  createFileRoute,
  Link,
  redirect,
  useNavigate,
} from "@tanstack/react-router"

import { AuthLayout } from "@/components/auth-layout"
import { SetupShellPreview } from "@/components/setup-shell-preview"
import { StepDots } from "@/components/step-flow"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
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
  // The shop types and features use the Settings words.
  loader: () => loadMessages("settings"),
  component: OnboardingPage,
})

function OnboardingPage() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [signingOut, setSigningOut] = useState(false)
  // Setup is the only page until it is done, so it keeps a way out.
  async function signOut() {
    setSigningOut(true)
    await logout().catch(() => undefined)
    await navigate({ to: "/login" })
  }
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
    return (
      <AuthLayout
        variant="setup"
        title="Set up your shop"
        navigation={
          <Button
            type="button"
            variant="ghost"
            disabled={signingOut}
            onClick={() => void signOut()}
          >
            Sign out
          </Button>
        }
        aside={
          <SetupShellPreview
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
        <div className="flex flex-col gap-6 lg:min-h-0 lg:flex-1">
          <OnboardingWizard onProgress={setProgress} />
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

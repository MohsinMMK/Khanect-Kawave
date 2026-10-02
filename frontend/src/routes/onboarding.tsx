import { BusinessProfileSection } from "@/features/settings/business-profile"
import { useAuth } from "@/lib/auth"
import { createFileRoute, Link, redirect } from "@tanstack/react-router"

import { AuthLayout } from "@/components/auth-layout"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { readCurrentSession } from "@/lib/session-api"
import { keys } from "@/lib/query-keys"

export const Route = createFileRoute("/onboarding")({
  beforeLoad: async ({ context }) => {
    const user = await (
      context.authQueryClient ?? context.queryClient
    ).fetchQuery({
      queryKey: keys.me,
      queryFn: readCurrentSession,
      staleTime: 0,
    })
    if (!user) throw redirect({ to: "/login" })
    if (user.role !== "owner") throw redirect({ to: "/" })
  },
  component: OnboardingPage,
})

function OnboardingPage() {
  const { user } = useAuth()
  const managed = user?.identity?.kind === "managed"
  return (
    <AuthLayout
      title="Make Kawave yours"
      description="Save your business details and document defaults."
      navigation={
        <Button variant="outline" render={<Link to="/" />}>
          Open workspace
        </Button>
      }
    >
      {managed ? (
        <BusinessProfileSection
          canConfigure={Boolean(
            user?.capabilities?.includes("business_configure")
          )}
          onboarding
        />
      ) : (
        <Alert>
          <AlertTitle>Existing installation</AlertTitle>
          <AlertDescription>
            This account uses the existing shop setup. Open Settings to manage
            its saved shop details.
          </AlertDescription>
        </Alert>
      )}
    </AuthLayout>
  )
}

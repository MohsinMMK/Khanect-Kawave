import { createFileRoute, Link, redirect } from "@tanstack/react-router"

import { AuthLayout } from "@/components/auth-layout"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { fetchMeOrNull } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { STALE } from "@/lib/query-policy"

export const Route = createFileRoute("/onboarding")({
  beforeLoad: async ({ context }) => {
    const user = await context.queryClient.ensureQueryData({
      queryKey: keys.me,
      queryFn: fetchMeOrNull,
      staleTime: STALE.session,
    })
    if (!user) throw redirect({ to: "/login" })
    if (user.role !== "owner") throw redirect({ to: "/" })
  },
  component: OnboardingPage,
})

function OnboardingPage() {
  return (
    <AuthLayout
      title="Let’s make Kawave yours."
      description="You’re signed in. Here’s the planned setup for a new business."
      navigation={
        <Button variant="outline" render={<Link to="/" />}>
          Open workspace
        </Button>
      }
    >
      <Alert variant="warning">
        <AlertTitle>Onboarding design preview</AlertTitle>
        <AlertDescription>
          Your current account still belongs to this single-business
          installation. This page does not create a business, change
          permissions, or save setup progress.
        </AlertDescription>
      </Alert>
      <ol className="flex flex-col gap-6">
        <li>
          <h2 className="font-medium">1. Business details</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Business name, location and operating preferences.
          </p>
        </li>
        <li>
          <h2 className="font-medium">2. Team access</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Invite staff and assign permissions inside your business.
          </p>
        </li>
        <li>
          <h2 className="font-medium">3. Opening setup</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Review catalog, stock and accounting prerequisites before trading.
          </p>
        </li>
      </ol>
      <Button size="lg" render={<Link to="/" />}>
        Explore current workspace
      </Button>
      <p className="text-sm text-muted-foreground">
        Business isolation and guided setup will be connected in a later step.
      </p>
    </AuthLayout>
  )
}

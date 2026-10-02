import { createFileRoute, Link, redirect } from "@tanstack/react-router"

import { AuthLayout } from "@/components/auth-layout"
import { Button } from "@/components/ui/button"
import { LoginForm } from "@/features/auth/login-form"
import { fetchMeOrNull } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { STALE } from "@/lib/query-policy"

export const Route = createFileRoute("/login")({
  staleTime: STALE.session,
  beforeLoad: async ({ context }) => {
    const user = await context.queryClient.ensureQueryData({
      queryKey: keys.me,
      queryFn: fetchMeOrNull,
      staleTime: STALE.session,
    })
    if (user) {
      throw redirect({ to: "/" })
    }
  },
  component: LoginPage,
})

function LoginPage() {
  return (
    <AuthLayout
      title="Welcome back"
      description="Sign in to your workspace. Owners can explore business setup next; staff go straight to their work."
      navigation={
        <Button variant="ghost" render={<Link to="/signup" />}>
          Sign up
        </Button>
      }
    >
      <LoginForm />
    </AuthLayout>
  )
}

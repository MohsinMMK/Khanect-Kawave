import { createFileRoute, Link, redirect } from "@tanstack/react-router"

import { AuthLayout } from "@/components/auth-layout"
import { Button } from "@/components/ui/button"
import { LoginForm } from "@/features/auth/login-form"
import { readCurrentSession } from "@/lib/session-api"
import { keys } from "@/lib/query-keys"
import { STALE } from "@/lib/query-policy"

export const Route = createFileRoute("/login")({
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
      throw redirect({ to: "/" })
    }
  },
  component: LoginPage,
})

function LoginPage() {
  return (
    <AuthLayout
      title="Welcome back"
      description="Sign in to your workspace. New owners complete saved business settings before starting work."
      navigation={
        <Button
          role="link"
          nativeButton={false}
          variant="ghost"
          render={<Link to="/signup" />}
        >
          Sign up
        </Button>
      }
    >
      <LoginForm />
    </AuthLayout>
  )
}

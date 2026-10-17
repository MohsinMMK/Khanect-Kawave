import { createFileRoute, Link, redirect } from "@tanstack/react-router"

import { AuthLayout } from "@/components/auth-layout"
import { Button } from "@/components/ui/button"
import { LoginForm } from "@/features/auth/login-form"
import { googleSearch } from "@/lib/google-sign-in"
import { readCurrentSession } from "@/lib/session-api"
import { keys } from "@/lib/query-keys"
import { STALE } from "@/lib/query-policy"

export const Route = createFileRoute("/login")({
  validateSearch: googleSearch,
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
  const { google } = Route.useSearch()
  return (
    <AuthLayout
      variant="sign-in"
      title="Sign in to Kawave"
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
      <LoginForm googleResult={google} />
    </AuthLayout>
  )
}

import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router"

import { AuthLayout } from "@/components/auth-layout"
import { Button } from "@/components/ui/button"
import { CreatePasswordForm } from "@/features/auth/create-password-form"
import { needsFirstPassword } from "@/features/auth/first-password"
import { useAuth } from "@/lib/auth"
import { readCurrentSession } from "@/lib/session-api"
import { keys } from "@/lib/query-keys"

/**
 * Required step after a Google signup or Google invite: the account has no
 * password yet, so the app stays closed until one is created. Signed-out
 * visitors go to sign-in; accounts that already have a password go home.
 */
export const Route = createFileRoute("/create-password")({
  beforeLoad: async ({ context }) => {
    const user = await (
      context.authQueryClient ?? context.queryClient
    ).fetchQuery({
      queryKey: keys.me,
      queryFn: readCurrentSession,
      staleTime: 0,
    })
    if (!user) throw redirect({ to: "/login" })
    if (!needsFirstPassword(user)) throw redirect({ to: "/" })
  },
  component: CreatePasswordPage,
})

function CreatePasswordPage() {
  const auth = useAuth()
  const navigate = useNavigate()
  return (
    <AuthLayout
      title="Create a password"
      description="You signed up with Google. Add a password so you can also sign in with your email."
      navigation={
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            void auth
              .logout()
              .catch(() => undefined)
              .then(() => navigate({ to: "/login" }))
          }
        >
          Sign out
        </Button>
      }
    >
      <CreatePasswordForm email={auth.user?.identity?.email ?? ""} />
    </AuthLayout>
  )
}

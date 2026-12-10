import { shopHome } from "@/features/auth/shop-choices"
import { createFileRoute, redirect } from "@tanstack/react-router"

import { AccountPage } from "@/components/account-page"
import { SignOutButton } from "@/components/sign-out-button"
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
    if (!needsFirstPassword(user)) throw redirect(shopHome(user))
  },
  component: CreatePasswordPage,
})

function CreatePasswordPage() {
  const auth = useAuth()
  return (
    <AccountPage title="Add a password" headerAction={<SignOutButton />}>
      <CreatePasswordForm email={auth.user?.identity?.email ?? ""} />
    </AccountPage>
  )
}

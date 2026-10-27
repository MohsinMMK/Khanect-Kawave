import { createFileRoute, redirect } from "@tanstack/react-router"

import { AccountPage } from "@/components/account-page"
import { SignOutButton } from "@/components/sign-out-button"
import { AccessCodeForm } from "@/features/auth/access-code-form"
import { AccessDeclinedNotice } from "@/features/auth/access-declined"
import { needsFirstPassword } from "@/features/auth/first-password"
import { waitingForAccess } from "@/features/auth/shop-access"
import { WaitingOtherShops } from "@/features/auth/waiting-other-shops"
import { shellOnboardingRedirect } from "@/features/onboarding/onboarding-access"
import { useAuth } from "@/lib/auth"
import { readCurrentSession } from "@/lib/session-api"
import { keys } from "@/lib/query-keys"

/**
 * A shop started by signup waits here after its setup until the product
 * owner approves it (`docs/specs/platform.md`, Shop access). Shops that are
 * open go home; earlier required steps come first.
 */
export const Route = createFileRoute("/access")({
  beforeLoad: async ({ context }) => {
    const user = await (
      context.authQueryClient ?? context.queryClient
    ).fetchQuery({
      queryKey: keys.me,
      queryFn: readCurrentSession,
      staleTime: 0,
    })
    if (!user) throw redirect({ to: "/login" })
    if (needsFirstPassword(user)) throw redirect({ to: "/create-password" })
    if (shellOnboardingRedirect(user)) throw redirect({ to: "/onboarding" })
    if (!waitingForAccess(user)) throw redirect({ to: "/" })
  },
  component: AccessPage,
})

function AccessPage() {
  const auth = useAuth()
  const declined = auth.user?.current_business?.access_declined
  return (
    <AccountPage title="Shop approval" headerAction={<SignOutButton />}>
      {/* A declined shop's code and link no longer work. */}
      {declined ? (
        <AccessDeclinedNotice
          declined={declined}
          isOwner={auth.user?.role === "owner"}
        >
          <WaitingOtherShops />
        </AccessDeclinedNotice>
      ) : (
        <AccessCodeForm>
          <WaitingOtherShops />
        </AccessCodeForm>
      )}
    </AccountPage>
  )
}

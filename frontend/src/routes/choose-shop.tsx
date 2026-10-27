import { useState } from "react"
import { createFileRoute, redirect } from "@tanstack/react-router"

import { AccountPage } from "@/components/account-page"
import { SignOutButton } from "@/components/sign-out-button"
import { needsFirstPassword } from "@/features/auth/first-password"
import { ShopChooser } from "@/features/auth/shop-chooser"
import { readCurrentSession } from "@/lib/session-api"
import { keys } from "@/lib/query-keys"

/**
 * Sign-in sends a person who belongs to more than one shop here to pick the
 * one to open (`ShopChooser`). Signed out, it is the sign-in page.
 */
export const Route = createFileRoute("/choose-shop")({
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
  },
  component: ChooseShopPage,
})

function ChooseShopPage() {
  const [opening, setOpening] = useState(false)
  return (
    <AccountPage
      title="Open a shop"
      headerAction={<SignOutButton disabled={opening} />}
    >
      <ShopChooser onOpeningChange={setOpening} />
    </AccountPage>
  )
}

import { createFileRoute, redirect } from "@tanstack/react-router"

import { AuthLayout } from "@/components/auth-layout"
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
  return (
    <AuthLayout
      title="Choose a shop"
      description="You belong to more than one shop."
    >
      <ShopChooser />
    </AuthLayout>
  )
}

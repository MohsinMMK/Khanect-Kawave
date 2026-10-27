import { createFileRoute } from "@tanstack/react-router"

import { AccountPage } from "@/components/account-page"
import { ApproveShopForm } from "@/features/auth/approve-shop-form"

/** The product owner's emailed link that lets a new shop in. */
export const Route = createFileRoute("/approve-shop")({ component: Entry })

function Entry() {
  return (
    <AccountPage title="Shop approval link">
      <ApproveShopForm />
    </AccountPage>
  )
}

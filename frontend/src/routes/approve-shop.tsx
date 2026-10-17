import { createFileRoute } from "@tanstack/react-router"

import { AuthLayout } from "@/components/auth-layout"
import { ApproveShopForm } from "@/features/auth/approve-shop-form"

/** The product owner's emailed link that lets a new shop in. */
export const Route = createFileRoute("/approve-shop")({ component: Entry })

function Entry() {
  return (
    <AuthLayout
      title="Approve a new shop"
      description="Check the shop and its owner, then approve it."
    >
      <ApproveShopForm />
    </AuthLayout>
  )
}

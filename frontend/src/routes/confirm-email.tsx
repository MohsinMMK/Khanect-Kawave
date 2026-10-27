import { createFileRoute } from "@tanstack/react-router"
import { AccountPage } from "@/components/account-page"
import { ConfirmEmailForm } from "@/features/auth/confirm-email-form"
export const Route = createFileRoute("/confirm-email")({ component: Entry })
function Entry() {
  return (
    <AccountPage title="Confirm your new email">
      <ConfirmEmailForm />
    </AccountPage>
  )
}

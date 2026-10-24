import { createFileRoute } from "@tanstack/react-router"
import { AuthLayout } from "@/components/auth-layout"
import { ConfirmEmailForm } from "@/features/auth/confirm-email-form"
export const Route = createFileRoute("/confirm-email")({ component: Entry })
function Entry() {
  return (
    <AuthLayout variant="sign-in" title="Confirm your email">
      <ConfirmEmailForm />
    </AuthLayout>
  )
}

import { createFileRoute } from "@tanstack/react-router"
import { AuthLayout } from "@/components/auth-layout"
import { CredentialForm } from "@/features/auth/credential-form"
export const Route = createFileRoute("/setup")({ component: Entry })
function Entry() {
  return (
    <AuthLayout
      title="Confirm your business account"
      description="Confirm the email link, then sign in to continue."
    >
      <CredentialForm purpose="setup" />
    </AuthLayout>
  )
}

import { createFileRoute } from "@tanstack/react-router"
import { AuthLayout } from "@/components/auth-layout"
import { CredentialForm } from "@/features/auth/credential-form"
export const Route = createFileRoute("/invite")({ component: Entry })
function Entry() {
  return (
    <AuthLayout
      title="Join your business team"
      description="Confirm the email link, then sign in to continue."
    >
      <CredentialForm purpose="invite" />
    </AuthLayout>
  )
}

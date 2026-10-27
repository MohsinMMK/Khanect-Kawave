import { createFileRoute } from "@tanstack/react-router"
import { AccountPage } from "@/components/account-page"
import { CredentialForm } from "@/features/auth/credential-form"
export const Route = createFileRoute("/reset")({ component: Entry })
function Entry() {
  return (
    <AccountPage title="Reset password">
      <CredentialForm purpose="reset" />
    </AccountPage>
  )
}

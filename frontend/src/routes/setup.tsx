import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { AccountPage } from "@/components/account-page"
import { CredentialForm } from "@/features/auth/credential-form"
import { useAuth } from "@/lib/auth"
export const Route = createFileRoute("/setup")({ component: Entry })
function Entry() {
  const { refreshSession } = useAuth()
  const navigate = useNavigate()
  return (
    <AccountPage title="Finish creating your account">
      <CredentialForm
        purpose="setup"
        onSignedIn={async () => {
          await refreshSession().catch(() => undefined)
          // Replace so Back from setup step 1 does not reopen the used link.
          await navigate({ to: "/onboarding", replace: true })
        }}
      />
    </AccountPage>
  )
}

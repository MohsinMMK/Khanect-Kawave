import { createFileRoute } from "@tanstack/react-router"
import { AccountPage } from "@/components/account-page"
import { CredentialForm } from "@/features/auth/credential-form"
import { googleSearch } from "@/lib/google-sign-in"
export const Route = createFileRoute("/invite")({
  validateSearch: googleSearch,
  component: Entry,
})
function Entry() {
  const { google } = Route.useSearch()
  return (
    <AccountPage title="Accept an invitation">
      <CredentialForm purpose="invite" googleResult={google} />
    </AccountPage>
  )
}

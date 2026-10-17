import { createFileRoute } from "@tanstack/react-router"
import { AuthLayout } from "@/components/auth-layout"
import { CredentialForm } from "@/features/auth/credential-form"
import { googleSearch } from "@/lib/google-sign-in"
export const Route = createFileRoute("/invite")({
  validateSearch: googleSearch,
  component: Entry,
})
function Entry() {
  const { google } = Route.useSearch()
  return (
    <AuthLayout
      title="Join your shop team"
      description="Confirm the email link, then sign in to continue."
    >
      <CredentialForm purpose="invite" googleResult={google} />
    </AuthLayout>
  )
}

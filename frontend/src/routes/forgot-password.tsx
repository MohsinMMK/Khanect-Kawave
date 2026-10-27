import { createFileRoute, Link } from "@tanstack/react-router"
import { AccountPage } from "@/components/account-page"
import { Button } from "@/components/ui/button"
import { ForgotPasswordForm } from "@/features/auth/forgot-password-form"
export const Route = createFileRoute("/forgot-password")({
  component: Recovery,
})
function Recovery() {
  return (
    <AccountPage
      title="Recover account access"
      headerAction={
        <Button
          role="link"
          nativeButton={false}
          variant="ghost"
          render={<Link to="/login" />}
        >
          Sign in
        </Button>
      }
    >
      <ForgotPasswordForm />
    </AccountPage>
  )
}

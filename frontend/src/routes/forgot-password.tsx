import { createFileRoute, Link } from "@tanstack/react-router"
import { AuthLayout } from "@/components/auth-layout"
import { Button } from "@/components/ui/button"
import { ForgotPasswordForm } from "@/features/auth/forgot-password-form"
export const Route = createFileRoute("/forgot-password")({
  component: Recovery,
})
function Recovery() {
  return (
    <AuthLayout
      title="Recover account access"
      description="Request a reset link for your verified account email."
      navigation={
        <Button variant="ghost" render={<Link to="/login" />}>
          Sign in
        </Button>
      }
    >
      <ForgotPasswordForm />
    </AuthLayout>
  )
}

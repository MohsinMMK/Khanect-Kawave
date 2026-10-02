import { createFileRoute, Link } from "@tanstack/react-router"

import { AuthLayout } from "@/components/auth-layout"
import { Button } from "@/components/ui/button"
import { SignupForm } from "@/features/auth/signup-form"

export const Route = createFileRoute("/signup")({ component: SignupPage })

function SignupPage() {
  return (
    <AuthLayout
      title="Create your account"
      description="Verify your email to start a business, or open the invitation link from your business admin."
      navigation={
        <Button variant="ghost" render={<Link to="/login" />}>
          Sign in
        </Button>
      }
    >
      <SignupForm />
    </AuthLayout>
  )
}

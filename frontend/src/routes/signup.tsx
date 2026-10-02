import { createFileRoute, Link } from "@tanstack/react-router"

import { AuthLayout } from "@/components/auth-layout"
import { Button } from "@/components/ui/button"
import { SignupForm } from "@/features/auth/signup-form"

export const Route = createFileRoute("/signup")({ component: SignupPage })

function SignupPage() {
  return (
    <AuthLayout
      title="Create your account"
      description="Start a business as its owner, or join a team with your owner’s invitation. Business setup follows sign-in. Signup is a local design preview, not registration."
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

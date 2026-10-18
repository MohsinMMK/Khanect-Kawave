import { createFileRoute, Link } from "@tanstack/react-router"

import { AuthLayout } from "@/components/auth-layout"
import { Button } from "@/components/ui/button"
import { SignupForm } from "@/features/auth/signup-form"
import { googleSearch } from "@/lib/google-sign-in"

export const Route = createFileRoute("/signup")({
  validateSearch: googleSearch,
  component: SignupPage,
})

function SignupPage() {
  const { google } = Route.useSearch()
  return (
    <AuthLayout
      title="Create your account"
      description="Start a shop. You name it and set it up next."
      navigation={
        <Button variant="ghost" render={<Link to="/login" />}>
          Sign in
        </Button>
      }
    >
      <SignupForm googleResult={google} />
    </AuthLayout>
  )
}

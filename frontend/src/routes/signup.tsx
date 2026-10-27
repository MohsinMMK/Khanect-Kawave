import { createFileRoute, Link } from "@tanstack/react-router"

import { AccountPage } from "@/components/account-page"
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
    <AccountPage
      title="Sign up for Kawave"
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
      <SignupForm googleResult={google} />
    </AccountPage>
  )
}

import type { ReactNode } from "react"
import { Link } from "@tanstack/react-router"
import { Button } from "./ui/button"
import { Alert, AlertDescription, AlertTitle } from "./ui/alert"

export function SessionAccessGate({
  userPresent,
  isLoading,
  isError,
  children,
}: {
  userPresent: boolean
  isLoading: boolean
  isError: boolean
  children: ReactNode
}) {
  if (userPresent) return children
  return (
    <Alert aria-live="polite">
      <AlertTitle>
        {isLoading
          ? "Checking access"
          : isError
            ? "We can’t check your sign-in"
            : "You were signed out"}
      </AlertTitle>
      <AlertDescription>
        {isLoading
          ? "Your workspace will reopen after access is confirmed."
          : isError
            ? "Check your connection, then sign in to confirm access."
            : "Sign in to reopen your workspace."}
        {!isLoading ? (
          <Button
            role="link"
            nativeButton={false}
            variant="outline"
            render={<Link to="/login" />}
          >
            Sign in
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  )
}

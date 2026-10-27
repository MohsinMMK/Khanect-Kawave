import { Link } from "@tanstack/react-router"
import { useEffect, useState } from "react"

import { ErrorAlert } from "@/components/query-state"
import { AccountAlert, AccountStep } from "@/components/account-page"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  captureFragmentToken,
  clearFragmentToken,
  confirmEmailChange,
} from "@/lib/account-lifecycle"
import { ApiRequestError } from "@/lib/http"

type Step = "checking" | "invalid" | "done" | { failed: unknown }

/**
 * `/confirm-email#t=…`: the link a Console email change sends to a shop
 * person's new inbox. Opening it moves their sign-in to the new address.
 */
export function ConfirmEmailForm() {
  const [token] = useState(() => captureFragmentToken("shop-email"))
  const [step, setStep] = useState<Step>(token ? "checking" : "invalid")

  useEffect(() => {
    if (!token) return
    let current = true
    confirmEmailChange(token).then(
      () => {
        clearFragmentToken("shop-email")
        if (current) setStep("done")
      },
      (error: unknown) => {
        if (!current) return
        // An expired, used or unknown link is refused as signed out.
        const ended = error instanceof ApiRequestError && error.status === 401
        setStep(ended ? "invalid" : { failed: error })
      }
    )
    return () => {
      current = false
    }
  }, [token])

  if (step === "done")
    return (
      <AccountStep
        title="Your email is changed"
        description="Sign in with the new address from now on."
        action={
          <Button
            role="link"
            nativeButton={false}
            render={<Link to="/login" />}
          >
            Sign in
          </Button>
        }
      />
    )
  return (
    <AccountStep title="Confirm your email">
      {step === "checking" ? (
        <div role="status" className="flex justify-center py-6">
          <Spinner aria-label="Confirming your email" />
        </div>
      ) : step === "invalid" ? (
        <AccountAlert title="This link has expired or was already used">
          Ask the person who changed your email to send a new link.
        </AccountAlert>
      ) : (
        <ErrorAlert
          error={step.failed}
          title="We couldn’t confirm your email"
        />
      )}
    </AccountStep>
  )
}

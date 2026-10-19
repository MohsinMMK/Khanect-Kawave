import { useRef, useState, type FormEvent } from "react"
import { useQuery } from "@tanstack/react-query"
import { AccountPasswordInput } from "@/components/account-fields"
import { GoogleButton, SignInDivider } from "@/components/google-sign-in"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  fetchLifecycleStatus,
  newPasswordError,
  resendSetup,
  signupAccount,
} from "@/lib/account-lifecycle"
import {
  continueWithGoogle,
  googleResultMessage,
  type GoogleResultCode,
  googleStartError,
} from "@/lib/google-sign-in"
import { ApiRequestError } from "@/lib/http"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { SectionTitle } from "@/components/workspace-heading"

export function SignupForm({
  googleResult,
}: { googleResult?: GoogleResultCode } = {}) {
  const status = useQuery({
    queryKey: ["public", "lifecycle-status"],
    queryFn: ({ signal }) => fetchLifecycleStatus(signal),
    retry: false,
  })
  return (
    <div className="flex flex-col gap-6">
      {googleResult ? (
        <Alert variant="destructive">
          <AlertTitle>{googleResultMessage(googleResult).title}</AlertTitle>
          <AlertDescription>
            {googleResultMessage(googleResult).message}
          </AlertDescription>
        </Alert>
      ) : null}
      {status.isPending ? (
        <LoadingBlock label="Checking registration" />
      ) : status.isError ? (
        <ErrorAlert
          error={status.error}
          onRetry={() => void status.refetch()}
        />
      ) : status.data.signup_open || status.data.google_signup_open ? (
        <RegistrationForm
          email={status.data.signup_open}
          google={status.data.google_signup_open === true}
        />
      ) : (
        <Alert>
          <AlertTitle>Registration unavailable</AlertTitle>
          <AlertDescription>
            Shop registration is currently closed or email delivery is
            unavailable. Existing staff can still sign in.
          </AlertDescription>
        </Alert>
      )}
      <p className="text-sm text-muted-foreground">
        Joining a team? Open the invitation email from the shop owner.
      </p>
    </div>
  )
}

type Draft = { email: string; password: string; confirm: string }

/**
 * Email signup asks for the email and the password twice; the shop details
 * come after the email is confirmed. Google signup needs nothing up front:
 * Google proves the email.
 */
function RegistrationForm({
  email,
  google,
}: {
  email: boolean
  google: boolean
}) {
  const [draft, setDraft] = useState<Draft>({
    email: "",
    password: "",
    confirm: "",
  })
  const [errors, setErrors] = useState<Partial<Record<keyof Draft, string>>>({})
  const [visible, setVisible] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [accepted, setAccepted] = useState(false)
  const [resent, setResent] = useState(false)
  // Which action is running, so only its own button says it is working.
  const [running, setRunning] = useState<"email" | "google" | "resend" | null>(
    null
  )
  const pending = running !== null
  const [googleError, setGoogleError] = useState<{
    title: string
    message: string
  } | null>(null)
  const lock = useRef(false)
  const form = useRef<HTMLFormElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  async function signUpWithGoogle() {
    if (lock.current) return
    setGoogleError(null)
    lock.current = true
    setRunning("google")
    try {
      await continueWithGoogle("sign_up")
    } catch (failure) {
      lock.current = false
      setRunning(null)
      setGoogleError(googleStartError(failure))
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (lock.current) return
    const next: Partial<Record<keyof Draft, string>> = {}
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim()))
      next.email = "Enter a valid email address."
    const passwordError = newPasswordError(draft.password)
    if (passwordError) next.password = passwordError
    else if (draft.confirm !== draft.password)
      next.confirm = "Passwords don’t match."
    setErrors(next)
    const invalid = Object.keys(next)[0]
    if (invalid) {
      form.current
        ?.querySelector<HTMLInputElement>(`[name="${invalid}"]`)
        ?.focus()
      return
    }
    lock.current = true
    setRunning("email")
    setError(null)
    try {
      const response = await signupAccount({
        email: draft.email.trim(),
        password: draft.password,
      })
      if (!response.accepted)
        throw new Error("Registration could not be confirmed.")
      setDraft({ ...draft, password: "", confirm: "" })
      setVisible(false)
      setAccepted(true)
      requestAnimationFrame(() => heading.current?.focus())
    } catch (failure) {
      setError(failure)
      if (failure instanceof ApiRequestError)
        setErrors({ ...failure.fieldErrors })
    } finally {
      lock.current = false
      setRunning(null)
    }
  }
  if (accepted)
    return (
      <div className="flex flex-col gap-4">
        <SectionTitle ref={heading} tabIndex={-1} className="outline-none">
          Check your email
        </SectionTitle>
        <p className="text-sm text-muted-foreground">
          If this address can sign up, a confirmation link is on its way to{" "}
          {draft.email.trim()}. Open it and enter the password you chose to set
          up your shop.
        </p>
        {error ? <ErrorAlert error={error} /> : null}
        {resent ? (
          <p role="status" className="text-sm">
            A new link is on its way. The previous link no longer works.
          </p>
        ) : null}
        <Button
          variant="outline"
          disabled={pending}
          onClick={async () => {
            if (lock.current) return
            lock.current = true
            setRunning("resend")
            setError(null)
            try {
              const response = await resendSetup(draft.email.trim())
              if (!response.accepted)
                throw new Error("The email could not be sent again.")
              setResent(true)
            } catch (failure) {
              setError(failure)
            } finally {
              lock.current = false
              setRunning(null)
            }
          }}
        >
          {running === "resend" ? "Sending…" : "Send the link again"}
        </Button>
      </div>
    )
  const googleButton = google ? (
    <GoogleButton
      size="lg"
      disabled={pending}
      onClick={() => void signUpWithGoogle()}
    >
      {running === "google" ? "Opening Google…" : "Continue with Google"}
    </GoogleButton>
  ) : null
  if (!email)
    return (
      <FieldGroup density="form-compact">
        {googleError ? (
          <Alert variant="destructive">
            <AlertTitle>{googleError.title}</AlertTitle>
            <AlertDescription>{googleError.message}</AlertDescription>
          </Alert>
        ) : null}
        {googleButton}
      </FieldGroup>
    )
  const update = (key: keyof Draft, value: string) => {
    setDraft({ ...draft, [key]: value })
    setErrors({ ...errors, [key]: undefined })
  }
  return (
    <form ref={form} noValidate onSubmit={(event) => void submit(event)}>
      {error ? <ErrorAlert error={error} /> : null}
      <FieldGroup density="form-compact">
        {googleError ? (
          <Alert variant="destructive">
            <AlertTitle>{googleError.title}</AlertTitle>
            <AlertDescription>{googleError.message}</AlertDescription>
          </Alert>
        ) : null}
        <Field data-invalid={Boolean(errors.email) || undefined}>
          <FieldLabel htmlFor="signup-email">Email address</FieldLabel>
          <Input
            id="signup-email"
            name="email"
            type="email"
            autoComplete="email"
            maxLength={254}
            required
            disabled={pending}
            value={draft.email}
            aria-invalid={Boolean(errors.email)}
            aria-describedby={errors.email ? "signup-email-error" : undefined}
            onChange={(event) => update("email", event.target.value)}
          />
          {errors.email ? (
            <FieldError id="signup-email-error">{errors.email}</FieldError>
          ) : null}
        </Field>
        <Field data-invalid={Boolean(errors.password) || undefined}>
          <FieldLabel htmlFor="signup-password">Password</FieldLabel>
          <AccountPasswordInput
            id="signup-password"
            name="password"
            autoComplete="new-password"
            maxLength={512}
            required
            disabled={pending}
            visible={visible}
            onVisibilityChange={setVisible}
            value={draft.password}
            aria-invalid={Boolean(errors.password)}
            aria-describedby={
              errors.password ? "signup-password-error" : "signup-password-hint"
            }
            onChange={(event) => update("password", event.target.value)}
          />
          {errors.password ? (
            <FieldError id="signup-password-error">
              {errors.password}
            </FieldError>
          ) : (
            <FieldDescription id="signup-password-hint">
              At least 15 characters. A short sentence works well.
            </FieldDescription>
          )}
        </Field>
        <Field data-invalid={Boolean(errors.confirm) || undefined}>
          <FieldLabel htmlFor="signup-confirm">Confirm password</FieldLabel>
          <AccountPasswordInput
            id="signup-confirm"
            name="confirm"
            autoComplete="new-password"
            maxLength={512}
            required
            disabled={pending}
            visible={visible}
            onVisibilityChange={setVisible}
            value={draft.confirm}
            aria-invalid={Boolean(errors.confirm)}
            aria-describedby={
              errors.confirm ? "signup-confirm-error" : undefined
            }
            onChange={(event) => update("confirm", event.target.value)}
          />
          {errors.confirm ? (
            <FieldError id="signup-confirm-error">{errors.confirm}</FieldError>
          ) : null}
        </Field>
        <Button type="submit" size="lg" disabled={pending}>
          {running === "email" ? "Creating account…" : "Create account"}
        </Button>
        {googleButton ? (
          <>
            <SignInDivider />
            {googleButton}
          </>
        ) : null}
      </FieldGroup>
    </form>
  )
}

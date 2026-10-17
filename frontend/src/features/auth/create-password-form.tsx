import { useEffect, useRef, useState, type FormEvent } from "react"
import { useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import { SquareLock02Icon } from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { AccountPasswordInput } from "@/components/account-fields"
import { GoogleButton } from "@/components/google-sign-in"
import { ErrorAlert } from "@/components/query-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { newPasswordError } from "@/lib/account-lifecycle"
import { useAuth } from "@/lib/auth"
import {
  confirmWithGoogle,
  GoogleWindowError,
  setFirstPassword,
} from "@/lib/google-sign-in"
import { ApiRequestError } from "@/lib/http"
import { notifySessionChanged } from "@/lib/session-notice"

const MISMATCH = "The passwords don’t match."

/**
 * The required first password for an account that signed up with Google.
 * The email is the Google one and cannot change here; the person signs in
 * later with it and this password, or with Google. Right after the Google
 * sign-in the server accepts the password as it is. Once that window has
 * passed it asks for Google again, and the button turns into a Google
 * confirmation that keeps the typed passwords. While the Google window is
 * open, Cancel stops waiting for it: the page cannot see that window close.
 */
export function CreatePasswordForm({ email }: { email: string }) {
  const auth = useAuth()
  const navigate = useNavigate()
  const [password, setPassword] = useState("")
  const [again, setAgain] = useState("")
  const [visible, setVisible] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const [needsGoogle, setNeedsGoogle] = useState(false)
  const [waitingForGoogle, setWaitingForGoogle] = useState(false)
  const lock = useRef(false)
  const googleWait = useRef<AbortController | null>(null)
  const passwordInput = useRef<HTMLInputElement>(null)
  const againInput = useRef<HTMLInputElement>(null)

  const passwordProblem = newPasswordError(password)
  const againProblem = again === password ? null : MISMATCH
  const shownPassword = attempted ? passwordProblem : null
  const shownAgain = attempted && !passwordProblem ? againProblem : null

  useEffect(() => () => googleWait.current?.abort(), [])

  async function finish(signedOut: boolean) {
    notifySessionChanged()
    if (signedOut) {
      toast.success("Password created. Sign in with your email and password.")
      await auth.refreshSession().catch(() => null)
      await navigate({ to: "/login" })
      return
    }
    toast.success("Password created")
    await auth.refreshSession().catch(() => null)
    await navigate({ to: "/" })
  }

  async function save(withGoogle: boolean) {
    if (lock.current) return
    setAttempted(true)
    setFailure(null)
    if (passwordProblem) {
      passwordInput.current?.focus()
      return
    }
    if (againProblem) {
      againInput.current?.focus()
      return
    }
    lock.current = true
    setPending(true)
    const controller = withGoogle ? new AbortController() : null
    googleWait.current = controller
    setWaitingForGoogle(Boolean(controller))
    try {
      // confirmWithGoogle opens its window before any await, inside the click.
      const confirmation = controller
        ? await confirmWithGoogle(controller.signal)
        : undefined
      googleWait.current = null
      setWaitingForGoogle(false)
      const result = await setFirstPassword(password, confirmation)
      await finish(result.signed_out)
    } catch (error) {
      if (
        error instanceof ApiRequestError &&
        error.code === "google_confirmation_required"
      )
        setNeedsGoogle(true)
      else if (error instanceof GoogleWindowError && error.code === "closed")
        setFailure(new Error("Google check cancelled. Try again."))
      else setFailure(error)
    } finally {
      if (googleWait.current === controller) googleWait.current = null
      setWaitingForGoogle(false)
      lock.current = false
      setPending(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void save(needsGoogle)
  }

  return (
    <form noValidate onSubmit={submit}>
      <FieldGroup density="form-compact">
        <Field>
          <FieldLabel htmlFor="create-password-email">Email</FieldLabel>
          <InputGroup>
            <InputGroupInput
              id="create-password-email"
              type="email"
              autoComplete="username"
              value={email}
              readOnly
              aria-describedby="create-password-email-help"
            />
            <InputGroupAddon align="inline-end">
              <HugeiconsIcon icon={SquareLock02Icon} aria-hidden="true" />
            </InputGroupAddon>
          </InputGroup>
          <FieldDescription id="create-password-email-help">
            From your Google account. Sign in with this email and the password
            below, or with Google.
          </FieldDescription>
        </Field>
        <Field data-invalid={Boolean(shownPassword) || undefined}>
          <FieldLabel htmlFor="create-password-new">Password</FieldLabel>
          <AccountPasswordInput
            ref={passwordInput}
            id="create-password-new"
            autoComplete="new-password"
            maxLength={512}
            value={password}
            disabled={pending}
            visible={visible}
            onVisibilityChange={setVisible}
            aria-invalid={Boolean(shownPassword) || undefined}
            aria-describedby={
              shownPassword
                ? "create-password-new-error"
                : "create-password-hint"
            }
            onChange={(event) => setPassword(event.target.value)}
          />
          {shownPassword ? (
            <FieldError id="create-password-new-error">
              {shownPassword}
            </FieldError>
          ) : (
            <FieldDescription id="create-password-hint">
              Use 15–256 characters without control characters.
            </FieldDescription>
          )}
        </Field>
        <Field data-invalid={Boolean(shownAgain) || undefined}>
          <FieldLabel htmlFor="create-password-again">
            Re-enter password
          </FieldLabel>
          <AccountPasswordInput
            ref={againInput}
            id="create-password-again"
            autoComplete="new-password"
            maxLength={512}
            value={again}
            disabled={pending}
            visible={visible}
            onVisibilityChange={setVisible}
            aria-invalid={Boolean(shownAgain) || undefined}
            aria-describedby={
              shownAgain ? "create-password-again-error" : undefined
            }
            onChange={(event) => setAgain(event.target.value)}
          />
          {shownAgain ? (
            <FieldError id="create-password-again-error">
              {shownAgain}
            </FieldError>
          ) : null}
        </Field>
        {needsGoogle ? (
          <Alert>
            <AlertTitle>Confirm with Google</AlertTitle>
            <AlertDescription>
              Your Google sign-in was a while ago. Confirm it is you with Google
              to create your password.
            </AlertDescription>
          </Alert>
        ) : null}
        {failure ? (
          <ErrorAlert error={failure} title="Password not created" />
        ) : null}
        {waitingForGoogle ? (
          <>
            <Button type="submit" size="lg" disabled aria-busy>
              <Spinner data-icon="inline-start" aria-hidden="true" />
              Waiting for Google…
            </Button>
            <Button
              type="button"
              size="lg"
              variant="outline"
              onClick={() => googleWait.current?.abort()}
            >
              Cancel
            </Button>
          </>
        ) : needsGoogle ? (
          <GoogleButton
            size="lg"
            type="submit"
            disabled={pending}
            aria-busy={pending || undefined}
          >
            {pending ? "Creating…" : "Confirm with Google and create"}
          </GoogleButton>
        ) : (
          <Button
            type="submit"
            size="lg"
            disabled={pending}
            aria-busy={pending || undefined}
          >
            {pending ? (
              <>
                <Spinner data-icon="inline-start" aria-hidden="true" />
                Creating…
              </>
            ) : (
              "Create password"
            )}
          </Button>
        )}
      </FieldGroup>
    </form>
  )
}

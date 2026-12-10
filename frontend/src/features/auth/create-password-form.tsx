import { shopHome } from "@/features/auth/shop-choices"
import { useEffect, useRef, useState, type FormEvent } from "react"
import { useNavigate } from "@tanstack/react-router"
import { HugeiconsIcon } from "@hugeicons/react"
import { SquareLock02Icon } from "@hugeicons/core-free-icons"
import { toast } from "@/lib/toast"

import { AccountPasswordInput } from "@/components/account-fields"
import { GoogleButton } from "@/components/google-sign-in"
import { ErrorAlert } from "@/components/query-state"
import { AccountAlert, AccountStep } from "@/components/account-page"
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
    const user = await auth.refreshSession().catch(() => null)
    await navigate(user ? shopHome(user) : { to: "/" })
  }

  /**
   * The account already has a password (created in another tab, or by an
   * earlier try whose answer was lost). Nothing is left to do here: read the
   * session again and open the app, which no longer asks for one.
   */
  async function alreadyCreated() {
    notifySessionChanged()
    toast.success("Your account already has a password")
    const user = await auth.refreshSession().catch(() => null)
    await navigate(user ? shopHome(user) : { to: "/" })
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
      else if (
        error instanceof ApiRequestError &&
        error.status === 409 &&
        error.code === "conflict"
      )
        await alreadyCreated()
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
    <AccountStep
      title="Create a password"
      description="You signed up with Google. Add a password so you can also sign in with your email."
      onSubmit={submit}
      action={
        waitingForGoogle ? (
          <Button type="submit" disabled aria-busy>
            <Spinner data-icon="inline-start" aria-hidden="true" />
            Waiting for Google…
          </Button>
        ) : needsGoogle ? (
          <GoogleButton
            type="submit"
            disabled={pending}
            aria-busy={pending || undefined}
          >
            {pending ? "Creating…" : "Confirm with Google and create"}
          </GoogleButton>
        ) : (
          <Button
            type="submit"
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
        )
      }
      secondary={
        waitingForGoogle ? (
          <Button
            type="button"
            variant="link"
            size="text-link"
            onClick={() => googleWait.current?.abort()}
          >
            Cancel
          </Button>
        ) : undefined
      }
    >
      <FieldGroup density="form-compact">
        {needsGoogle ? (
          <AccountAlert title="Confirm with Google" variant="default">
            Your Google sign-in was a while ago. Confirm it is you with Google
            to create your password.
          </AccountAlert>
        ) : null}
        {failure ? (
          <ErrorAlert error={failure} title="Password not created" />
        ) : null}
        <Field>
          <FieldLabel htmlFor="create-password-email">Email</FieldLabel>
          <InputGroup>
            <InputGroupInput
              id="create-password-email"
              type="email"
              autoComplete="username"
              value={email}
              readOnly
            />
            <InputGroupAddon align="inline-end">
              <HugeiconsIcon icon={SquareLock02Icon} aria-hidden="true" />
            </InputGroupAddon>
          </InputGroup>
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
      </FieldGroup>
    </AccountStep>
  )
}

import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"

import { AccountHelp, AccountPasswordInput } from "@/components/account-fields"
import { GoogleButton, SignInDivider } from "@/components/google-sign-in"
import { toFieldErrors, requiredTrimmed } from "@/components/form-utils"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { shopHome } from "@/features/auth/shop-choices"
import { fetchLifecycleStatus } from "@/lib/account-lifecycle"
import { useAuth } from "@/lib/auth"
import {
  continueWithGoogle,
  googleResultMessage,
  googleStartError,
  type GoogleResultCode,
} from "@/lib/google-sign-in"
import { ApiRequestError } from "@/lib/http"

type LoginErrors = {
  username?: string
  password?: string
  code?: string
}

type ServerError = {
  title: string
  message: string
  retryable: boolean
}

const CONSOLE_REFUSED: ServerError = {
  title: "Sign-in failed",
  message: "This account can’t open the Console.",
  retryable: false,
}

/**
 * Email or username and password, then the authenticator code when two-factor
 * is on. `shop` (the default) opens `/choose-shop` for a managed account
 * (which opens the only shop straight away) and the shop for a username. `console` is the product owner's Console sign-in:
 * no Google or shop-staff help, and it opens only for the owner's account.
 *
 * A sign-in or sign-out starts a new session workspace, which remounts this
 * form, so what has to outlast one travels in the URL: the Google result and
 * the Console refusal (`consoleRefused`).
 */
export function LoginForm({
  googleResult,
  destination = "shop",
  consoleRefused = false,
}: {
  googleResult?: GoogleResultCode
  destination?: "shop" | "console"
  consoleRefused?: boolean
} = {}) {
  const { login, logout } = useAuth()
  const forConsole = destination === "console"
  const navigate = useNavigate()
  const [showPassword, setShowPassword] = useState(false)
  const [googlePending, setGooglePending] = useState(false)
  const [serverError, setServerError] = useState<ServerError | null>(() =>
    googleResult
      ? { ...googleResultMessage(googleResult), retryable: false }
      : consoleRefused
        ? CONSOLE_REFUSED
        : null
  )
  const status = useQuery({
    queryKey: ["public", "lifecycle-status"],
    queryFn: ({ signal }) => fetchLifecycleStatus(signal),
    enabled: !forConsole,
  })
  async function signInWithGoogle() {
    setServerError(null)
    setGooglePending(true)
    try {
      await continueWithGoogle("sign_in")
    } catch (error) {
      setGooglePending(false)
      setServerError(googleStartError(error))
    }
  }

  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [errors, setErrors] = useState<LoginErrors>({})
  const [pending, setPending] = useState(false)
  // Two-factor sign-in: after `two_factor_required` the form asks for the
  // code and sends the same email and password again with it.
  const [codeStep, setCodeStep] = useState(false)
  const [code, setCode] = useState("")
  function leaveCodeStep() {
    setCodeStep(false)
    setCode("")
    setErrors({})
    setServerError(null)
  }

  async function submit() {
    if (pending) return
    if (codeStep) {
      const codeError = requiredTrimmed(code, "Code")
      setErrors({ code: codeError })
      if (codeError) return
      setPending(true)
      try {
        await signIn(username, password, code.trim())
      } finally {
        setPending(false)
      }
      return
    }
    const nextErrors: LoginErrors = {
      username: requiredTrimmed(
        username,
        forConsole ? "Email" : "Email or username"
      ),
      password: requiredTrimmed(password, "Password"),
    }
    setErrors(nextErrors)
    if (nextErrors.username || nextErrors.password) return
    setPending(true)
    try {
      await signIn(username, password)
    } finally {
      setPending(false)
    }
  }

  async function signIn(
    usernameValue: string,
    passwordValue: string,
    codeValue?: string
  ) {
    setServerError(null)
    try {
      const user = await login(usernameValue.trim(), passwordValue, codeValue)
      if (forConsole) {
        if (user.identity?.console === true) {
          await navigate({ to: "/console", replace: true })
          return
        }
        // Any other account is signed straight out again (tried twice; if
        // the server stays out of reach it opens the person's own shop, and
        // the Console itself still answers them "not found").
        if (codeStep) leaveCodeStep()
        setPassword("")
        await logout()
          .catch(() => logout())
          .catch(() => undefined)
        setServerError(CONSOLE_REFUSED)
        await navigate({
          to: "/console/sign-in",
          search: { refused: true },
          replace: true,
        })
        return
      }
      // A managed account may belong to several shops; the chooser reads
      // them and opens the only one straight away.
      await navigate(
        user.identity?.kind === "managed"
          ? { to: "/choose-shop", replace: true }
          : shopHome(user)
      )
    } catch (error) {
      if (
        error instanceof ApiRequestError &&
        error.code === "two_factor_required"
      ) {
        setCodeStep(true)
        return
      }
      if (
        error instanceof ApiRequestError &&
        error.code === "two_factor_invalid"
      ) {
        setErrors({
          code: "That code did not work. Check your authenticator app and try the newest code.",
        })
        return
      }
      if (
        error instanceof ApiRequestError &&
        error.code === "two_factor_locked"
      ) {
        // Five wrong codes in a row lock the factor for 15 minutes; even the
        // right code is refused until then.
        setErrors({
          code: "Too many wrong codes. Wait 15 minutes and try again.",
        })
        return
      }
      if (error instanceof ApiRequestError && error.status === 401) {
        if (codeStep) leaveCodeStep()
        setServerError({
          title: "Sign-in failed",
          message: "Invalid username or password.",
          retryable: false,
        })
        return
      }
      if (error instanceof ApiRequestError && error.status === 429) {
        // The sign-in limit; an immediate retry would be refused again.
        setServerError({
          title: "Sign-in paused",
          message:
            "Too many sign-in attempts. Wait a few minutes and try again.",
          retryable: false,
        })
        return
      }
      setServerError({
        title: "Service unavailable",
        message:
          "We couldn’t reach the sign-in service. Check your connection and try again.",
        retryable: true,
      })
    }
  }

  return (
    <form
      className="mx-auto flex w-full max-w-md flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        event.stopPropagation()
        void submit()
      }}
    >
      {serverError ? (
        <Alert variant="destructive">
          <AlertTitle>{serverError.title}</AlertTitle>
          <AlertDescription layout="inline-action">
            <span>{serverError.message}</span>
            {serverError.retryable ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => void submit()}
              >
                Try again
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      {codeStep ? (
        <FieldGroup density="form-compact">
          <Field data-invalid={errors.code ? true : undefined}>
            <FieldLabel htmlFor="sign-in-code">Authenticator code</FieldLabel>
            <p id="sign-in-code-hint" className="text-sm text-muted-foreground">
              Two-factor sign-in is on. Enter the 6-digit code from your
              authenticator app, or one of your recovery codes.
            </p>
            <Input
              fieldSize="lg"
              id="sign-in-code"
              name="code"
              dir="ltr"
              autoComplete="one-time-code"
              autoFocus
              maxLength={32}
              value={code}
              aria-invalid={Boolean(errors.code)}
              aria-describedby={
                errors.code
                  ? "sign-in-code-hint sign-in-code-error"
                  : "sign-in-code-hint"
              }
              onChange={(event) => {
                setCode(event.target.value)
                setErrors({})
              }}
            />
            <FieldError
              id="sign-in-code-error"
              errors={toFieldErrors(errors.code ? [errors.code] : [])}
            />
          </Field>
          <Button type="submit" size="account-submit" disabled={pending}>
            {pending ? "Checking…" : "Verify and sign in"}
          </Button>
          <Button type="button" variant="ghost" onClick={leaveCodeStep}>
            Use a different account
          </Button>
        </FieldGroup>
      ) : (
        <FieldGroup density="form-compact">
          <Field data-invalid={errors.username ? true : undefined}>
            <div className="flex min-h-6 items-center gap-2">
              <FieldLabel htmlFor="username">
                {forConsole ? "Email" : "Email or username"}
              </FieldLabel>
              {forConsole ? null : (
                <>
                  <AccountHelp label="About email or username">
                    Use your verified account email or the username supplied by
                    your shop owner. For access or a password reset, contact
                    your owner.
                  </AccountHelp>
                  <span id="username-hint" className="sr-only">
                    Use your verified account email or the username supplied by
                    your shop owner. For access or a password reset, contact
                    your owner.
                  </span>
                </>
              )}
            </div>
            <Input
              fieldSize="lg"
              id="username"
              name="username"
              autoComplete="username"
              value={username}
              aria-invalid={Boolean(errors.username)}
              aria-describedby={
                [
                  forConsole ? null : "username-hint",
                  errors.username ? "username-error" : null,
                ]
                  .filter(Boolean)
                  .join(" ") || undefined
              }
              onChange={(event) => {
                setUsername(event.target.value)
                setErrors((current) => ({ ...current, username: undefined }))
              }}
            />
            <FieldError
              id="username-error"
              errors={toFieldErrors(errors.username ? [errors.username] : [])}
            />
          </Field>
          <Field data-invalid={errors.password ? true : undefined}>
            <div className="flex min-h-6 items-center gap-2">
              <FieldLabel htmlFor="password">Password</FieldLabel>
            </div>
            <AccountPasswordInput
              fieldSize="lg"
              id="password"
              name="password"
              visible={showPassword}
              onVisibilityChange={setShowPassword}
              autoComplete="current-password"
              value={password}
              aria-invalid={Boolean(errors.password)}
              aria-describedby={errors.password ? "password-error" : undefined}
              onChange={(event) => {
                setPassword(event.target.value)
                setErrors((current) => ({ ...current, password: undefined }))
              }}
            />
            <FieldError
              id="password-error"
              errors={toFieldErrors(errors.password ? [errors.password] : [])}
            />
          </Field>
          <Button type="submit" size="account-submit" disabled={pending}>
            {pending ? "Signing in…" : "Sign in"}
          </Button>
          {status.data?.google_sign_in ? (
            <>
              <SignInDivider />
              <GoogleButton
                disabled={googlePending}
                onClick={() => void signInWithGoogle()}
              >
                {googlePending ? "Opening Google…" : "Continue with Google"}
              </GoogleButton>
            </>
          ) : null}
        </FieldGroup>
      )}
      <Button
        role="link"
        nativeButton={false}
        variant="link"
        render={<Link to="/forgot-password" />}
      >
        Forgot password?
      </Button>
    </form>
  )
}

import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"

import { AccountHelp, AccountPasswordInput } from "@/components/account-fields"
import { GoogleButton, SignInDivider } from "@/components/google-sign-in"
import { toFieldErrors, requiredTrimmed } from "@/components/form-utils"
import { AccountAlert, AccountStep } from "@/components/account-page"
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
import { keys } from "@/lib/query-keys"
import {
  continueWithGoogle,
  googleResultMessage,
  googleStartError,
  type GoogleResultCode,
} from "@/lib/google-sign-in"
import { ApiRequestError } from "@/lib/http"
import type { LoginNotice } from "./login-notice"

type LoginErrors = {
  username?: string
  password?: string
  code?: string
}

type ServerError = {
  title: string
  message: string
  retryable: boolean
  /** A notice rather than a failure. */
  variant?: "default"
}

/** Why the person was sent here, from `/login?notice=…`. */
const LOGIN_NOTICES: Record<LoginNotice, ServerError> = {
  password_changed: {
    title: "Password changed",
    message: "Sign in again with your new password.",
    retryable: false,
    variant: "default",
  },
}

/**
 * Email or username and password, then the authenticator code when two-factor
 * is on. A managed account opens `/choose-shop` (which opens the only shop
 * straight away) and a username opens its shop. The Console has its own
 * accounts and sign-in (`features/console/console-sign-in.tsx`).
 *
 * A sign-in or sign-out starts a new session workspace, which remounts this
 * form, so what has to outlast one travels in the URL: the Google result
 * and the notice (a changed password signs every session out).
 */
export function LoginForm({
  googleResult,
  notice,
}: {
  googleResult?: GoogleResultCode
  notice?: LoginNotice
} = {}) {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [showPassword, setShowPassword] = useState(false)
  const [googlePending, setGooglePending] = useState(false)
  const [serverError, setServerError] = useState<ServerError | null>(() =>
    googleResult
      ? { ...googleResultMessage(googleResult), retryable: false }
      : notice
        ? LOGIN_NOTICES[notice]
        : null
  )
  const status = useQuery({
    queryKey: keys.publicLifecycleStatus,
    queryFn: ({ signal }) => fetchLifecycleStatus(signal),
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
      username: requiredTrimmed(username, "Email or username"),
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
      if (error instanceof ApiRequestError && error.code === "shop_suspended") {
        if (codeStep) leaveCodeStep()
        setServerError({
          title: "Shop paused",
          message: error.message,
          retryable: false,
        })
        return
      }
      if (error instanceof ApiRequestError && error.status === 429) {
        // The sign-in limit (30 failed tries in 15 minutes per address); an
        // immediate retry would be refused again.
        setServerError({
          title: "Sign-in paused",
          message: "Too many tries. Wait a few minutes and try again.",
          retryable: false,
        })
        return
      }
      if (error instanceof ApiRequestError && error.code === "pool_saturated") {
        // Every sign-in slot is in use; nothing is wrong with the details.
        setServerError({
          title: "Sign-in busy",
          message: "Sign-in is busy. Try again in a moment.",
          retryable: true,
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

  const action = (
    <Button type="submit" disabled={pending}>
      {codeStep
        ? pending
          ? "Checking…"
          : "Verify and sign in"
        : pending
          ? "Signing in…"
          : "Sign in"}
    </Button>
  )
  const alert = serverError ? (
    <AccountAlert
      title={serverError.title}
      variant={serverError.variant}
      action={
        serverError.retryable ? (
          <Button type="button" variant="outline" onClick={() => void submit()}>
            Try again
          </Button>
        ) : undefined
      }
    >
      {serverError.message}
    </AccountAlert>
  ) : null

  // A key per step mounts the code field anew, so its autoFocus takes focus.
  if (codeStep)
    return (
      <AccountStep
        key="code"
        title="Enter your code"
        description="Use the 6-digit code from your authenticator app, or a recovery code."
        onBack={leaveCodeStep}
        onSubmit={(event) => {
          event.preventDefault()
          event.stopPropagation()
          void submit()
        }}
        action={action}
      >
        <FieldGroup density="form-compact">
          {alert}
          <Field data-invalid={errors.code ? true : undefined}>
            <FieldLabel htmlFor="sign-in-code">Authenticator code</FieldLabel>
            <Input
              id="sign-in-code"
              name="code"
              dir="ltr"
              autoComplete="one-time-code"
              autoFocus
              maxLength={32}
              value={code}
              aria-invalid={Boolean(errors.code)}
              aria-describedby={errors.code ? "sign-in-code-error" : undefined}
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
        </FieldGroup>
      </AccountStep>
    )

  return (
    <AccountStep
      key="credentials"
      title="Sign in"
      description="Welcome back. Use your email or username."
      onSubmit={(event) => {
        event.preventDefault()
        event.stopPropagation()
        void submit()
      }}
      action={action}
      secondary={
        <Button
          role="link"
          nativeButton={false}
          variant="link"
          size="text-link"
          render={<Link to="/forgot-password" />}
        >
          Forgot password?
        </Button>
      }
    >
      <FieldGroup density="form-compact">
        {alert}
        <Field data-invalid={errors.username ? true : undefined}>
          <div className="flex min-h-6 items-center gap-2">
            <FieldLabel htmlFor="username">Email or username</FieldLabel>
            <AccountHelp label="About email or username">
              Use your verified account email or the username supplied by your
              shop owner. For access or a password reset, contact your owner.
            </AccountHelp>
            <span id="username-hint" className="sr-only">
              Use your verified account email or the username supplied by your
              shop owner. For access or a password reset, contact your owner.
            </span>
          </div>
          <Input
            id="username"
            name="username"
            autoComplete="username"
            value={username}
            aria-invalid={Boolean(errors.username)}
            aria-describedby={
              errors.username ? "username-hint username-error" : "username-hint"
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
    </AccountStep>
  )
}

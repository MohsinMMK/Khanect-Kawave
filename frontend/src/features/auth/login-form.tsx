import { useState } from "react"
import { useForm } from "@tanstack/react-form"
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
import { fetchLifecycleStatus } from "@/lib/account-lifecycle"
import { useAuth } from "@/lib/auth"
import {
  continueWithGoogle,
  googleResultMessage,
  googleStartError,
  type GoogleResultCode,
} from "@/lib/google-sign-in"
import { ApiRequestError } from "@/lib/http"

type ServerError = {
  title: string
  message: string
  retryable: boolean
}

export function LoginForm({
  googleResult,
}: { googleResult?: GoogleResultCode } = {}) {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [showPassword, setShowPassword] = useState(false)
  const [googlePending, setGooglePending] = useState(false)
  const [serverError, setServerError] = useState<ServerError | null>(() =>
    googleResult
      ? { ...googleResultMessage(googleResult), retryable: false }
      : null
  )
  const status = useQuery({
    queryKey: ["public", "lifecycle-status"],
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

  const form = useForm({
    defaultValues: {
      username: "",
      password: "",
    },
    onSubmit: async ({ value }) => {
      setServerError(null)
      try {
        const user = await login(value.username.trim(), value.password)
        const setup =
          user.role === "owner" &&
          user.onboarding?.managed &&
          !user.onboarding.complete
        // Replace so browser Back from setup step 1 does not return to
        // /login, which would send a signed-in owner through Home and back
        // into setup.
        await navigate({
          to: setup ? "/onboarding" : "/",
          replace: setup,
        })
      } catch (error) {
        if (error instanceof ApiRequestError && error.status === 401) {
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
    },
  })

  return (
    <form
      className="mx-auto flex w-full max-w-md flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        event.stopPropagation()
        void form.handleSubmit()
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
                onClick={() => void form.handleSubmit()}
              >
                Try again
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      <FieldGroup density="form-compact">
        <form.Field
          name="username"
          validators={{
            onSubmit: ({ value }) =>
              requiredTrimmed(value, "Email or username"),
          }}
        >
          {(field) => {
            const invalid = field.state.meta.errors.length > 0
            return (
              <Field data-invalid={invalid || undefined}>
                <div className="flex min-h-6 items-center gap-2">
                  <FieldLabel htmlFor={field.name}>
                    Email or username
                  </FieldLabel>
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
                </div>
                <Input
                  fieldSize="lg"
                  id={field.name}
                  name={field.name}
                  autoComplete="username"
                  value={field.state.value}
                  aria-invalid={invalid}
                  aria-describedby={
                    invalid ? "username-hint username-error" : "username-hint"
                  }
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                />
                <FieldError
                  id="username-error"
                  errors={toFieldErrors(field.state.meta.errors)}
                />
              </Field>
            )
          }}
        </form.Field>
        <form.Field
          name="password"
          validators={{
            onSubmit: ({ value }) => requiredTrimmed(value, "Password"),
          }}
        >
          {(field) => {
            const invalid = field.state.meta.errors.length > 0
            return (
              <Field data-invalid={invalid || undefined}>
                <div className="flex min-h-6 items-center gap-2">
                  <FieldLabel htmlFor={field.name}>Password</FieldLabel>
                </div>
                <AccountPasswordInput
                  fieldSize="lg"
                  id={field.name}
                  name={field.name}
                  visible={showPassword}
                  onVisibilityChange={setShowPassword}
                  autoComplete="current-password"
                  value={field.state.value}
                  aria-invalid={invalid}
                  aria-describedby={invalid ? "password-error" : undefined}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.value)}
                />
                <FieldError
                  id="password-error"
                  errors={toFieldErrors(field.state.meta.errors)}
                />
              </Field>
            )
          }}
        </form.Field>
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(pending) => (
            <Button type="submit" size="account-submit" disabled={pending}>
              {pending ? "Signing in…" : "Sign in"}
            </Button>
          )}
        </form.Subscribe>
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

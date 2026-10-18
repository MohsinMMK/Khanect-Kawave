import { useEffect, useRef, useState, type FormEvent } from "react"
import { Link } from "@tanstack/react-router"
import { useQuery } from "@tanstack/react-query"
import { AccountPasswordInput } from "@/components/account-fields"
import { GoogleButton, SignInDivider } from "@/components/google-sign-in"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { SectionTitle } from "@/components/workspace-heading"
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
  captureFragmentToken,
  clearFragmentToken,
  fetchLifecycleStatus,
  inspectCredential,
  newPasswordError,
  redeemCredential,
  type CapabilityInspection,
  type CredentialPurpose,
} from "@/lib/account-lifecycle"
import {
  continueWithGoogle,
  googleResultMessage,
  type GoogleResultCode,
  googleStartError,
} from "@/lib/google-sign-in"
import { ApiRequestError, isDefiniteRejection } from "@/lib/http"
import { notifySessionChanged } from "@/lib/session-notice"

/** Invalid, expired and already-used links share one definite rejection. */
function isUnavailableLink(failure: unknown) {
  return (
    failure instanceof ApiRequestError &&
    isDefiniteRejection(failure) &&
    (failure.code === "unauthenticated" ||
      failure.code === "not_found" ||
      failure.code === "forbidden")
  )
}

/** The invited email already has an account: a password, Google or both. */
function hasExistingAccount(inspection: CapabilityInspection) {
  return (
    inspection.password_ready === true ||
    inspection.sign_in_methods?.password === true ||
    inspection.sign_in_methods?.google === true
  )
}

/** An existing account that can only sign in with Google. */
function isGoogleOnly(inspection: CapabilityInspection) {
  return (
    inspection.sign_in_methods?.google === true &&
    inspection.sign_in_methods.password !== true &&
    inspection.password_ready !== true
  )
}

async function linkStillValid(purpose: CredentialPurpose, token: string) {
  const result = await inspectCredential(purpose, token)
  return result.purpose === purpose && result.status === "valid"
}

/** A setup link whose signup chose the password: the person re-enters it. */
function confirmsChosenPassword(
  purpose: CredentialPurpose,
  inspection: CapabilityInspection
) {
  return purpose === "setup" && inspection.password_chosen === true
}

export function CredentialForm({
  purpose,
  googleResult,
  onSignedIn,
}: {
  purpose: CredentialPurpose
  /** `?google=` from a failed Google invite acceptance. */
  googleResult?: GoogleResultCode
  /** Setup confirmation that also signed this browser in. */
  onSignedIn?: () => Promise<void>
}) {
  const [token, setToken] = useState(() => captureFragmentToken(purpose))
  const [inspection, setInspection] = useState<CapabilityInspection | null>(
    null
  )
  const [checking, setChecking] = useState(Boolean(token))
  const [error, setError] = useState<unknown>(null)
  const [unavailable, setUnavailable] = useState(!token)
  const [completed, setCompleted] = useState(false)
  const [pending, setPending] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [password, setPassword] = useState("")
  const [name, setName] = useState("")
  const [visible, setVisible] = useState(false)
  const [nameValidation, setNameValidation] = useState<string | null>(null)
  const [passwordValidation, setPasswordValidation] = useState<string | null>(
    null
  )
  const [googleError, setGoogleError] = useState<{
    title: string
    message: string
  } | null>(null)
  const lifecycle = useQuery({
    queryKey: ["public", "lifecycle-status"],
    queryFn: ({ signal }) => fetchLifecycleStatus(signal),
    enabled: purpose === "invite",
    retry: false,
  })
  const googleOffered =
    purpose === "invite" && lifecycle.data?.google_sign_in === true
  const lock = useRef(false)
  const nameInput = useRef<HTMLInputElement>(null)
  const passwordInput = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (!token) return
    let current = true
    void inspectCredential(purpose, token)
      .then((result) => {
        if (!current) return
        if (result.purpose !== purpose || result.status !== "valid") {
          clearFragmentToken(purpose)
          setToken(null)
          setUnavailable(true)
        } else setInspection(result)
        setChecking(false)
      })
      .catch((failure) => {
        if (!current) return
        setChecking(false)
        if (
          failure instanceof ApiRequestError &&
          [400, 401, 403, 404, 410].includes(failure.status)
        ) {
          clearFragmentToken(purpose)
          setToken(null)
          setUnavailable(true)
        } else setError(failure)
      })
    return () => {
      current = false
    }
  }, [token, purpose, attempt])
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (lock.current || !token || !inspection) return
    const existing = purpose === "invite" && hasExistingAccount(inspection)
    const chosen = confirmsChosenPassword(purpose, inspection)
    const invalidName =
      purpose === "invite" && !existing && !name.trim()
        ? "Enter your full name."
        : null
    const invalidPassword = existing
      ? !password
        ? "Enter your current password."
        : null
      : chosen
        ? !password
          ? "Enter the password you chose."
          : null
        : newPasswordError(password)
    setNameValidation(invalidName)
    setPasswordValidation(invalidPassword)
    if (invalidName || invalidPassword) {
      if (invalidName) nameInput.current?.focus()
      else passwordInput.current?.focus()
      return
    }
    lock.current = true
    setPending(true)
    setError(null)
    try {
      const result = await redeemCredential(purpose, {
        token,
        password,
        name,
        existing,
      })
      const confirmed =
        purpose === "setup"
          ? "approved" in result &&
            result.approved &&
            "ready" in result &&
            result.ready
          : purpose === "reset"
            ? "reset" in result && result.reset
            : "accepted" in result &&
              result.accepted &&
              "signed_out" in result &&
              result.signed_out
      if (!confirmed)
        throw new Error(
          "We couldn’t confirm this. Open the email link again to check."
        )
      clearFragmentToken(purpose)
      setToken(null)
      notifySessionChanged()
      if (onSignedIn && "signed_in" in result && result.signed_in === true) {
        await onSignedIn()
        return
      }
      setCompleted(true)
      requestAnimationFrame(() => heading.current?.focus())
    } catch (failure) {
      // A wrong chosen password keeps the setup link; say so at the field.
      if (
        failure instanceof ApiRequestError &&
        failure.code === "password_mismatch"
      ) {
        setPasswordValidation(failure.message)
        requestAnimationFrame(() => passwordInput.current?.focus())
        return
      }
      // The server answers a wrong current password (existing-member
      // invitation) and a dead link with the same 401, so re-inspect the
      // link before discarding it: a still-valid link means a password error.
      const linkGone =
        isUnavailableLink(failure) &&
        !(await linkStillValid(purpose, token).catch(() => false))
      if (linkGone) {
        clearFragmentToken(purpose)
        setToken(null)
        setInspection(null)
        setError(null)
        setUnavailable(true)
      } else setError(failure)
    } finally {
      setPassword("")
      setVisible(false)
      lock.current = false
      setPending(false)
    }
  }
  /** The token travels in the request body only, never in the Google URL. */
  async function acceptWithGoogle() {
    if (lock.current || !token) return
    lock.current = true
    setPending(true)
    setError(null)
    setGoogleError(null)
    try {
      await continueWithGoogle("invite", { invite_token: token })
    } catch (failure) {
      lock.current = false
      setPending(false)
      setGoogleError(googleStartError(failure))
    }
  }
  if (completed)
    return (
      <div className="flex flex-col gap-4">
        <SectionTitle ref={heading} tabIndex={-1} className="outline-none">
          {purpose === "invite"
            ? "Invitation accepted"
            : purpose === "reset"
              ? "Password updated"
              : "Email confirmed"}
        </SectionTitle>
        <p className="text-sm text-muted-foreground">
          Sign in with your email and password to continue.
        </p>
        <Button render={<Link to="/login" />}>Sign in</Button>
      </div>
    )
  if (unavailable && googleResult)
    return (
      <Alert>
        <AlertTitle>{googleResultMessage(googleResult).title}</AlertTitle>
        <AlertDescription>
          {googleResultMessage(googleResult).message} To try again, open the
          invitation link from your email.
        </AlertDescription>
      </Alert>
    )
  if (unavailable)
    return (
      <Alert>
        <AlertTitle>Link unavailable</AlertTitle>
        <AlertDescription layout="inline-action">
          <span>This link is invalid, expired or already used.</span>
          {purpose === "reset" ? (
            <Button variant="outline" render={<Link to="/forgot-password" />}>
              Request a new reset link
            </Button>
          ) : purpose === "setup" ? (
            <Button variant="outline" render={<Link to="/signup" />}>
              Request a new setup email
            </Button>
          ) : (
            <span>Ask your shop owner for a new invitation</span>
          )}
        </AlertDescription>
      </Alert>
    )
  if (checking) return <LoadingBlock label="Checking email link" />
  if (!inspection)
    return (
      <ErrorAlert
        error={error ?? new Error("Could not check this link.")}
        onRetry={() => {
          setError(null)
          setChecking(true)
          setAttempt((value) => value + 1)
        }}
      />
    )
  const existing = purpose === "invite" && hasExistingAccount(inspection)
  const chosen = confirmsChosenPassword(purpose, inspection)
  const googleOnly = purpose === "invite" && isGoogleOnly(inspection)
  const googleAccept = googleOffered ? (
    <GoogleButton
      size="lg"
      disabled={pending}
      onClick={() => void acceptWithGoogle()}
    >
      Accept with Google
    </GoogleButton>
  ) : null
  if (googleOnly)
    return (
      <FieldGroup density="form-compact">
        <Alert>
          <AlertTitle>
            {inspection.business_name ?? "Confirm account access"}
          </AlertTitle>
          <AlertDescription>
            {inspection.email_masked} · {inspection.role ?? "Assigned access"}.
            This account signs in with Google. Use the same Google account to
            join this shop.
          </AlertDescription>
        </Alert>
        {googleError ? (
          <Alert variant="destructive">
            <AlertTitle>{googleError.title}</AlertTitle>
            <AlertDescription>{googleError.message}</AlertDescription>
          </Alert>
        ) : null}
        {googleAccept ?? (
          <Alert>
            <AlertTitle>Google sign-in unavailable</AlertTitle>
            <AlertDescription>
              Try again later, or ask your shop owner for help.
            </AlertDescription>
          </Alert>
        )}
      </FieldGroup>
    )
  return (
    <form noValidate onSubmit={(event) => void submit(event)}>
      <FieldGroup density="form-compact">
        <Alert>
          <AlertTitle>
            {chosen
              ? "Confirm your email"
              : (inspection.business_name ?? "Confirm account access")}
          </AlertTitle>
          <AlertDescription>
            {inspection.email_masked}
            {purpose === "invite"
              ? ` · ${inspection.role ?? "Assigned access"}`
              : ""}
            .{" "}
            {existing
              ? "Confirm the existing account password to join this shop."
              : chosen
                ? "Enter the password you chose when you signed up."
                : "Choose your password to continue."}
          </AlertDescription>
        </Alert>
        {error ? (
          <ErrorAlert
            error={error}
            recovery="The link may already be used. Open it again to check before asking for a new one."
          />
        ) : null}
        {googleError ? (
          <Alert variant="destructive">
            <AlertTitle>{googleError.title}</AlertTitle>
            <AlertDescription>{googleError.message}</AlertDescription>
          </Alert>
        ) : null}
        {purpose === "invite" && !existing ? (
          <Field data-invalid={Boolean(nameValidation) || undefined}>
            <FieldLabel htmlFor="credential-name">Full name</FieldLabel>
            <Input
              ref={nameInput}
              id="credential-name"
              autoComplete="name"
              maxLength={120}
              value={name}
              disabled={pending}
              aria-invalid={Boolean(nameValidation)}
              aria-describedby={
                nameValidation ? "credential-name-error" : undefined
              }
              onChange={(event) => {
                setName(event.target.value)
                setNameValidation(null)
              }}
            />
            {nameValidation ? (
              <FieldError id="credential-name-error">
                {nameValidation}
              </FieldError>
            ) : null}
          </Field>
        ) : null}
        <Field data-invalid={Boolean(passwordValidation) || undefined}>
          <FieldLabel htmlFor="credential-password">
            {existing
              ? "Current password"
              : chosen
                ? "Password"
                : "New password"}
          </FieldLabel>
          <AccountPasswordInput
            ref={passwordInput}
            id="credential-password"
            autoComplete={
              existing || chosen ? "current-password" : "new-password"
            }
            value={password}
            // New and chosen passwords are at most 256 characters (Unicode
            // scalars). maxLength counts UTF-16 units, so 512 still fits 256
            // emoji. Only a current password keeps the older 2048 ceiling.
            maxLength={existing ? 2048 : 512}
            disabled={pending}
            visible={visible}
            onVisibilityChange={setVisible}
            aria-invalid={Boolean(passwordValidation)}
            aria-describedby={
              passwordValidation
                ? "credential-password-error"
                : "credential-password-hint"
            }
            onChange={(event) => {
              setPassword(event.target.value)
              setPasswordValidation(null)
            }}
          />
          {passwordValidation ? (
            <FieldError id="credential-password-error">
              {passwordValidation}
            </FieldError>
          ) : null}
          <FieldDescription id="credential-password-hint">
            {existing
              ? "Your invitation sets the shop and role."
              : chosen
                ? "Forgot it? Sign up again with the same email for a new link."
                : "Use 15–256 characters without control characters."}
          </FieldDescription>
        </Field>
        <Button type="submit" size="lg" disabled={pending}>
          {pending
            ? "Confirming…"
            : purpose === "invite"
              ? "Accept invitation"
              : purpose === "reset"
                ? "Update password"
                : chosen
                  ? "Confirm email"
                  : "Confirm shop setup"}
        </Button>
        {googleAccept ? (
          <>
            <SignInDivider />
            {googleAccept}
          </>
        ) : null}
      </FieldGroup>
    </form>
  )
}

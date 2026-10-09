import { useEffect, useRef, useState, type FormEvent } from "react"
import { Link } from "@tanstack/react-router"
import { AccountPasswordInput } from "@/components/account-fields"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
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
  inspectCredential,
  newPasswordError,
  redeemCredential,
  type CapabilityInspection,
  type CredentialPurpose,
} from "@/lib/account-lifecycle"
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

async function linkStillValid(purpose: CredentialPurpose, token: string) {
  const result = await inspectCredential(purpose, token)
  return result.purpose === purpose && result.status === "valid"
}

export function CredentialForm({ purpose }: { purpose: CredentialPurpose }) {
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
    const existing = purpose === "invite" && inspection.password_ready === true
    const invalidName =
      purpose === "invite" && !existing && !name.trim()
        ? "Enter your full name."
        : null
    const invalidPassword = existing
      ? !password
        ? "Enter your current password."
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
          "This operation could not be confirmed. Reopen the email link to check its state."
        )
      clearFragmentToken(purpose)
      setToken(null)
      setCompleted(true)
      notifySessionChanged()
      requestAnimationFrame(() => heading.current?.focus())
    } catch (failure) {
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
  if (completed)
    return (
      <div className="flex flex-col gap-4">
        <h2
          ref={heading}
          tabIndex={-1}
          className="font-heading text-lg font-semibold outline-none"
        >
          {purpose === "invite"
            ? "Invitation accepted"
            : purpose === "reset"
              ? "Password updated"
              : "Business account ready"}
        </h2>
        <p className="text-sm text-muted-foreground">
          Sign in with your email and password to continue.
        </p>
        <Button render={<Link to="/login" />}>Sign in</Button>
      </div>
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
  const existing = purpose === "invite" && inspection.password_ready === true
  return (
    <form noValidate onSubmit={(event) => void submit(event)}>
      <FieldGroup density="form-compact">
        <Alert>
          <AlertTitle>
            {inspection.business_name ?? "Confirm account access"}
          </AlertTitle>
          <AlertDescription>
            {inspection.email_masked}
            {purpose === "invite"
              ? ` · ${inspection.role ?? "Assigned access"}`
              : ""}
            .{" "}
            {existing
              ? "Confirm the existing account password to join this business."
              : "Choose your password to continue."}
          </AlertDescription>
        </Alert>
        {error ? (
          <ErrorAlert
            error={error}
            recovery="A lost response may mean the link was used. Reopen it to check before requesting another link."
          />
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
            {existing ? "Current password" : "New password"}
          </FieldLabel>
          <AccountPasswordInput
            ref={passwordInput}
            id="credential-password"
            autoComplete={existing ? "current-password" : "new-password"}
            value={password}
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
              ? "Your invitation controls the business and role."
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
                : "Confirm business setup"}
        </Button>
      </FieldGroup>
    </form>
  )
}

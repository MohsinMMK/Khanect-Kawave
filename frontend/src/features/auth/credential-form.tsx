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
import { ApiRequestError } from "@/lib/http"
import { notifySessionChanged } from "@/lib/session-notice"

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
  const [validation, setValidation] = useState<string | null>(null)
  const lock = useRef(false)
  const input = useRef<HTMLInputElement>(null)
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
    const invalid = existing
      ? !password
        ? "Enter your current password."
        : null
      : newPasswordError(password)
    if (invalid || (purpose === "invite" && !existing && !name.trim())) {
      setValidation(invalid ?? "Enter your full name.")
      input.current?.focus()
      return
    }
    lock.current = true
    setPending(true)
    setError(null)
    setValidation(null)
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
      setError(failure)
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
        <AlertDescription>
          This link is invalid, expired or already used. Ask for a new email
          link.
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
          <Field>
            <FieldLabel htmlFor="credential-name">Full name</FieldLabel>
            <Input
              id="credential-name"
              autoComplete="name"
              maxLength={120}
              value={name}
              disabled={pending}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
        ) : null}
        <Field data-invalid={Boolean(validation) || undefined}>
          <FieldLabel htmlFor="credential-password">
            {existing ? "Current password" : "New password"}
          </FieldLabel>
          <AccountPasswordInput
            ref={input}
            id="credential-password"
            autoComplete={existing ? "current-password" : "new-password"}
            value={password}
            maxLength={existing ? 2048 : 512}
            disabled={pending}
            visible={visible}
            onVisibilityChange={setVisible}
            aria-invalid={Boolean(validation)}
            aria-describedby={
              validation
                ? "credential-password-error"
                : "credential-password-hint"
            }
            onChange={(event) => {
              setPassword(event.target.value)
              setValidation(null)
            }}
          />
          {validation ? (
            <FieldError id="credential-password-error">{validation}</FieldError>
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

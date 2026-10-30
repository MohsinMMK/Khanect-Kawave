import { useRef, useState, type FormEvent } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { AccountAlert, AccountStep } from "@/components/account-page"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { fetchLifecycleStatus, forgotPassword } from "@/lib/account-lifecycle"
import { keys } from "@/lib/query-keys"
export function ForgotPasswordForm() {
  const status = useQuery({
    queryKey: keys.publicLifecycleStatus,
    queryFn: ({ signal }) => fetchLifecycleStatus(signal),
    retry: false,
  })
  const [email, setEmail] = useState("")
  const [error, setError] = useState<unknown>(null)
  const [invalid, setInvalid] = useState(false)
  const [pending, setPending] = useState(false)
  const [accepted, setAccepted] = useState(false)
  const [resent, setResent] = useState(false)
  const lock = useRef(false)
  const acceptedRef = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  async function requestReset() {
    if (lock.current) return
    lock.current = true
    setPending(true)
    setError(null)
    try {
      const result = await forgotPassword(email.trim())
      if (!result.accepted)
        throw new Error("Recovery request could not be confirmed.")
      if (acceptedRef.current) setResent(true)
      acceptedRef.current = true
      setAccepted(true)
    } catch (failure) {
      setError(failure)
    } finally {
      lock.current = false
      setPending(false)
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (lock.current) return
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setInvalid(true)
      input.current?.focus()
      return
    }
    await requestReset()
  }
  const title = "Forgot your password?"
  const description = "Request a reset link for your verified account email."
  if (status.isPending)
    return (
      <AccountStep title={title} description={description}>
        <LoadingBlock label="Checking email recovery" />
      </AccountStep>
    )
  if (status.isError)
    return (
      <AccountStep title={title} description={description}>
        <ErrorAlert
          error={status.error}
          onRetry={() => void status.refetch()}
        />
      </AccountStep>
    )
  if (!status.data.email_configured)
    return (
      <AccountStep title={title} description={description}>
        <AccountAlert title="Email recovery unavailable" variant="default">
          Contact the shop owner for account access.
        </AccountAlert>
      </AccountStep>
    )
  if (accepted)
    return (
      <AccountStep
        title="Check your email"
        description="If this address belongs to an eligible verified account, password-reset instructions will arrive. This request does not sign you in."
        action={
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => void requestReset()}
          >
            {pending ? "Requesting…" : "Send the reset email again"}
          </Button>
        }
      >
        {error ? <ErrorAlert error={error} /> : null}
        {resent ? (
          <p role="status" className="text-sm">
            If this address is eligible, password-reset instructions will
            arrive. This request does not sign you in.
          </p>
        ) : null}
      </AccountStep>
    )
  return (
    <AccountStep
      title={title}
      description={description}
      onSubmit={(event) => void submit(event)}
      action={
        <Button type="submit" disabled={pending}>
          {pending ? "Requesting…" : "Request reset email"}
        </Button>
      }
    >
      <FieldGroup density="form-compact">
        {error ? <ErrorAlert error={error} /> : null}
        <Field data-invalid={invalid || undefined}>
          <FieldLabel htmlFor="recovery-email">
            Verified account email
          </FieldLabel>
          <Input
            ref={input}
            id="recovery-email"
            type="email"
            autoComplete="email"
            maxLength={254}
            required
            disabled={pending}
            value={email}
            aria-invalid={invalid}
            onChange={(event) => {
              setEmail(event.target.value)
              setInvalid(false)
            }}
          />
          {invalid ? (
            <FieldError>Enter a valid email address.</FieldError>
          ) : null}
        </Field>
      </FieldGroup>
    </AccountStep>
  )
}

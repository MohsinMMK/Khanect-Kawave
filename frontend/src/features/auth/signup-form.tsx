import { useRef, useState, type FormEvent } from "react"
import { useQuery } from "@tanstack/react-query"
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  fetchLifecycleStatus,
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
import {
  SHOP_NAME_LIMIT_MESSAGE,
  shopNameByteLength,
} from "@/features/settings/settings-model"

export function SignupForm({
  googleResult,
}: { googleResult?: GoogleResultCode } = {}) {
  const status = useQuery({
    queryKey: ["public", "lifecycle-status"],
    queryFn: ({ signal }) => fetchLifecycleStatus(signal),
    retry: false,
  })
  return (
    <Tabs defaultValue="owner">
      {googleResult ? (
        <Alert variant="destructive">
          <AlertTitle>{googleResultMessage(googleResult).title}</AlertTitle>
          <AlertDescription>
            {googleResultMessage(googleResult).message}
          </AlertDescription>
        </Alert>
      ) : null}
      <TabsList className="w-full" aria-label="Account path">
        <TabsTrigger value="owner">Start a shop</TabsTrigger>
        <TabsTrigger value="staff">Join a team</TabsTrigger>
      </TabsList>
      <TabsContent value="owner" variant="form">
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
      </TabsContent>
      <TabsContent value="staff" variant="form">
        <Alert>
          <AlertTitle>Open your invitation email</AlertTitle>
          <AlertDescription>
            Use the link from the shop owner. Your invitation sets the shop and
            access; existing accounts confirm their password.
          </AlertDescription>
        </Alert>
      </TabsContent>
    </Tabs>
  )
}
/**
 * Email signup (name, email, shop name) and, when the server offers it,
 * Google signup, which needs only the shop name: Google proves the email.
 */
function RegistrationForm({
  email,
  google,
}: {
  email: boolean
  google: boolean
}) {
  const [draft, setDraft] = useState({ name: "", email: "", business_name: "" })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<unknown>(null)
  const [accepted, setAccepted] = useState(false)
  const [resent, setResent] = useState(false)
  const [pending, setPending] = useState(false)
  const [googleError, setGoogleError] = useState<{
    title: string
    message: string
  } | null>(null)
  const lock = useRef(false)
  const form = useRef<HTMLFormElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  function validShopName() {
    const businessName = draft.business_name.trim()
    if (!businessName) return "Enter your shop name."
    if (shopNameByteLength(businessName) > 120) return SHOP_NAME_LIMIT_MESSAGE
    return null
  }
  async function signUpWithGoogle() {
    if (lock.current) return
    const invalid = validShopName()
    setErrors(invalid ? { business_name: invalid } : {})
    setGoogleError(null)
    if (invalid) {
      form.current
        ?.querySelector<HTMLInputElement>('[name="business_name"]')
        ?.focus()
      return
    }
    lock.current = true
    setPending(true)
    try {
      await continueWithGoogle("sign_up", {
        business_name: draft.business_name.trim(),
      })
    } catch (failure) {
      lock.current = false
      setPending(false)
      setGoogleError(googleStartError(failure))
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (lock.current) return
    const next: Record<string, string> = {}
    if (!draft.name.trim()) next.name = "Enter your full name."
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim()))
      next.email = "Enter a valid email address."
    const shopNameError = validShopName()
    if (shopNameError) next.business_name = shopNameError
    setErrors(next)
    const invalid = Object.keys(next)[0]
    if (invalid) {
      form.current
        ?.querySelector<HTMLInputElement>(`[name="${invalid}"]`)
        ?.focus()
      return
    }
    lock.current = true
    setPending(true)
    setError(null)
    try {
      const response = await signupAccount({
        name: draft.name.trim(),
        email: draft.email.trim(),
        business_name: draft.business_name.trim(),
      })
      if (!response.accepted)
        throw new Error("Registration could not be confirmed.")
      setAccepted(true)
      requestAnimationFrame(() => heading.current?.focus())
    } catch (failure) {
      setError(failure)
      if (failure instanceof ApiRequestError)
        setErrors({ ...failure.fieldErrors })
    } finally {
      lock.current = false
      setPending(false)
    }
  }
  if (accepted)
    return (
      <div className="flex flex-col gap-4">
        <SectionTitle ref={heading} tabIndex={-1} className="outline-none">
          Check your email
        </SectionTitle>
        <p className="text-sm text-muted-foreground">
          If this address is eligible, setup instructions will arrive. Open the
          link to verify your address and choose a password. You will sign in
          after setup.
        </p>
        {error ? <ErrorAlert error={error} /> : null}
        {resent ? (
          <p role="status">
            If this address is eligible, setup instructions will arrive. This
            request does not sign you in.
          </p>
        ) : null}
        <Button
          variant="outline"
          disabled={pending}
          onClick={async () => {
            if (lock.current) return
            lock.current = true
            setPending(true)
            setError(null)
            try {
              const response = await resendSetup(draft.email.trim())
              if (!response.accepted)
                throw new Error("Setup email could not be requested again.")
              setResent(true)
            } catch (failure) {
              setError(failure)
            } finally {
              lock.current = false
              setPending(false)
            }
          }}
        >
          {pending ? "Requesting…" : "Request another setup email"}
        </Button>
      </div>
    )
  return (
    <form
      ref={form}
      noValidate
      onSubmit={(event) => {
        if (email) void submit(event)
        else {
          event.preventDefault()
          void signUpWithGoogle()
        }
      }}
    >
      {error ? <ErrorAlert error={error} /> : null}
      <FieldGroup density="form-compact">
        {googleError ? (
          <Alert variant="destructive">
            <AlertTitle>{googleError.title}</AlertTitle>
            <AlertDescription>{googleError.message}</AlertDescription>
          </Alert>
        ) : null}
        {(
          [
            {
              key: "name",
              label: "Full name",
              type: "text",
              autoComplete: "name",
              max: 120,
            },
            {
              key: "email",
              label: "Email address",
              type: "email",
              autoComplete: "email",
              max: 254,
            },
            {
              key: "business_name",
              label: "Shop name",
              type: "text",
              autoComplete: "organization",
            },
          ] as const
        )
          .filter((field) => email || field.key === "business_name")
          .map((field) => (
            <Field
              key={field.key}
              data-invalid={Boolean(errors[field.key]) || undefined}
            >
              <FieldLabel htmlFor={`signup-${field.key}`}>
                {field.label}
              </FieldLabel>
              <Input
                id={`signup-${field.key}`}
                name={field.key}
                type={field.type}
                autoComplete={field.autoComplete}
                maxLength={"max" in field ? field.max : undefined}
                required
                disabled={pending}
                value={draft[field.key]}
                aria-invalid={Boolean(errors[field.key])}
                aria-describedby={
                  errors[field.key] ? `signup-${field.key}-error` : undefined
                }
                onChange={(event) => {
                  setDraft({ ...draft, [field.key]: event.target.value })
                  setErrors({ ...errors, [field.key]: "" })
                }}
              />
              {errors[field.key] ? (
                <FieldError id={`signup-${field.key}-error`}>
                  {errors[field.key]}
                </FieldError>
              ) : null}
            </Field>
          ))}
        {email ? (
          <>
            <Button type="submit" size="lg" disabled={pending}>
              {pending ? "Requesting setup…" : "Request shop setup"}
            </Button>
            <FieldDescription>
              Your email must be verified before shop setup. No password is
              needed yet.
            </FieldDescription>
          </>
        ) : null}
        {google ? (
          <>
            {email ? <SignInDivider /> : null}
            <GoogleButton
              size="lg"
              disabled={pending}
              onClick={() => void signUpWithGoogle()}
            >
              {pending && !email ? "Opening Google…" : "Continue with Google"}
            </GoogleButton>
            <FieldDescription>
              Google confirms your email, so you can start right away.
            </FieldDescription>
          </>
        ) : null}
      </FieldGroup>
    </form>
  )
}

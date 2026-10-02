import { useRef, useState, type FormEvent } from "react"
import { Link } from "@tanstack/react-router"

import { AccountHelp, AccountPasswordInput } from "@/components/account-fields"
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

type AccountPath = "owner" | "staff"
type AccountDraft = {
  name: string
  email: string
  password: string
  invitation: string
}
type DraftErrors = Partial<Record<keyof AccountDraft, string>>

function AccountPreviewForm({ path }: { path: AccountPath }) {
  const [draft, setDraft] = useState<AccountDraft>({
    name: "",
    email: "",
    password: "",
    invitation: "",
  })
  const [errors, setErrors] = useState<DraftErrors>({})
  const [review, setReview] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  function submit(event: FormEvent) {
    event.preventDefault()
    const next: DraftErrors = {}
    if (path === "staff" && !draft.invitation.trim())
      next.invitation = "Enter the invitation code from your business owner."
    if (!draft.name.trim()) next.name = "Enter your full name."
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim()))
      next.email = "Enter a valid email address."
    if (draft.password.length < 12 || draft.password.length > 200)
      next.password = "Use 12–200 characters."
    setErrors(next)
    const firstInvalid = Object.keys(next)[0]
    if (firstInvalid) {
      formRef.current
        ?.querySelector<HTMLInputElement>(`[name="${firstInvalid}"]`)
        ?.focus()
      return
    }
    // Preview only: password is never sent, persisted, or included in review.
    setDraft((current) => ({ ...current, password: "" }))
    setShowPassword(false)
    setReview(true)
    requestAnimationFrame(() => headingRef.current?.focus())
  }

  if (review) {
    return (
      <div className="flex flex-col gap-6">
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="font-heading text-lg font-semibold outline-none"
        >
          Account preview ready
        </h2>
        <dl className="grid grid-cols-1 gap-3 text-sm">
          <div>
            <dt className="text-muted-foreground">Name</dt>
            <dd className="mt-1 break-words">{draft.name.trim()}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Email</dt>
            <dd className="mt-1 break-all">{draft.email.trim()}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Path</dt>
            <dd className="mt-1">
              {path === "owner"
                ? "Start a business"
                : "Join an existing business"}
            </dd>
          </div>
        </dl>
        <Alert variant="warning">
          <AlertTitle>No account created</AlertTitle>
          <AlertDescription>
            Registration and invitations are not connected yet. Nothing was sent
            or saved; your password has been cleared. Sign in with an existing
            account to explore the onboarding entry.
          </AlertDescription>
        </Alert>
        <Button render={<Link to="/login" />}>Go to sign in</Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setReview(false)
            requestAnimationFrame(() =>
              formRef.current?.querySelector<HTMLInputElement>("input")?.focus()
            )
          }}
        >
          Edit preview
        </Button>
      </div>
    )
  }

  const fields: {
    key: keyof AccountDraft
    label: string
    type: "text" | "email" | "password"
    autoComplete: string
    hint?: string
    maxLength: number
  }[] = [
    ...(path === "staff"
      ? [
          {
            key: "invitation" as const,
            label: "Invitation code",
            type: "text" as const,
            autoComplete: "off",
            hint: "Your owner assigns access. This preview does not validate invitations.",
            maxLength: 200,
          },
        ]
      : []),
    {
      key: "name",
      label: "Full name",
      type: "text",
      autoComplete: "name",
      maxLength: 120,
    },
    {
      key: "email",
      label: "Email address",
      type: "email",
      autoComplete: "email",
      maxLength: 254,
    },
    {
      key: "password",
      label: "Password",
      type: showPassword ? "text" : "password",
      autoComplete: "new-password",
      hint: "Use 12–200 characters. Use a sample password for this preview.",
      maxLength: 200,
    },
  ]

  return (
    <form ref={formRef} noValidate onSubmit={submit}>
      <FieldGroup density="form-compact">
        {fields.map(({ key, label, type, autoComplete, hint, maxLength }) => {
          const id = `${path}-${key}`
          const inputProps = {
            id,
            name: key,
            autoComplete,
            required: true,
            maxLength,
            value: draft[key],
            "aria-invalid": Boolean(errors[key]),
            "aria-describedby":
              [hint ? `${id}-hint` : "", errors[key] ? `${id}-error` : ""]
                .filter(Boolean)
                .join(" ") || undefined,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
              setDraft({ ...draft, [key]: event.target.value })
              setErrors({ ...errors, [key]: undefined })
            },
          }
          return (
            <Field key={key} data-invalid={Boolean(errors[key]) || undefined}>
              <div className="flex min-h-6 items-center gap-2">
                <FieldLabel htmlFor={id}>{label}</FieldLabel>
                {hint ? (
                  <AccountHelp label={`About ${label.toLowerCase()}`}>
                    {hint}
                  </AccountHelp>
                ) : null}
                {hint ? (
                  <span id={`${id}-hint`} className="sr-only">
                    {hint}
                  </span>
                ) : null}
              </div>
              {key === "password" ? (
                <AccountPasswordInput
                  {...inputProps}
                  visible={showPassword}
                  onVisibilityChange={setShowPassword}
                />
              ) : (
                <Input {...inputProps} type={type} />
              )}
              {errors[key] ? (
                <FieldError id={`${id}-error`}>{errors[key]}</FieldError>
              ) : null}
            </Field>
          )
        })}
        <Button type="submit" size="lg">
          Preview {path === "owner" ? "owner account" : "staff account"}
        </Button>
        <FieldDescription>
          Design preview only. No account will be created.
        </FieldDescription>
      </FieldGroup>
    </form>
  )
}

export function SignupForm() {
  return (
    <Tabs defaultValue="owner">
      <TabsList className="w-full" aria-label="Account path">
        <TabsTrigger value="owner">Start a business</TabsTrigger>
        <TabsTrigger value="staff">Join a team</TabsTrigger>
      </TabsList>
      <TabsContent value="owner" variant="form">
        <AccountPreviewForm path="owner" />
      </TabsContent>
      <TabsContent value="staff" variant="form">
        <AccountPreviewForm path="staff" />
      </TabsContent>
    </Tabs>
  )
}

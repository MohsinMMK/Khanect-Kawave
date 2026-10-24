import { useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useRef, useState, type FormEvent } from "react"

import { AccountPasswordInput } from "@/components/account-fields"
import { toFieldErrors } from "@/components/form-utils"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { TWO_FACTOR_CODE_MAX_CHARS } from "@/lib/account-api"
import { ApiRequestError } from "@/lib/http"
import { useT, type Translate } from "@/lib/i18n/i18n"

import { consoleKeys, signInToConsole } from "./console-api"

type Problems = { email?: string; password?: string; code?: string }

/** What a refused sign-in says, and on which field. */
function refusal(error: unknown, t: Translate): Problems | string {
  if (error instanceof ApiRequestError) {
    if (error.code === "two_factor_invalid")
      return { code: t("settings.twoFactor.codeInvalid") }
    if (error.code === "two_factor_locked")
      return { code: t("settings.twoFactor.locked") }
    if (error.code === "rate_limited") return t("console.signIn.tooMany")
    // A wrong email or password, and a disabled account, read the same.
    if (error.status === 401) return t("console.signIn.wrong")
    return error.message
  }
  return t("console.signIn.failed")
}

/**
 * The Console's own sign-in: email and password, then a code from the
 * authenticator app (never optional). Shop accounts cannot sign in here,
 * and a Console account cannot sign in to a shop.
 */
export function ConsoleSignInForm() {
  const t = useT()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [visible, setVisible] = useState(false)
  const [code, setCode] = useState("")
  const [codeStep, setCodeStep] = useState(false)
  const [problems, setProblems] = useState<Problems>({})
  const [failure, setFailure] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const lock = useRef(false)

  function leaveCodeStep() {
    setCodeStep(false)
    setCode("")
    setPassword("")
    setProblems({})
    setFailure(null)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current) return
    setFailure(null)
    const next: Problems = codeStep
      ? { code: code.trim() ? undefined : t("settings.twoFactor.codeRequired") }
      : {
          email: email.trim() ? undefined : t("console.signIn.emailRequired"),
          password: password ? undefined : t("console.signIn.passwordRequired"),
        }
    setProblems(next)
    if (next.email || next.password || next.code) return
    lock.current = true
    setPending(true)
    try {
      await signInToConsole({
        email: email.trim(),
        password,
        ...(codeStep ? { code: code.trim() } : {}),
      })
      await queryClient.invalidateQueries({ queryKey: consoleKeys.me })
      await navigate({ to: "/console" })
    } catch (error) {
      if (
        error instanceof ApiRequestError &&
        error.code === "two_factor_required"
      ) {
        setCodeStep(true)
        return
      }
      const shown = refusal(error, t)
      if (typeof shown !== "string") setProblems(shown)
      else if (
        codeStep &&
        error instanceof ApiRequestError &&
        error.status === 401
      ) {
        // The password stopped working between the steps: start again.
        leaveCodeStep()
        setFailure(shown)
      } else setFailure(shown)
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  return (
    <form
      noValidate
      className="mx-auto flex w-full max-w-md flex-col gap-4"
      onSubmit={(event) => void submit(event)}
    >
      {failure ? (
        <Alert variant="destructive">
          <AlertTitle>{t("console.signIn.notSignedIn")}</AlertTitle>
          <AlertDescription>{failure}</AlertDescription>
        </Alert>
      ) : null}
      {codeStep ? (
        <FieldGroup density="form-compact">
          <Field data-invalid={problems.code ? true : undefined}>
            <FieldLabel htmlFor="console-code">
              {t("settings.twoFactor.codeOrRecovery")}
            </FieldLabel>
            <p id="console-code-hint" className="text-sm text-muted-foreground">
              {t("console.signIn.codeHelp")}
            </p>
            <Input
              fieldSize="lg"
              id="console-code"
              name="code"
              dir="ltr"
              autoComplete="one-time-code"
              autoFocus
              maxLength={TWO_FACTOR_CODE_MAX_CHARS}
              value={code}
              aria-invalid={problems.code ? true : undefined}
              aria-describedby={
                problems.code
                  ? "console-code-hint console-code-error"
                  : "console-code-hint"
              }
              onChange={(event) => {
                setCode(event.target.value)
                setProblems({})
              }}
            />
            <FieldError
              id="console-code-error"
              errors={toFieldErrors(problems.code ? [problems.code] : [])}
            />
          </Field>
          <Button type="submit" size="account-submit" disabled={pending}>
            {pending
              ? t("console.signIn.checking")
              : t("console.signIn.verify")}
          </Button>
          <Button type="button" variant="ghost" onClick={leaveCodeStep}>
            {t("console.signIn.back")}
          </Button>
        </FieldGroup>
      ) : (
        <FieldGroup density="form-compact">
          <Field data-invalid={problems.email ? true : undefined}>
            <FieldLabel htmlFor="console-email">
              {t("console.signIn.email")}
            </FieldLabel>
            <Input
              fieldSize="lg"
              id="console-email"
              name="email"
              type="email"
              dir="ltr"
              autoComplete="username"
              autoFocus
              value={email}
              aria-invalid={problems.email ? true : undefined}
              aria-describedby={
                problems.email ? "console-email-error" : undefined
              }
              onChange={(event) => {
                setEmail(event.target.value)
                setProblems((current) => ({ ...current, email: undefined }))
              }}
            />
            <FieldError
              id="console-email-error"
              errors={toFieldErrors(problems.email ? [problems.email] : [])}
            />
          </Field>
          <Field data-invalid={problems.password ? true : undefined}>
            <FieldLabel htmlFor="console-password">
              {t("console.signIn.password")}
            </FieldLabel>
            <AccountPasswordInput
              fieldSize="lg"
              id="console-password"
              name="password"
              visible={visible}
              onVisibilityChange={setVisible}
              autoComplete="current-password"
              value={password}
              aria-invalid={problems.password ? true : undefined}
              aria-describedby={
                problems.password ? "console-password-error" : undefined
              }
              onChange={(event) => {
                setPassword(event.target.value)
                setProblems((current) => ({ ...current, password: undefined }))
              }}
            />
            <FieldError
              id="console-password-error"
              errors={toFieldErrors(
                problems.password ? [problems.password] : []
              )}
            />
          </Field>
          <Button type="submit" size="account-submit" disabled={pending}>
            {pending
              ? t("console.signIn.checking")
              : t("console.signIn.submit")}
          </Button>
        </FieldGroup>
      )}
    </form>
  )
}

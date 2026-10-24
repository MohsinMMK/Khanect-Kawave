import { Link } from "@tanstack/react-router"
import { useEffect, useRef, useState, type FormEvent } from "react"

import { AccountPasswordInput } from "@/components/account-fields"
import { ErrorAlert } from "@/components/query-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import {
  AuthenticatorKey,
  CodeField,
  RecoveryCodeList,
} from "@/features/settings/profile-two-factor"
import { codeProblem } from "@/features/settings/two-factor-code"
import {
  captureFragmentToken,
  clearFragmentToken,
} from "@/lib/account-lifecycle"
import { useT } from "@/lib/i18n/i18n"
import {
  NEW_PASSWORD_MAX_CHARS,
  NEW_PASSWORD_MIN_CHARS,
  newPasswordProblem,
} from "@/lib/profile-api"

import {
  chooseConsoleSetupPassword,
  confirmConsoleEmail,
  consoleLinkInvalid,
  currentPasswordWrong,
  finishConsoleSetup,
  inspectConsoleSetup,
  type ConsoleNewAuthenticator,
  type ConsoleSetupView,
} from "./console-api"

type SetupStep =
  | { kind: "checking" }
  | { kind: "invalid" }
  | { kind: "failed"; error: unknown }
  | { kind: "password"; view: ConsoleSetupView }
  | { kind: "authenticator"; key: ConsoleNewAuthenticator }
  | { kind: "codes"; codes: string[] }

/** The link's token, read once and taken out of the address bar. */
function useLinkToken(purpose: "console-setup" | "console-email") {
  const [token] = useState(() => captureFragmentToken(purpose))
  return token
}

/**
 * `/console/setup#t=…`: the link `khanect-console create` (or
 * `reset-two-factor`) sends. The person chooses their password (or enters
 * it, after a reset), adds the authenticator app, then keeps the recovery
 * codes. Nobody else ever sees the password.
 */
export function ConsoleSetupFlow() {
  const t = useT()
  const token = useLinkToken("console-setup")
  const [step, setStep] = useState<SetupStep>(() =>
    token ? { kind: "checking" } : { kind: "invalid" }
  )

  useEffect(() => {
    if (!token) return
    let current = true
    inspectConsoleSetup(token).then(
      (view) => {
        if (current) setStep({ kind: "password", view })
      },
      (error: unknown) => {
        if (!current) return
        setStep(
          consoleLinkInvalid(error)
            ? { kind: "invalid" }
            : { kind: "failed", error }
        )
      }
    )
    return () => {
      current = false
    }
  }, [token])

  function linkEnded() {
    clearFragmentToken("console-setup")
    setStep({ kind: "invalid" })
  }

  if (step.kind === "checking")
    return (
      <div role="status" className="flex justify-center py-6">
        <Spinner aria-label={t("console.setup.checking")} />
      </div>
    )
  if (step.kind === "invalid")
    return (
      <Alert variant="destructive">
        <AlertTitle>{t("console.setup.invalid")}</AlertTitle>
        <AlertDescription>{t("console.setup.invalidNote")}</AlertDescription>
      </Alert>
    )
  if (step.kind === "failed")
    return <ErrorAlert error={step.error} title={t("console.setup.failed")} />
  if (!token) return null
  if (step.kind === "password")
    return (
      <PasswordStep
        token={token}
        view={step.view}
        onLinkEnded={linkEnded}
        onDone={(key) => setStep({ kind: "authenticator", key })}
      />
    )
  if (step.kind === "authenticator")
    return (
      <AuthenticatorStep
        token={token}
        authenticator={step.key}
        onLinkEnded={linkEnded}
        onDone={(codes) => {
          clearFragmentToken("console-setup")
          setStep({ kind: "codes", codes })
        }}
      />
    )
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        {t("settings.twoFactor.saveCodesHelp")}
      </p>
      <RecoveryCodeList codes={step.codes} />
      <Button size="account-submit" render={<Link to="/console/sign-in" />}>
        {t("console.setup.toSignIn")}
      </Button>
    </div>
  )
}

function PasswordStep({
  token,
  view,
  onLinkEnded,
  onDone,
}: {
  token: string
  view: ConsoleSetupView
  onLinkEnded: () => void
  onDone: (authenticator: ConsoleNewAuthenticator) => void
}) {
  const t = useT()
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [visible, setVisible] = useState(false)
  const [problems, setProblems] = useState<{
    password?: string
    confirm?: string
  }>({})
  const [failure, setFailure] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const lock = useRef(false)
  const limits = { min: NEW_PASSWORD_MIN_CHARS, max: NEW_PASSWORD_MAX_CHARS }
  // After an authenticator reset the password stays; it proves who this is.
  const existing = view.password_set

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current) return
    setFailure(null)
    const problem = existing ? null : newPasswordProblem(password)
    const next = existing
      ? {
          password: password
            ? undefined
            : t("settings.profile.passwordDialog.currentRequired"),
        }
      : {
          password:
            problem === "length"
              ? t("settings.profile.passwordDialog.length", limits)
              : problem === "notAllowed"
                ? t("settings.profile.passwordDialog.notAllowed")
                : undefined,
          confirm:
            confirm === password
              ? undefined
              : t("settings.profile.passwordDialog.mismatch"),
        }
    setProblems(next)
    if (next.password || ("confirm" in next && next.confirm)) return
    lock.current = true
    setPending(true)
    try {
      onDone(
        await chooseConsoleSetupPassword(
          token,
          existing ? { current_password: password } : { password }
        )
      )
    } catch (error) {
      if (consoleLinkInvalid(error)) onLinkEnded()
      else if (currentPasswordWrong(error)) {
        setPassword("")
        setProblems({
          password: t("settings.profile.passwordDialog.wrongCurrent"),
        })
      } else setFailure(error)
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => void submit(event)}
    >
      <p className="text-sm text-muted-foreground">
        {t("console.setup.forAccount", {
          name: view.display_name,
          email: view.email,
        })}
      </p>
      <FieldGroup density="form-compact">
        <Field data-invalid={problems.password ? true : undefined}>
          <FieldLabel htmlFor="console-setup-password">
            {existing
              ? t("settings.profile.passwordDialog.current")
              : t("settings.profile.passwordDialog.new")}
          </FieldLabel>
          <AccountPasswordInput
            fieldSize="lg"
            id="console-setup-password"
            autoComplete={existing ? "current-password" : "new-password"}
            autoFocus
            value={password}
            visible={visible}
            onVisibilityChange={setVisible}
            disabled={pending}
            aria-invalid={problems.password ? true : undefined}
            onChange={(event) => {
              setPassword(event.target.value)
              setProblems({})
            }}
          />
          {existing ? null : (
            <FieldDescription>
              {t("settings.profile.passwordDialog.newHelp", limits)}
            </FieldDescription>
          )}
          <FieldError>{problems.password}</FieldError>
        </Field>
        {existing ? null : (
          <Field data-invalid={problems.confirm ? true : undefined}>
            <FieldLabel htmlFor="console-setup-confirm">
              {t("settings.profile.passwordDialog.confirm")}
            </FieldLabel>
            <AccountPasswordInput
              fieldSize="lg"
              id="console-setup-confirm"
              autoComplete="new-password"
              value={confirm}
              visible={visible}
              onVisibilityChange={setVisible}
              disabled={pending}
              aria-invalid={problems.confirm ? true : undefined}
              onChange={(event) => {
                setConfirm(event.target.value)
                setProblems({})
              }}
            />
            <FieldError>{problems.confirm}</FieldError>
          </Field>
        )}
        {failure ? (
          <ErrorAlert error={failure} title={t("console.setup.failed")} />
        ) : null}
        <Button
          type="submit"
          size="account-submit"
          disabled={pending}
          aria-busy={pending || undefined}
        >
          {pending ? t("console.signIn.checking") : t("console.setup.next")}
        </Button>
      </FieldGroup>
    </form>
  )
}

function AuthenticatorStep({
  token,
  authenticator,
  onLinkEnded,
  onDone,
}: {
  token: string
  authenticator: ConsoleNewAuthenticator
  onLinkEnded: () => void
  onDone: (codes: string[]) => void
}) {
  const t = useT()
  const [code, setCode] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const lock = useRef(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current) return
    if (!code.trim()) {
      setProblem(t("settings.twoFactor.codeRequired"))
      return
    }
    lock.current = true
    setPending(true)
    try {
      const result = await finishConsoleSetup(token, code.trim())
      onDone(result.recovery_codes)
    } catch (error) {
      if (consoleLinkInvalid(error)) onLinkEnded()
      else setProblem(codeProblem(error, t))
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => void submit(event)}
    >
      <p className="text-sm text-muted-foreground">
        {t("settings.twoFactor.setupHelp")}
      </p>
      <AuthenticatorKey
        otpauthUri={authenticator.otpauth_uri}
        secret={authenticator.secret}
      />
      <CodeField
        id="console-setup-code"
        value={code}
        onChange={(value) => {
          setCode(value)
          setProblem(null)
        }}
        problem={problem}
        allowRecovery={false}
        disabled={pending}
      />
      <Button
        type="submit"
        size="account-submit"
        disabled={pending}
        aria-busy={pending || undefined}
      >
        {pending ? t("console.signIn.checking") : t("console.setup.finish")}
      </Button>
    </form>
  )
}

type EmailStep = "checking" | "done" | "invalid" | { failed: unknown }

/**
 * `/console/confirm-email#t=…`: the link sent to a new email address. Opening
 * it makes that address the account's sign-in email.
 */
export function ConsoleConfirmEmail() {
  const t = useT()
  const token = useLinkToken("console-email")
  const [step, setStep] = useState<EmailStep>(token ? "checking" : "invalid")

  useEffect(() => {
    if (!token) return
    let current = true
    confirmConsoleEmail(token).then(
      () => {
        clearFragmentToken("console-email")
        if (current) setStep("done")
      },
      (error: unknown) => {
        if (!current) return
        setStep(consoleLinkInvalid(error) ? "invalid" : { failed: error })
      }
    )
    return () => {
      current = false
    }
  }, [token])

  if (step === "checking")
    return (
      <div role="status" className="flex justify-center py-6">
        <Spinner aria-label={t("console.confirmEmail.checking")} />
      </div>
    )
  if (step === "invalid")
    return (
      <Alert variant="destructive">
        <AlertTitle>{t("console.confirmEmail.invalid")}</AlertTitle>
        <AlertDescription>
          {t("console.confirmEmail.invalidNote")}
        </AlertDescription>
      </Alert>
    )
  if (step !== "done")
    return (
      <ErrorAlert
        error={step.failed}
        title={t("console.confirmEmail.failed")}
      />
    )
  return (
    <div className="flex flex-col gap-4">
      <Alert>
        <AlertTitle>{t("console.confirmEmail.done")}</AlertTitle>
        <AlertDescription>
          {t("console.confirmEmail.doneNote")}
        </AlertDescription>
      </Alert>
      <Button size="account-submit" render={<Link to="/console" />}>
        {t("console.confirmEmail.open")}
      </Button>
    </div>
  )
}

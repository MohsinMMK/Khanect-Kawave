import { Link } from "@tanstack/react-router"
import { useEffect, useRef, useState, type FormEvent, type Ref } from "react"

import { AccountPasswordInput } from "@/components/account-fields"
import { ErrorAlert } from "@/components/query-state"
import { AccountAlert, AccountStep } from "@/components/account-page"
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
export function ConsoleSetupFlow({
  onProgress,
}: {
  /** The zero-based stage once the link is read, else null (for `StepDots`). */
  onProgress?: (stage: number | null) => void
} = {}) {
  const t = useT()
  const token = useLinkToken("console-setup")
  const [step, setStep] = useState<SetupStep>(() =>
    token ? { kind: "checking" } : { kind: "invalid" }
  )
  const stage =
    step.kind === "password"
      ? 0
      : step.kind === "authenticator"
        ? 1
        : step.kind === "codes"
          ? 2
          : null

  useEffect(() => {
    onProgress?.(stage)
  }, [stage, onProgress])

  // A new step starts at its title (the password step focuses its field).
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (stage !== 1 && stage !== 2) return
    const frame = requestAnimationFrame(() => heading.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [stage])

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
      <AccountStep title={t("console.setup.title")}>
        <div role="status" className="flex justify-center py-6">
          <Spinner aria-label={t("console.setup.checking")} />
        </div>
      </AccountStep>
    )
  if (step.kind === "invalid")
    return (
      <AccountStep title={t("console.setup.title")}>
        <AccountAlert title={t("console.setup.invalid")}>
          {t("console.setup.invalidNote")}
        </AccountAlert>
      </AccountStep>
    )
  if (step.kind === "failed")
    return (
      <AccountStep title={t("console.setup.title")}>
        <ErrorAlert error={step.error} title={t("console.setup.failed")} />
      </AccountStep>
    )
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
        headingRef={heading}
        onLinkEnded={linkEnded}
        onDone={(codes) => {
          clearFragmentToken("console-setup")
          setStep({ kind: "codes", codes })
        }}
      />
    )
  return (
    <AccountStep
      title={t("console.setup.codesTitle")}
      headingRef={heading}
      description={t("settings.twoFactor.saveCodesHelp")}
      action={
        <Button
          role="link"
          nativeButton={false}
          render={<Link to="/console/sign-in" />}
        >
          {t("console.setup.toSignIn")}
        </Button>
      }
    >
      <RecoveryCodeList codes={step.codes} />
    </AccountStep>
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
    <AccountStep
      title={t("console.setup.passwordTitle")}
      description={t("console.setup.forAccount", {
        name: view.display_name,
        email: view.email,
      })}
      onSubmit={(event) => void submit(event)}
      action={
        <Button
          type="submit"
          disabled={pending}
          aria-busy={pending || undefined}
        >
          {pending ? t("console.signIn.checking") : t("console.setup.next")}
        </Button>
      }
    >
      <FieldGroup density="form-compact">
        {failure ? (
          <ErrorAlert error={failure} title={t("console.setup.failed")} />
        ) : null}
        <Field data-invalid={problems.password ? true : undefined}>
          <FieldLabel htmlFor="console-setup-password">
            {existing
              ? t("settings.profile.passwordDialog.current")
              : t("settings.profile.passwordDialog.new")}
          </FieldLabel>
          <AccountPasswordInput
            id="console-setup-password"
            autoComplete={existing ? "current-password" : "new-password"}
            autoFocus
            value={password}
            visible={visible}
            onVisibilityChange={setVisible}
            disabled={pending}
            aria-invalid={problems.password ? true : undefined}
            aria-describedby={
              existing ? undefined : "console-setup-password-hint"
            }
            onChange={(event) => {
              setPassword(event.target.value)
              setProblems({})
            }}
          />
          {existing ? null : (
            <FieldDescription id="console-setup-password-hint">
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
      </FieldGroup>
    </AccountStep>
  )
}

function AuthenticatorStep({
  token,
  authenticator,
  headingRef,
  onLinkEnded,
  onDone,
}: {
  token: string
  authenticator: ConsoleNewAuthenticator
  headingRef: Ref<HTMLHeadingElement>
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
    <AccountStep
      title={t("console.setup.authenticatorTitle")}
      headingRef={headingRef}
      description={t("settings.twoFactor.setupHelp")}
      onSubmit={(event) => void submit(event)}
      action={
        <Button
          type="submit"
          disabled={pending}
          aria-busy={pending || undefined}
        >
          {pending ? t("console.signIn.checking") : t("console.setup.finish")}
        </Button>
      }
    >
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
    </AccountStep>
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

  if (step === "done")
    return (
      <AccountStep
        title={t("console.confirmEmail.done")}
        description={t("console.confirmEmail.doneNote")}
        action={
          <Button
            role="link"
            nativeButton={false}
            render={<Link to="/console" />}
          >
            {t("console.confirmEmail.open")}
          </Button>
        }
      />
    )
  return (
    <AccountStep title={t("console.confirmEmail.title")}>
      {step === "checking" ? (
        <div role="status" className="flex justify-center py-6">
          <Spinner aria-label={t("console.confirmEmail.checking")} />
        </div>
      ) : step === "invalid" ? (
        <AccountAlert title={t("console.confirmEmail.invalid")}>
          {t("console.confirmEmail.invalidNote")}
        </AccountAlert>
      ) : (
        <ErrorAlert
          error={step.failed}
          title={t("console.confirmEmail.failed")}
        />
      )}
    </AccountStep>
  )
}

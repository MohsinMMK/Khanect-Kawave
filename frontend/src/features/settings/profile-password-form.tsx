import { Key01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useNavigate } from "@tanstack/react-router"
import { useId, useRef, useState, type FormEvent } from "react"

import { AccountPasswordInput } from "@/components/account-fields"
import { ErrorAlert } from "@/components/query-state"
import { SettingsFieldPair, SettingsRow } from "@/components/settings-rows"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useAuth } from "@/lib/auth"
import { ApiRequestError } from "@/lib/http"
import { useT, type Translate } from "@/lib/i18n/i18n"
import {
  changePassword,
  NEW_PASSWORD_MAX_CHARS,
  NEW_PASSWORD_MIN_CHARS,
  newPasswordProblem,
} from "@/lib/profile-api"
import { notifySessionChanged } from "@/lib/session-notice"

type PasswordErrors = {
  current?: string
  next?: string
  confirm?: string
}

function passwordErrors(
  current: string,
  next: string,
  confirm: string,
  t: Translate
): PasswordErrors {
  const limits = { min: NEW_PASSWORD_MIN_CHARS, max: NEW_PASSWORD_MAX_CHARS }
  const problem = newPasswordProblem(next)
  return {
    current: current
      ? undefined
      : t("settings.profile.passwordDialog.currentRequired"),
    next:
      problem === "length"
        ? t("settings.profile.passwordDialog.length", limits)
        : problem === "notAllowed"
          ? t("settings.profile.passwordDialog.notAllowed")
          : undefined,
    confirm:
      confirm === next
        ? undefined
        : t("settings.profile.passwordDialog.mismatch"),
  }
}

/**
 * Change password in place on Settings › Security: current, then new and
 * confirm side by side. A confirmed change signs out every session (this one
 * too), so the page goes to sign-in with a notice. A Google-only account
 * creates its first password on `/create-password` instead. The Console
 * brings its own `change`, which also leads to its sign-in.
 */
export function ProfilePasswordForm({
  change,
}: {
  /** Sends the change instead of the shop account's password route. */
  change?: (current: string, next: string) => Promise<void>
} = {}) {
  return change ? <PasswordFields change={change} /> : <ShopPasswordForm />
}

/** The shop account's change, which then leads to the shop sign-in. */
function ShopPasswordForm() {
  const t = useT()
  const auth = useAuth()
  const navigate = useNavigate()

  async function change(current: string, next: string) {
    const result = await changePassword(current, next)
    if (result?.signed_out !== true)
      throw new Error(t("settings.profile.passwordDialog.unconfirmed"))
    notifySessionChanged()
    await auth.refreshSession().catch(() => null)
    // Shown on the sign-in page itself, where the person signs in again.
    await navigate({ to: "/login", search: { notice: "password_changed" } })
  }

  return <PasswordFields change={change} />
}

function PasswordFields({
  change,
}: {
  change: (current: string, next: string) => Promise<void>
}) {
  const t = useT()
  const id = useId().replace(/[^\w-]/g, "")
  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  const [confirm, setConfirm] = useState("")
  const [visible, setVisible] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const [wrongCurrent, setWrongCurrent] = useState(false)
  const lock = useRef(false)
  const currentRef = useRef<HTMLInputElement>(null)
  const nextRef = useRef<HTMLInputElement>(null)
  const confirmRef = useRef<HTMLInputElement>(null)
  const errors = passwordErrors(current, next, confirm, t)
  const shown: PasswordErrors = attempted
    ? {
        ...errors,
        current:
          errors.current ??
          (wrongCurrent
            ? t("settings.profile.passwordDialog.wrongCurrent")
            : undefined),
      }
    : {}
  const limits = { min: NEW_PASSWORD_MIN_CHARS, max: NEW_PASSWORD_MAX_CHARS }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current) return
    setAttempted(true)
    setWrongCurrent(false)
    setFailure(null)
    if (errors.current || errors.next || errors.confirm) {
      if (errors.current) currentRef.current?.focus()
      else if (errors.next) nextRef.current?.focus()
      else confirmRef.current?.focus()
      return
    }
    lock.current = true
    setPending(true)
    try {
      await change(current, next)
    } catch (error) {
      // The shop server answers a wrong current password with 401, the
      // Console with `current_password_wrong`; both keep the session. Every
      // other failure shows as it came.
      if (
        error instanceof ApiRequestError &&
        (error.status === 401 || error.code === "current_password_wrong")
      ) {
        setWrongCurrent(true)
        setCurrent("")
        currentRef.current?.focus()
      } else setFailure(error)
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  return (
    <form
      noValidate
      aria-label={t("settings.profile.changePassword")}
      onSubmit={(event) => void submit(event)}
      className="flex min-w-0 flex-col gap-6"
    >
      <SettingsRow
        label={t("settings.profile.passwordDialog.current")}
        htmlFor={`${id}-current`}
        error={shown.current}
      >
        {(control) => (
          <AccountPasswordInput
            {...control}
            ref={currentRef}
            autoComplete="current-password"
            value={current}
            disabled={pending}
            visible={visible}
            onVisibilityChange={setVisible}
            onChange={(event) => {
              setCurrent(event.target.value)
              setWrongCurrent(false)
            }}
          />
        )}
      </SettingsRow>
      <SettingsFieldPair framed={false}>
        <SettingsRow
          label={t("settings.profile.passwordDialog.new")}
          htmlFor={`${id}-new`}
          description={t("settings.profile.passwordDialog.newHelp", limits)}
          error={shown.next}
        >
          {(control) => (
            <AccountPasswordInput
              {...control}
              ref={nextRef}
              autoComplete="new-password"
              value={next}
              disabled={pending}
              visible={visible}
              onVisibilityChange={setVisible}
              onChange={(event) => setNext(event.target.value)}
            />
          )}
        </SettingsRow>
        <SettingsRow
          label={t("settings.profile.passwordDialog.confirm")}
          htmlFor={`${id}-confirm`}
          error={shown.confirm}
        >
          {(control) => (
            <AccountPasswordInput
              {...control}
              ref={confirmRef}
              autoComplete="new-password"
              value={confirm}
              disabled={pending}
              visible={visible}
              onVisibilityChange={setVisible}
              onChange={(event) => setConfirm(event.target.value)}
            />
          )}
        </SettingsRow>
      </SettingsFieldPair>
      {failure ? (
        <ErrorAlert
          error={failure}
          title={t("settings.profile.passwordDialog.notChanged")}
        />
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <p
          id={`${id}-consequence`}
          className="min-w-0 flex-1 basis-60 text-xs text-muted-foreground"
        >
          {t("settings.profile.passwordHelp")}
        </p>
        <Button
          type="submit"
          variant="outline"
          disabled={pending}
          aria-busy={pending || undefined}
          aria-describedby={`${id}-consequence`}
        >
          {pending ? (
            <Spinner data-icon="inline-start" aria-hidden="true" />
          ) : (
            <HugeiconsIcon
              icon={Key01Icon}
              data-icon="inline-start"
              aria-hidden="true"
            />
          )}
          {pending
            ? t("settings.profile.passwordDialog.pending")
            : t("settings.security.updatePassword")}
        </Button>
      </div>
    </form>
  )
}

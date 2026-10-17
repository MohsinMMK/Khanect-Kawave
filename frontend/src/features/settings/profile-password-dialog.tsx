import { useNavigate } from "@tanstack/react-router"
import { useId, useRef, useState, type FormEvent } from "react"
import { toast } from "sonner"

import { AccountPasswordInput } from "@/components/account-fields"
import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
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
 * Change password: current, new and confirm. A confirmed change signs out
 * every session (this one too), so the page goes to sign-in with a notice.
 * A Google-only account creates its first password on `/create-password`.
 */
export function ProfilePasswordDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useT()
  const auth = useAuth()
  const navigate = useNavigate()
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

  function reset() {
    setCurrent("")
    setNext("")
    setConfirm("")
    setVisible(false)
    setAttempted(false)
    setFailure(null)
    setWrongCurrent(false)
  }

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
      const result = await changePassword(current, next)
      if (result?.signed_out !== true)
        throw new Error(t("settings.profile.passwordDialog.unconfirmed"))
      reset()
      onOpenChange(false)
      toast.success(t("settings.profile.passwordChanged"))
      notifySessionChanged()
      await auth.refreshSession().catch(() => null)
      await navigate({ to: "/login" })
    } catch (error) {
      // The server answers a wrong current password with 401 and keeps the
      // session; every other failure shows as it came.
      if (error instanceof ApiRequestError && error.status === 401) {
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
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (pending) return
        if (!value) reset()
        onOpenChange(value)
      }}
    >
      <DialogContent>
        <form
          noValidate
          onSubmit={(event) => void submit(event)}
          className="flex flex-col gap-4"
        >
          <DialogHeader>
            <DialogTitle>{t("settings.profile.changePassword")}</DialogTitle>
            <DialogDescription>
              {t("settings.profile.passwordDialog.description")}
            </DialogDescription>
          </DialogHeader>
          <FieldGroup density="form">
            <Field data-invalid={Boolean(shown.current)}>
              <FieldLabel htmlFor={`${id}-current`}>
                {t("settings.profile.passwordDialog.current")}
              </FieldLabel>
              <AccountPasswordInput
                ref={currentRef}
                id={`${id}-current`}
                autoComplete="current-password"
                value={current}
                disabled={pending}
                visible={visible}
                onVisibilityChange={setVisible}
                aria-invalid={Boolean(shown.current) || undefined}
                aria-describedby={
                  shown.current ? `${id}-current-error` : undefined
                }
                onChange={(event) => {
                  setCurrent(event.target.value)
                  setWrongCurrent(false)
                }}
              />
              <FieldError id={`${id}-current-error`}>
                {shown.current}
              </FieldError>
            </Field>
            <Field data-invalid={Boolean(shown.next)}>
              <FieldLabel htmlFor={`${id}-new`}>
                {t("settings.profile.passwordDialog.new")}
              </FieldLabel>
              <AccountPasswordInput
                ref={nextRef}
                id={`${id}-new`}
                autoComplete="new-password"
                value={next}
                disabled={pending}
                visible={visible}
                onVisibilityChange={setVisible}
                aria-invalid={Boolean(shown.next) || undefined}
                aria-describedby={[
                  `${id}-new-help`,
                  shown.next ? `${id}-new-error` : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                onChange={(event) => setNext(event.target.value)}
              />
              <FieldDescription id={`${id}-new-help`}>
                {t("settings.profile.passwordDialog.newHelp", limits)}
              </FieldDescription>
              <FieldError id={`${id}-new-error`}>{shown.next}</FieldError>
            </Field>
            <Field data-invalid={Boolean(shown.confirm)}>
              <FieldLabel htmlFor={`${id}-confirm`}>
                {t("settings.profile.passwordDialog.confirm")}
              </FieldLabel>
              <AccountPasswordInput
                ref={confirmRef}
                id={`${id}-confirm`}
                autoComplete="new-password"
                value={confirm}
                disabled={pending}
                visible={visible}
                onVisibilityChange={setVisible}
                aria-invalid={Boolean(shown.confirm) || undefined}
                aria-describedby={
                  shown.confirm ? `${id}-confirm-error` : undefined
                }
                onChange={(event) => setConfirm(event.target.value)}
              />
              <FieldError id={`${id}-confirm-error`}>
                {shown.confirm}
              </FieldError>
            </Field>
          </FieldGroup>
          {failure ? (
            <ErrorAlert
              error={failure}
              title={t("settings.profile.passwordDialog.notChanged")}
            />
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => {
                reset()
                onOpenChange(false)
              }}
            >
              {t("settings.profile.passwordDialog.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={pending}
              aria-busy={pending || undefined}
            >
              {pending ? (
                <>
                  <Spinner data-icon="inline-start" aria-hidden="true" />
                  {t("settings.profile.passwordDialog.pending")}
                </>
              ) : (
                t("settings.profile.passwordDialog.submit")
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

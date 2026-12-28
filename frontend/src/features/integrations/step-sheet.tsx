import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react"

import { AccountPasswordInput } from "@/components/account-fields"
import { FormSheet } from "@/components/form-sheet"
import { ErrorAlert } from "@/components/query-state"
import { Alert, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { stepUpFailure } from "@/features/settings/step-up"
import { ApiRequestError } from "@/lib/http"
import { useT } from "@/lib/i18n/i18n"
import { toast } from "@/lib/toast"
import { useBusinessAction } from "@/lib/use-business-action"

import type { Proof } from "./integrations-api"
import { CopyField } from "./integration-parts"
import { ShownOnceGuard } from "./shown-once-guard"

/** What the person has to copy before the sheet closes. */
export type ShownOnce = {
  items: { label: string; value: string }[]
  how?: string
}

type Step = "fields" | "password" | "shown"

const isWrongPassword = (error: unknown) =>
  error instanceof ApiRequestError && error.status === 401

/**
 * One change to an integration in one sheet: its fields, then the password
 * when the change needs it, then what is shown once. The password and the
 * secret live here alone and go with the sheet. While a secret is on screen
 * only Done closes it, because it cannot be read again.
 */
export function StepSheet({
  open,
  onClose,
  onClosed,
  title,
  submitLabel,
  dirty = false,
  initialFocusRef,
  check,
  asksPassword,
  run,
  onChanged,
  children,
}: {
  open: boolean
  onClose: () => void
  onClosed: () => void
  title: string
  submitLabel: string
  dirty?: boolean
  initialFocusRef?: RefObject<HTMLElement | null>
  /** Marks what is missing and says whether the change can be sent. */
  check?: () => boolean
  /** Whether this change needs the password. */
  asksPassword: boolean
  run: (proof?: Proof) => Promise<ShownOnce | null>
  /** Something was saved: read the lists again. */
  onChanged: () => void
  children: ReactNode
}) {
  const t = useT()
  const pinned = useBusinessAction()
  const id = useId().replace(/[^\w-]/g, "")
  const [step, setStep] = useState<Step>("fields")
  const [password, setPassword] = useState("")
  const [visible, setVisible] = useState(false)
  const [missing, setMissing] = useState(false)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const [shown, setShown] = useState<ShownOnce | null>(null)
  const lock = useRef(false)

  // Each step replaces the fields of the last one, and the cursor with them.
  const moved = useRef(false)
  useEffect(() => {
    if (!moved.current || pending) return
    if (step === "password") document.getElementById(`${id}-password`)?.focus()
    if (step === "shown") document.getElementById(`${id}-shown`)?.focus()
  }, [step, pending, id])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current || step === "shown") return
    moved.current = true
    if (step === "fields") {
      if (check && !check()) return
      if (asksPassword && !password) {
        setFailure(null)
        setStep("password")
        return
      }
    } else if (!password) {
      setMissing(true)
      return
    }
    lock.current = true
    setPending(true)
    setFailure(null)
    try {
      const once = await pinned(() =>
        run(password ? { current_password: password } : undefined)
      )
      setPassword("")
      pinned(onChanged)
      if (once) {
        setShown(once)
        setStep("shown")
      } else {
        toast.success(t("settings.integrations.saved"))
        onClose()
      }
    } catch (error) {
      if (isWrongPassword(error)) {
        // Asked for only now when the change turned out to need it.
        setFailure(password ? stepUpFailure(error, false, t) : null)
        setPassword("")
        setStep("password")
      } else {
        // The password was right: another try does not ask for it again.
        setFailure(error)
        setStep("fields")
      }
    } finally {
      lock.current = false
      setPending(false)
      setMissing(false)
    }
  }

  const secondary =
    step === "password" ? (
      <Button
        type="button"
        variant="outline"
        disabled={pending}
        onClick={() => {
          setPassword("")
          setMissing(false)
          setFailure(null)
          setStep("fields")
        }}
      >
        {t("settings.integrations.back")}
      </Button>
    ) : null

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      onCloseComplete={onClosed}
      title={title}
      dirty={dirty && step !== "shown"}
      pending={pending || step === "shown"}
      saving={pending}
      initialFocusRef={initialFocusRef}
      form={{
        id: `${id}-form`,
        onSubmit: (event) => void submit(event),
        noValidate: true,
      }}
      showMobileClose={false}
      footer={(requestClose) =>
        step === "shown" ? (
          <Button type="button" onClick={onClose}>
            {t("settings.integrations.done")}
          </Button>
        ) : (
          <>
            {secondary ?? (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={requestClose}
              >
                {t("settings.integrations.cancel")}
              </Button>
            )}
            <Button
              type="submit"
              form={`${id}-form`}
              disabled={pending}
              aria-busy={pending || undefined}
            >
              {pending ? (
                <Spinner data-icon="inline-start" aria-hidden="true" />
              ) : null}
              {asksPassword && step === "fields" && !password
                ? t("settings.integrations.continue")
                : submitLabel}
            </Button>
          </>
        )
      }
    >
      <FieldGroup>
        {failure ? (
          <ErrorAlert
            error={failure}
            title={t("settings.integrations.notSaved")}
          />
        ) : null}
        {step === "fields" ? children : null}
        {step === "password" ? (
          <Field data-invalid={missing || undefined}>
            <FieldLabel htmlFor={`${id}-password`}>
              {t("settings.integrations.password")}
            </FieldLabel>
            <AccountPasswordInput
              id={`${id}-password`}
              autoComplete="current-password"
              value={password}
              disabled={pending}
              visible={visible}
              onVisibilityChange={setVisible}
              aria-invalid={missing || undefined}
              aria-describedby={missing ? `${id}-password-error` : undefined}
              onChange={(event) => {
                setPassword(event.target.value)
                setMissing(false)
              }}
            />
            <FieldError id={`${id}-password-error`}>
              {missing
                ? t("settings.profile.passwordDialog.currentRequired")
                : undefined}
            </FieldError>
          </Field>
        ) : null}
        {/* From the request on: its answer is the only sight of the secret. */}
        {open && (step === "shown" || (step === "password" && pending)) ? (
          <ShownOnceGuard />
        ) : null}
        {step === "shown" && shown ? (
          <>
            <Alert variant="warning" id={`${id}-shown`} tabIndex={-1}>
              <AlertTitle>{t("settings.integrations.shownOnce")}</AlertTitle>
            </Alert>
            {shown.items.map((item) => (
              <CopyField key={item.label} {...item} />
            ))}
            {shown.how ? (
              <FieldDescription>{shown.how}</FieldDescription>
            ) : null}
          </>
        ) : null}
      </FieldGroup>
    </FormSheet>
  )
}

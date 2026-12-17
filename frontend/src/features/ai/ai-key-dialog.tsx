import { useEffect, useId, useRef, useState, type FormEvent } from "react"
import { Tick02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { AppSelect } from "@/components/app-select"
import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RecordPanel } from "@/components/ui/record-panel"
import { Spinner } from "@/components/ui/spinner"
import { stepUpFailure } from "@/features/settings/step-up"
import { useT } from "@/lib/i18n/i18n"
import { useBusinessAction } from "@/lib/use-business-action"

import { saveAiKey, type AiPage, type AiProvider } from "./ai-api"
import { AI_PROVIDER_NAMES } from "./ai-format"
import { AiPasswordField } from "./ai-password-field"
import { aiFailure, isKeyProblem, isWrongKey } from "./ai-refusals"

const BEFORE = [
  "settings.ai.key.before1",
  "settings.ai.key.before2",
  "settings.ai.key.before3",
] as const

/**
 * Adds or replaces the shop's own key: the company and the key, then the
 * password, then the server tries the key and saves it. Open it by mounting
 * it: the key and the password live in this dialog alone, never in a query,
 * a mutation, storage or a draft, and they go when it closes.
 */
export function AiKeyDialog({
  providers,
  current,
  onSaved,
  onFailed,
  onClose,
}: {
  providers: readonly AiProvider[]
  /** The company of the key being replaced. */
  current?: AiProvider
  onSaved: (page: AiPage) => void
  onFailed: (error: unknown) => void
  onClose: () => void
}) {
  const t = useT()
  const pinned = useBusinessAction()
  const id = useId().replace(/[^\w-]/g, "")
  const [provider, setProvider] = useState<AiProvider>(
    current && providers.includes(current)
      ? current
      : (providers[0] ?? "openai")
  )
  const [key, setKey] = useState("")
  const [password, setPassword] = useState("")
  /** Only the key was refused, so another one does not ask for it again. */
  const [accepted, setAccepted] = useState(false)
  const [step, setStep] = useState<"key" | "password">("key")
  const [attempted, setAttempted] = useState(false)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  /** Why the typed key was turned away; said under its field. */
  const [keyRefusal, setKeyRefusal] = useState<string>()
  const lock = useRef(false)

  /** Each step replaces the fields of the last one, and the cursor with them. */
  const field = `${id}-${step}`
  // The dialog places the cursor itself when it opens.
  const moved = useRef(false)
  useEffect(() => {
    if (moved.current && !pending) document.getElementById(field)?.focus()
  }, [field, pending])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current || !key.trim()) return
    moved.current = true
    if (step === "key" && !accepted) {
      setFailure(null)
      setStep("password")
      return
    }
    setAttempted(true)
    if (!password) return
    lock.current = true
    setPending(true)
    setFailure(null)
    setKeyRefusal(undefined)
    try {
      const page = await pinned(() =>
        saveAiKey(provider, key.trim(), { current_password: password })
      )
      setKey("")
      setPassword("")
      pinned(() => onSaved(page))
    } catch (error) {
      const keyProblem = isKeyProblem(error)
      setAccepted(keyProblem)
      setStep(keyProblem ? "key" : "password")
      if (!keyProblem) setPassword("")
      const reason = aiFailure(stepUpFailure(error, false, t), t, provider)
      if (isWrongKey(error) && reason instanceof Error)
        setKeyRefusal(reason.message)
      else setFailure(reason)
      onFailed(error)
    } finally {
      lock.current = false
      setPending(false)
      setAttempted(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose()
      }}
    >
      <DialogContent>
        <form
          noValidate
          autoComplete="off"
          onSubmit={(event) => void submit(event)}
          className="contents"
        >
          <DialogHeader>
            <DialogTitle>
              {step === "password"
                ? t("settings.ai.confirm")
                : current
                  ? t("settings.ai.key.replaceTitle")
                  : t("settings.ai.key.addTitle")}
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-4">
              {step === "password" ? (
                <AiPasswordField
                  id={`${id}-password`}
                  value={password}
                  onChange={setPassword}
                  missing={attempted && !password && !pending}
                  disabled={pending}
                />
              ) : (
                <>
                  <Field>
                    <FieldLabel htmlFor={`${id}-company`}>
                      {t("settings.ai.key.company")}
                    </FieldLabel>
                    <AppSelect
                      id={`${id}-company`}
                      value={provider}
                      disabled={pending}
                      placeholder={t("settings.ai.key.company")}
                      options={providers.map((value) => ({
                        value,
                        label: AI_PROVIDER_NAMES[value],
                      }))}
                      onChange={(value) => {
                        setProvider(value as AiProvider)
                        setFailure(null)
                        setKeyRefusal(undefined)
                      }}
                    />
                  </Field>
                  <Field data-invalid={keyRefusal ? true : undefined}>
                    <FieldLabel htmlFor={`${id}-key`}>
                      {t("settings.ai.key.field")}
                    </FieldLabel>
                    <Input
                      id={`${id}-key`}
                      type="password"
                      // Not the person's password: no manager may save it.
                      autoComplete="off"
                      data-1p-ignore=""
                      data-lpignore="true"
                      spellCheck={false}
                      autoCapitalize="none"
                      autoCorrect="off"
                      dir="ltr"
                      placeholder={t("settings.ai.key.placeholder")}
                      value={key}
                      disabled={pending}
                      aria-invalid={keyRefusal ? true : undefined}
                      aria-describedby={
                        keyRefusal ? `${id}-key-error` : undefined
                      }
                      onChange={(event) => {
                        setKey(event.target.value)
                        setKeyRefusal(undefined)
                      }}
                    />
                    <FieldError id={`${id}-key-error`}>{keyRefusal}</FieldError>
                  </Field>
                  <RecordPanel variant="muted" padding="default">
                    <p className="text-sm font-medium">
                      {t("settings.ai.key.before")}
                    </p>
                    <ul className="mt-2 flex flex-col gap-2 text-sm text-muted-foreground">
                      {BEFORE.map((line) => (
                        <li key={line} className="flex items-start gap-2">
                          <HugeiconsIcon
                            icon={Tick02Icon}
                            aria-hidden="true"
                            className="mt-0.5 size-4 shrink-0"
                          />
                          {t(line)}
                        </li>
                      ))}
                    </ul>
                  </RecordPanel>
                </>
              )}
              {failure ? (
                <ErrorAlert
                  error={failure}
                  title={t("settings.ai.error.title")}
                />
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            {step === "password" ? (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setPassword("")
                  setFailure(null)
                  setStep("key")
                }}
              >
                {t("settings.ai.back")}
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={onClose}
              >
                {t("settings.ai.cancel")}
              </Button>
            )}
            <Button
              type="submit"
              disabled={pending || !key.trim()}
              aria-busy={pending || undefined}
            >
              {pending ? (
                <>
                  <Spinner data-icon="inline-start" aria-hidden="true" />
                  {t("settings.ai.key.checking")}
                </>
              ) : step === "password" ? (
                t("settings.ai.continue")
              ) : (
                t("settings.ai.key.save")
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

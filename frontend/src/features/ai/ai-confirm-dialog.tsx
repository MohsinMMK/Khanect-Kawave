import { useEffect, useId, useRef, useState, type FormEvent } from "react"

import { ErrorAlert } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { stepUpFailure } from "@/features/settings/step-up"
import { useT } from "@/lib/i18n/i18n"
import { useBusinessAction } from "@/lib/use-business-action"

import type { AiPage } from "./ai-api"
import { AiPasswordField } from "./ai-password-field"
import { aiFailure } from "./ai-refusals"

/**
 * Asks for the password, then makes the change. Open it by mounting it: the
 * password lives in this dialog alone and goes when it closes.
 */
export function AiConfirmDialog({
  title,
  text,
  action,
  destructive = false,
  run,
  onDone,
  onFailed,
  onClose,
}: {
  title: string
  text?: string
  /** The word on the button that makes the change. */
  action: string
  destructive?: boolean
  run: (proof: { current_password: string }) => Promise<AiPage>
  onDone: (page: AiPage) => void
  /** The raw failure, for a page that has to be read again. */
  onFailed: (error: unknown) => void
  onClose: () => void
}) {
  const t = useT()
  const pinned = useBusinessAction()
  const id = useId().replace(/[^\w-]/g, "")
  const [password, setPassword] = useState("")
  const [attempted, setAttempted] = useState(false)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const lock = useRef(false)
  const field = useRef<HTMLInputElement>(null)
  // The field was locked while the password was checked.
  useEffect(() => {
    if (failure) field.current?.focus()
  }, [failure])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current) return
    setAttempted(true)
    if (!password) return
    lock.current = true
    setPending(true)
    setFailure(null)
    try {
      const page = await pinned(() => run({ current_password: password }))
      pinned(() => onDone(page))
    } catch (error) {
      setFailure(aiFailure(stepUpFailure(error, false, t), t))
      onFailed(error)
    } finally {
      lock.current = false
      setPending(false)
      setPassword("")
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
          onSubmit={(event) => void submit(event)}
          className="contents"
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {text ? <DialogDescription>{text}</DialogDescription> : null}
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-4">
              <AiPasswordField
                ref={field}
                id={`${id}-password`}
                value={password}
                onChange={setPassword}
                missing={attempted && !password && !pending}
                disabled={pending}
              />
              {failure ? (
                <ErrorAlert
                  error={failure}
                  title={t("settings.ai.error.title")}
                />
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={onClose}
            >
              {t("settings.ai.cancel")}
            </Button>
            <Button
              type="submit"
              variant={destructive ? "destructive" : "default"}
              disabled={pending}
              aria-busy={pending || undefined}
            >
              {pending ? (
                <Spinner data-icon="inline-start" aria-hidden="true" />
              ) : null}
              {action}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

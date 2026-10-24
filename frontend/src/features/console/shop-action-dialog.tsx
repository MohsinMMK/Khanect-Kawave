import { useQueryClient } from "@tanstack/react-query"
import { useId, useRef, useState, type FormEvent } from "react"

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
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { CodeField } from "@/features/settings/profile-two-factor"
import { codeProblem } from "@/features/settings/two-factor-code"
import { characterCount } from "@/lib/profile-api"
import { useT, type MessageKey, type Translate } from "@/lib/i18n/i18n"

import {
  CONSOLE_REASON_MAX_CHARS,
  consoleGone,
  consoleKeys,
  needsStepUp,
  stepUpConsole,
  type ConsoleShop,
  type ConsoleTableAction,
} from "./console-api"
import { ownerWithEmail } from "./console-format"

/** Any control character but a line break, as `TableAction::parse` refuses. */
const CONTROL_CHARACTER = /(?!\n)\p{Cc}/u

function hasControlCharacter(value: string): boolean {
  return CONTROL_CHARACTER.test(value)
}

/** The Console actions on one shop that ask why. */
export type ShopActionKind =
  | "approve"
  | "decline"
  | "askDetails"
  | "resendApprover"
  | "suspend"
  | "reactivate"
  | "markInternal"
  | "unmarkInternal"

type ShopActionWords = {
  title: MessageKey
  description: MessageKey
  reason: MessageKey
  reasonRequired: MessageKey
  submit: MessageKey
  pending: MessageKey
  failed: MessageKey
  destructive?: boolean
}

const SHOP_ACTION_WORDS: Record<ShopActionKind, ShopActionWords> = {
  approve: {
    title: "console.approve.title",
    description: "console.approve.description",
    reason: "console.approve.reason",
    reasonRequired: "console.approve.reasonRequired",
    submit: "console.approveShop",
    pending: "console.approve.approving",
    failed: "console.approve.failed",
  },
  decline: {
    title: "console.decline.title",
    description: "console.decline.description",
    reason: "console.decline.reason",
    reasonRequired: "console.decline.reasonRequired",
    submit: "console.decline.submit",
    pending: "console.decline.pending",
    failed: "console.decline.failed",
    destructive: true,
  },
  askDetails: {
    title: "console.askDetails.title",
    description: "console.askDetails.description",
    reason: "console.askDetails.reason",
    reasonRequired: "console.askDetails.reasonRequired",
    submit: "console.askDetails.submit",
    pending: "console.sending",
    failed: "console.askDetails.failed",
  },
  resendApprover: {
    title: "console.resendApprover.title",
    description: "console.resendApprover.description",
    reason: "console.approve.reason",
    reasonRequired: "console.resendApprover.reasonRequired",
    submit: "console.resendApprover.submit",
    pending: "console.sending",
    failed: "console.resendApprover.failed",
  },
  suspend: {
    title: "console.suspend.title",
    description: "console.suspend.description",
    reason: "console.suspend.reason",
    reasonRequired: "console.suspend.reasonRequired",
    submit: "console.suspend.submit",
    pending: "console.suspend.pending",
    failed: "console.suspend.failed",
    destructive: true,
  },
  reactivate: {
    title: "console.reactivate.title",
    description: "console.reactivate.description",
    reason: "console.approve.reason",
    reasonRequired: "console.reactivate.reasonRequired",
    submit: "console.reactivate.submit",
    pending: "console.reactivate.pending",
    failed: "console.reactivate.failed",
  },
  markInternal: {
    title: "console.internal.markTitle",
    description: "console.internal.markDescription",
    reason: "console.approve.reason",
    reasonRequired: "console.internal.reasonRequired",
    submit: "console.internal.mark",
    pending: "console.saving",
    failed: "console.internal.failed",
  },
  unmarkInternal: {
    title: "console.internal.unmarkTitle",
    description: "console.internal.unmarkDescription",
    reason: "console.approve.reason",
    reasonRequired: "console.internal.reasonRequired",
    submit: "console.internal.unmark",
    pending: "console.saving",
    failed: "console.internal.failed",
  },
}

function reasonProblem(
  reason: string,
  required: MessageKey,
  t: Translate
): string | null {
  const trimmed = reason.trim()
  if (!trimmed) return t(required)
  if (characterCount(trimmed) > CONSOLE_REASON_MAX_CHARS)
    return t("console.approve.reasonTooLong", {
      max: CONSOLE_REASON_MAX_CHARS,
    })
  if (hasControlCharacter(trimmed)) return t("console.approve.reasonNotAllowed")
  return null
}

/**
 * A Console action on one shop. It asks why (kept in the Console's audit;
 * the owner reads it for a decline or a question) and, for a protected
 * action when the last code is more than 10 minutes old, a fresh code from
 * the authenticator app; the action is then sent again with the same key,
 * so it happens once however often it is sent.
 */
export function ShopActionDialog({
  kind,
  description,
  shop,
  open,
  onOpenChange,
  run,
}: {
  kind: ShopActionKind
  /** Replaces the action's usual description. */
  description?: MessageKey
  shop: ConsoleShop
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Sends the action; resolves once the server has answered. */
  run: (action: ConsoleTableAction) => Promise<void>
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) onOpenChange(false)
      }}
    >
      <DialogContent>
        {/* Mounted only while open, so each opening has its own key. */}
        {open ? (
          <ActionSteps
            words={{
              ...SHOP_ACTION_WORDS[kind],
              description: description ?? SHOP_ACTION_WORDS[kind].description,
            }}
            shop={shop}
            run={run}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function ActionSteps({
  words,
  shop,
  run,
  onClose,
}: {
  words: ShopActionWords
  shop: ConsoleShop
  run: (action: ConsoleTableAction) => Promise<void>
  onClose: () => void
}) {
  const t = useT()
  const id = useId().replace(/[^\w-]/g, "")
  const queryClient = useQueryClient()
  const [idempotencyKey] = useState(() => crypto.randomUUID())
  const [reason, setReason] = useState("")
  const [reasonError, setReasonError] = useState<string | null>(null)
  const [askCode, setAskCode] = useState(false)
  const [code, setCode] = useState("")
  const [codeError, setCodeError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const lock = useRef(false)
  const reasonRef = useRef<HTMLTextAreaElement>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current) return
    setFailure(null)
    const problem = reasonProblem(reason, words.reasonRequired, t)
    setReasonError(problem)
    if (problem) {
      reasonRef.current?.focus()
      return
    }
    if (askCode && !code.trim()) {
      setCodeError(t("settings.twoFactor.codeRequired"))
      return
    }
    // A shop is never deleted, so a 404 here means the session ended.
    // Close and reread: the frame then shows sign-in.
    function ended() {
      onClose()
      void queryClient.invalidateQueries({ queryKey: consoleKeys.shops })
      void queryClient.invalidateQueries({ queryKey: consoleKeys.me })
    }
    lock.current = true
    setPending(true)
    try {
      if (askCode) {
        try {
          await stepUpConsole(code)
          setCodeError(null)
        } catch (error) {
          if (consoleGone(error)) ended()
          else setCodeError(codeProblem(error, t))
          return
        }
      }
      await run({ reason: reason.trim(), idempotency_key: idempotencyKey })
    } catch (error) {
      if (needsStepUp(error)) {
        setAskCode(true)
        setCode("")
      } else if (consoleGone(error)) ended()
      else setFailure(error)
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-4"
    >
      <DialogHeader>
        <DialogTitle>{t(words.title, { name: shop.shop_name })}</DialogTitle>
        <DialogDescription>
          {t(words.description, {
            owner: ownerWithEmail(shop, "sentence"),
          })}
        </DialogDescription>
      </DialogHeader>
      <FieldGroup density="form">
        <Field data-invalid={reasonError ? true : undefined}>
          <FieldLabel htmlFor={`${id}-reason`}>{t(words.reason)}</FieldLabel>
          <Textarea
            ref={reasonRef}
            id={`${id}-reason`}
            value={reason}
            rows={3}
            autoFocus
            readOnly={pending || askCode}
            aria-invalid={reasonError ? true : undefined}
            aria-describedby={reasonError ? `${id}-reason-error` : undefined}
            onChange={(event) => {
              setReason(event.target.value)
              setReasonError(null)
            }}
          />
          <FieldError id={`${id}-reason-error`}>{reasonError}</FieldError>
        </Field>
        {askCode ? (
          <>
            <p className="text-sm text-muted-foreground">
              {t("console.stepUp.help")}
            </p>
            <CodeField
              id={`${id}-code`}
              value={code}
              onChange={(value) => {
                setCode(value)
                setCodeError(null)
              }}
              problem={codeError}
              allowRecovery
              disabled={pending}
            />
          </>
        ) : null}
      </FieldGroup>
      {failure ? <ErrorAlert error={failure} title={t(words.failed)} /> : null}
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={onClose}
        >
          {t("console.cancel")}
        </Button>
        <Button
          type="submit"
          variant={words.destructive ? "destructive" : "default"}
          disabled={pending}
          aria-busy={pending || undefined}
        >
          {pending ? (
            <>
              <Spinner data-icon="inline-start" aria-hidden="true" />
              {t(words.pending)}
            </>
          ) : (
            t(words.submit)
          )}
        </Button>
      </DialogFooter>
    </form>
  )
}

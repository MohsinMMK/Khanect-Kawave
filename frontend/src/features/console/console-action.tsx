import { useQueryClient } from "@tanstack/react-query"
import { useId, useRef, useState, type FormEvent, type ReactNode } from "react"

import type { IconSvgElement } from "@hugeicons/react"

import { ErrorAlert } from "@/components/query-state"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import { RecordFieldSection, RecordSections } from "@/components/record-profile"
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
  keyReused,
  needsStepUp,
  stepUpConsole,
  type ConsoleShop,
  type ConsoleTableAction,
} from "./console-api"
import { ownerWithEmail } from "./console-format"
import {
  SHOP_ACTION_WORDS,
  type ConsoleActionWords,
  type ShopActionKind,
} from "./shop-action-words"

/** Any control character but a line break, as `TableAction::parse` refuses. */
const CONTROL_CHARACTER = /(?!\n)\p{Cc}/u

function hasControlCharacter(value: string): boolean {
  return CONTROL_CHARACTER.test(value)
}

export type { ConsoleActionWords, ShopActionKind } from "./shop-action-words"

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
  fields,
  check,
  payload,
}: {
  kind: ShopActionKind
  /** Replaces the action's usual description. */
  description?: MessageKey
  shop: ConsoleShop
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Sends the action; resolves once the server has answered. */
  run: (action: ConsoleTableAction) => Promise<void>
  /** The action's own field above the reason, as `ConsoleActionDialog`. */
  fields?: (locked: boolean) => ReactNode
  check?: () => boolean
  /** What `fields` hold, as `ConsoleActionDialog`. */
  payload?: unknown
}) {
  const t = useT()
  const words = SHOP_ACTION_WORDS[kind]
  return (
    <ConsoleActionDialog
      words={words}
      title={t(words.title, { name: shop.shop_name })}
      description={t(description ?? words.description, {
        owner: ownerWithEmail(shop, "sentence"),
      })}
      open={open}
      onOpenChange={onOpenChange}
      run={run}
      fields={fields}
      check={check}
      payload={payload}
    />
  )
}

/**
 * Any Console action that asks why, with the same reason, fresh-code and
 * retry steps as the shop actions. `fields` adds the action's own choices
 * above the reason (read-only while sending or asking for a code); `check`
 * validates them and shows their errors, answering false to stop. `payload`
 * is what those fields hold: the same reason and payload resend with the same
 * key, and a change makes a new key.
 */
export function ConsoleActionDialog({
  words,
  title,
  description,
  open,
  onOpenChange,
  run,
  fields,
  check,
  payload,
}: {
  words: ConsoleActionWords
  title: string
  description: string
  open: boolean
  onOpenChange: (open: boolean) => void
  run: (action: ConsoleTableAction) => Promise<void>
  fields?: (locked: boolean) => ReactNode
  check?: () => boolean
  payload?: unknown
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
            words={words}
            title={title}
            description={description}
            run={run}
            fields={fields}
            check={check}
            payload={payload}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

/**
 * The steps every Console action shares, whichever frame shows them: the
 * reason, the fresh code when the server asks for one, and the retry that
 * reuses the same key. `controls` are the action's own fields, then the
 * reason and code rows; `reset` forgets everything (and the key) once a
 * closed frame has finished closing.
 */
function useConsoleAction({
  words,
  run,
  fields,
  check,
  payload,
  onClose,
}: {
  words: ConsoleActionWords
  run: (action: ConsoleTableAction) => Promise<void>
  fields?: (locked: boolean) => ReactNode
  check?: () => boolean
  payload?: unknown
  onClose: () => void
}) {
  const t = useT()
  const id = useId().replace(/[^\w-]/g, "")
  const queryClient = useQueryClient()
  // One key per reason and payload: a resend after a lost answer or a fresh
  // code reuses it, and a changed input is a new action with a new key.
  const attempt = useRef<{ key: string; fingerprint: string } | null>(null)
  const [reason, setReason] = useState("")
  const [reasonError, setReasonError] = useState<string | null>(null)
  const [askCode, setAskCode] = useState(false)
  const [code, setCode] = useState("")
  const [codeError, setCodeError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const lock = useRef(false)
  const reasonRef = useRef<HTMLTextAreaElement>(null)

  function reset() {
    attempt.current = null
    setReason("")
    setReasonError(null)
    setAskCode(false)
    setCode("")
    setCodeError(null)
    setFailure(null)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current) return
    setFailure(null)
    const fieldsReady = check ? check() : true
    const problem = reasonProblem(reason, words.reasonRequired, t)
    setReasonError(problem)
    if (!fieldsReady) return
    if (problem) {
      reasonRef.current?.focus()
      return
    }
    if (askCode && !code.trim()) {
      setCodeError(t("settings.twoFactor.codeRequired"))
      return
    }
    // A shop or person is never deleted, so a 404 here means the session
    // ended.
    // Close and reread: the frame then shows sign-in.
    function ended() {
      onClose()
      void queryClient.invalidateQueries({ queryKey: consoleKeys.shops })
      void queryClient.invalidateQueries({ queryKey: consoleKeys.me })
    }
    const trimmed = reason.trim()
    const fingerprint = JSON.stringify([trimmed, payload ?? null])
    if (attempt.current?.fingerprint !== fingerprint)
      attempt.current = { key: crypto.randomUUID(), fingerprint }
    const idempotencyKey = attempt.current.key
    lock.current = true
    setPending(true)
    try {
      if (askCode) {
        try {
          await stepUpConsole(code)
        } catch (error) {
          if (consoleGone(error)) ended()
          else setCodeError(codeProblem(error, t))
          return
        }
        // The code is spent: if the action itself then fails, the fields
        // open again and the next send needs no new code.
        setAskCode(false)
        setCode("")
        setCodeError(null)
      }
      await run({ reason: trimmed, idempotency_key: idempotencyKey })
    } catch (error) {
      if (needsStepUp(error)) {
        setAskCode(true)
        setCode("")
      } else if (consoleGone(error)) ended()
      else {
        // A reused key with a changed body ran nothing: the retry gets a new key.
        if (keyReused(error)) attempt.current = null
        setFailure(error)
      }
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  const controls = (
    <>
      {fields?.(pending || askCode)}
      <Field data-invalid={reasonError ? true : undefined}>
        <FieldLabel htmlFor={`${id}-reason`}>{t(words.reason)}</FieldLabel>
        <Textarea
          ref={reasonRef}
          id={`${id}-reason`}
          value={reason}
          rows={3}
          autoFocus={!fields}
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
    </>
  )
  const alert = failure ? (
    <ErrorAlert error={failure} title={t(words.failed)} />
  ) : null
  const submitButton = (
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
  )
  return {
    controls,
    alert,
    submitButton,
    submit,
    pending,
    reason,
    reset,
  }
}

function ActionSteps({
  words,
  title,
  description,
  run,
  fields,
  check,
  payload,
  onClose,
}: {
  words: ConsoleActionWords
  title: string
  description: string
  run: (action: ConsoleTableAction) => Promise<void>
  fields?: (locked: boolean) => ReactNode
  check?: () => boolean
  payload?: unknown
  onClose: () => void
}) {
  const t = useT()
  const action = useConsoleAction({
    words,
    run,
    fields,
    check,
    payload,
    onClose,
  })
  return (
    <form
      noValidate
      onSubmit={(event) => void action.submit(event)}
      className="contents"
    >
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="grid gap-4">
          <FieldGroup density="form">{action.controls}</FieldGroup>
          {action.alert}
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={action.pending}
          onClick={onClose}
        >
          {t("console.cancel")}
        </Button>
        {action.submitButton}
      </DialogFooter>
    </form>
  )
}

/**
 * A Console task that creates or changes something, in the shop app's add
 * sheet (`RecordAddSheet`): the action's own fields, the reason and, when
 * asked, a fresh code, with the one action in the footer band. Same steps
 * and key rules as `ConsoleActionDialog`, which stays for confirmations
 * that ask only why. `dirty` adds to the typed reason: closing with either
 * asks before discarding.
 */
export function ConsoleActionSheet({
  icon,
  words,
  title,
  description,
  open,
  onOpenChange,
  run,
  fields,
  check,
  payload,
  dirty = false,
}: {
  icon: IconSvgElement
  words: ConsoleActionWords
  title: string
  description: string
  open: boolean
  onOpenChange: (open: boolean) => void
  run: (action: ConsoleTableAction) => Promise<void>
  fields?: (locked: boolean) => ReactNode
  check?: () => boolean
  payload?: unknown
  dirty?: boolean
}) {
  const t = useT()
  const action = useConsoleAction({
    words,
    run,
    fields,
    check,
    payload,
    onClose: () => onOpenChange(false),
  })
  return (
    <RecordAddSheet
      icon={icon}
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      dirty={dirty || action.reason.trim() !== ""}
      pending={action.pending}
      onDiscard={action.reset}
      onCloseComplete={action.reset}
      form={{
        noValidate: true,
        onSubmit: (event) => void action.submit(event),
      }}
      footer={<RecordAddFooter>{action.submitButton}</RecordAddFooter>}
    >
      <RecordSections>
        <RecordFieldSection title={t("console.action.details")}>
          <FieldGroup density="form">{action.controls}</FieldGroup>
        </RecordFieldSection>
        {action.alert}
      </RecordSections>
    </RecordAddSheet>
  )
}

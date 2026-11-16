import { PinIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useId, useRef, useState, type FormEvent } from "react"
import { toast } from "@/lib/toast"

import { DatabaseStatusChip } from "@/components/database/database-cells"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { SectionTitle } from "@/components/workspace-heading"
import { errorMessage } from "@/features/settings/settings-model"
import { characterCount } from "@/lib/profile-api"

import {
  CONSOLE_NOTE_MAX_CHARS,
  addConsoleShopNote,
  consoleGone,
  consoleKeys,
  fetchConsoleShopNotes,
  pinConsoleShopNote,
  type ConsoleShopNote,
} from "./console-api"
import { useConsoleMay } from "./console-role"
import { formatConsoleDateTime, useConsoleWords } from "./console-format"
import { useConsoleEnded } from "./console-session"

/**
 * Private notes on a shop: only the Console reads them, they are never
 * deleted, and pinned ones stay on top. Adding one asks no reason and sends
 * no email.
 */
export function ShopNotes({ businessId }: { businessId: string }) {
  const { t } = useConsoleWords()
  const ended = useConsoleEnded()
  const notes = useQuery({
    queryKey: consoleKeys.notes(businessId),
    queryFn: ({ signal }) => fetchConsoleShopNotes(businessId, signal),
    retry: false,
  })
  const gone = consoleGone(notes.error)
  useEffect(() => {
    if (gone) ended()
  }, [ended, gone])
  const title = t("console.notes.title")
  const may = useConsoleMay()

  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-3">
      <SectionTitle size="sm" level={3}>
        {title}
      </SectionTitle>
      {may("shop.note") ? <AddNote businessId={businessId} /> : null}
      {notes.isPending ? (
        <LoadingBlock label={t("console.notes.loading")} />
      ) : notes.isError ? (
        <ErrorAlert
          error={notes.error}
          title={t("console.notes.loadFailed")}
          onRetry={() => void notes.refetch()}
          isRetrying={notes.isFetching}
        />
      ) : notes.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("console.notes.none")}
        </p>
      ) : (
        <ul className="flex min-w-0 flex-col divide-y divide-border text-sm">
          {notes.data.map((note) => (
            <NoteRow key={note.note_id} businessId={businessId} note={note} />
          ))}
        </ul>
      )}
    </section>
  )
}

function AddNote({ businessId }: { businessId: string }) {
  const { t } = useConsoleWords()
  const id = useId().replace(/[^\w-]/g, "")
  const queryClient = useQueryClient()
  const ended = useConsoleEnded()
  const [body, setBody] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  // One key per note text, so a resend after a lost answer adds it once.
  const attempt = useRef<{ key: string; fingerprint: string } | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const trimmed = body.trim()
    const wrong = !trimmed
      ? t("console.notes.required")
      : characterCount(trimmed) > CONSOLE_NOTE_MAX_CHARS
        ? t("console.notes.tooLong", { max: CONSOLE_NOTE_MAX_CHARS })
        : null
    setProblem(wrong)
    if (wrong) {
      field.current?.focus()
      return
    }
    // The same note resends with the same key; an edited note is a new one.
    if (attempt.current?.fingerprint !== trimmed)
      attempt.current = { key: crypto.randomUUID(), fingerprint: trimmed }
    setPending(true)
    try {
      await addConsoleShopNote(businessId, trimmed, attempt.current.key)
      attempt.current = null
      setBody("")
      await queryClient.invalidateQueries({
        queryKey: consoleKeys.notes(businessId),
      })
    } catch (error) {
      if (consoleGone(error)) ended()
      else
        toast.error(t("console.notes.addFailed"), {
          description: errorMessage(error),
        })
    } finally {
      setPending(false)
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-2"
    >
      <Field data-invalid={problem ? true : undefined}>
        <FieldLabel htmlFor={`${id}-note`}>{t("console.notes.new")}</FieldLabel>
        <Textarea
          ref={field}
          id={`${id}-note`}
          value={body}
          rows={3}
          readOnly={pending}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${id}-note-error` : undefined}
          onChange={(event) => {
            setBody(event.target.value)
            setProblem(null)
          }}
        />
        <FieldError id={`${id}-note-error`}>{problem}</FieldError>
      </Field>
      <div>
        <Button
          type="submit"
          variant="outline"
          disabled={pending}
          aria-busy={pending || undefined}
        >
          {pending ? (
            <>
              <Spinner data-icon="inline-start" aria-hidden="true" />
              {t("console.notes.adding")}
            </>
          ) : (
            t("console.notes.add")
          )}
        </Button>
      </div>
    </form>
  )
}

function NoteRow({
  businessId,
  note,
}: {
  businessId: string
  note: ConsoleShopNote
}) {
  const words = useConsoleWords()
  const { t, language } = words
  const queryClient = useQueryClient()
  const ended = useConsoleEnded()
  const [pending, setPending] = useState(false)
  const mayPin = useConsoleMay()("shop.note_pin")

  async function togglePin() {
    if (pending) return
    setPending(true)
    try {
      await pinConsoleShopNote(
        businessId,
        note.note_id,
        !note.pinned,
        crypto.randomUUID()
      )
      await queryClient.invalidateQueries({
        queryKey: consoleKeys.notes(businessId),
      })
    } catch (error) {
      if (consoleGone(error)) ended()
      else
        toast.error(t("console.notes.pinFailed"), {
          description: errorMessage(error),
        })
    } finally {
      setPending(false)
    }
  }

  return (
    <li className="flex min-w-0 items-start gap-2 py-2">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="min-w-0 break-words whitespace-pre-wrap text-foreground">
          {note.body}
        </p>
        <span className="flex min-w-0 flex-wrap items-center gap-2 text-muted-foreground">
          {note.pinned ? (
            <DatabaseStatusChip tone="primary">
              {t("console.notes.pinned")}
            </DatabaseStatusChip>
          ) : null}
          <bdi className="min-w-0 break-words">
            {t("console.notes.byOn", {
              author: note.author_name,
              date: formatConsoleDateTime(note.created_at, language),
            })}
          </bdi>
        </span>
      </div>
      {mayPin ? (
        <Button
          type="button"
          variant="ghost"
          disabled={pending}
          aria-pressed={note.pinned}
          onClick={() => void togglePin()}
        >
          <HugeiconsIcon
            icon={PinIcon}
            data-icon="inline-start"
            aria-hidden="true"
          />
          {t(note.pinned ? "console.notes.unpin" : "console.notes.pin")}
        </Button>
      ) : null}
    </li>
  )
}

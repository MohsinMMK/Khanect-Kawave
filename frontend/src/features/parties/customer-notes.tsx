import { useState, type FormEvent } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import { Delete02Icon } from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { DatePickerField } from "@/components/date-picker-field"
import { errorMessage } from "@/components/form-utils"
import { QueryGate } from "@/components/query-state"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { RecordPanel } from "@/components/ui/record-panel"
import { Textarea } from "@/components/ui/textarea"
import { SectionTitle } from "@/components/workspace-heading"
import { formatBusinessDate } from "@/features/invoices/invoice-register"
import { createPartyNote, removePartyNote, setPartyNoteDone } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { formatPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import type { Party, PartyNote } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import {
  followUpState,
  openFollowUps,
  qatarToday,
  usePartyNotes,
} from "./party-notes"

const MAX_NOTE_CHARS = 2000

export function FollowUpBadge({
  note,
  today,
}: {
  note: Pick<PartyNote, "follow_up_on" | "done_at">
  today: string
}) {
  const state = followUpState(note, today)
  const date = formatBusinessDate(note.follow_up_on)
  switch (state) {
    case "overdue":
      return <Badge variant="destructive">Overdue · {date}</Badge>
    case "today":
      return <Badge variant="warning">Due today</Badge>
    case "upcoming":
      return <Badge variant="outline">Due {date}</Badge>
    case "done":
      return <Badge variant="secondary">Done · {date}</Badge>
    default:
      return null
  }
}

/**
 * Staff notes about a customer: the general note from the profile, a short
 * composer with an optional follow-up date, open follow-ups soonest first,
 * then every other note newest first. Notes never change the books.
 */
export function CustomerNotes({ party }: { party: Party }) {
  const { user } = useAuth()
  const canWrite = can(user, "party_write")
  const notes = usePartyNotes(party.id)
  const today = qatarToday()
  const rows = notes.data?.rows ?? []
  const open = openFollowUps(rows)
  const openIds = new Set(open.map((note) => note.id))
  const others = rows.filter((note) => !openIds.has(note.id))
  const canRemove = (note: PartyNote) =>
    canWrite && (note.created_by_user_id === user?.id || user?.role === "owner")

  return (
    <div className="flex min-w-0 flex-col gap-5">
      {party.notes ? (
        <RecordPanel
          variant="muted"
          padding="sm"
          spacing="xs"
          className="flex flex-col"
        >
          <SectionTitle size="sm" level={3}>
            General note
          </SectionTitle>
          <p
            dir="auto"
            className="text-sm whitespace-pre-wrap text-foreground/80"
          >
            {party.notes}
          </p>
          {canWrite ? (
            <p className="text-xs text-foreground/65">
              Change it with Edit details.
            </p>
          ) : null}
        </RecordPanel>
      ) : null}

      {canWrite ? <NoteComposer partyId={party.id} today={today} /> : null}

      <QueryGate
        isPending={notes.isPending}
        error={notes.error}
        onRetry={() => void notes.refetch()}
        isRetrying={notes.isFetching}
        recovery="Notes could not be loaded. Check the connection and try again."
      >
        {open.length ? (
          <section
            aria-label="Follow-ups"
            className="flex min-w-0 flex-col gap-2"
          >
            <SectionTitle size="sm" level={3}>
              Follow-ups
            </SectionTitle>
            <RecordPanel render={<ul />} divided>
              {open.map((note) => (
                <NoteRow
                  key={note.id}
                  note={note}
                  partyId={party.id}
                  today={today}
                  canWrite={canWrite}
                  canRemove={canRemove(note)}
                />
              ))}
            </RecordPanel>
          </section>
        ) : null}
        <section aria-label="Notes" className="flex min-w-0 flex-col gap-2">
          <SectionTitle size="sm" level={3}>
            {open.length ? "Other notes" : "Notes"}
          </SectionTitle>
          {others.length ? (
            <RecordPanel render={<ul />} divided>
              {others.map((note) => (
                <NoteRow
                  key={note.id}
                  note={note}
                  partyId={party.id}
                  today={today}
                  canWrite={canWrite}
                  canRemove={canRemove(note)}
                />
              ))}
            </RecordPanel>
          ) : (
            <Empty variant="compact">
              <EmptyHeader>
                <EmptyDescription>
                  {open.length
                    ? "No other notes."
                    : canWrite
                      ? "No notes yet. Notes and follow-up dates you add show here for everyone on the team."
                      : "No notes yet."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </section>
      </QueryGate>
    </div>
  )
}

function NoteComposer({ partyId, today }: { partyId: string; today: string }) {
  const queryClient = useQueryClient()
  const [body, setBody] = useState("")
  const [followUpOn, setFollowUpOn] = useState("")
  const [error, setError] = useState<string | null>(null)
  const create = useMutation({
    mutationFn: () =>
      createPartyNote(partyId, {
        body: body.trim(),
        follow_up_on: followUpOn || null,
      }),
    onSuccess: async () => {
      setBody("")
      setFollowUpOn("")
      setError(null)
      toast.success(followUpOn ? "Note and follow-up added." : "Note added.")
      await queryClient.invalidateQueries({
        queryKey: keys.partyNotes(partyId),
      })
    },
    onError: (failure) => setError(errorMessage(failure)),
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!body.trim()) {
      setError("Write a note first.")
      return
    }
    setError(null)
    create.mutate()
  }

  return (
    <form
      aria-label="Add a note"
      onSubmit={submit}
      noValidate
      className="flex min-w-0 flex-col gap-3"
    >
      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor="customer-note-body">New note</FieldLabel>
        <Textarea
          id="customer-note-body"
          rows={3}
          dir="auto"
          maxLength={MAX_NOTE_CHARS}
          value={body}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "customer-note-error" : undefined}
          placeholder="What was agreed, what to remember, what to do next"
          onChange={(event) => {
            setBody(event.target.value)
            if (error) setError(null)
          }}
        />
        {error ? (
          <FieldError id="customer-note-error">{error}</FieldError>
        ) : null}
      </Field>
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-end gap-3">
          <DatePickerField
            id="customer-note-follow-up"
            label="Follow up on"
            className="min-w-0 flex-1 basis-48"
            value={followUpOn}
            onChange={setFollowUpOn}
            minDate={today}
            placeholder="No follow-up"
            aria-describedby="customer-note-follow-up-help"
          />
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? "Adding…" : "Add note"}
          </Button>
        </div>
        <FieldDescription id="customer-note-follow-up-help">
          Optional. The note shows as due on that day.
        </FieldDescription>
      </div>
    </form>
  )
}

function NoteRow({
  note,
  partyId,
  today,
  canWrite,
  canRemove,
}: {
  note: PartyNote
  partyId: string
  today: string
  canWrite: boolean
  canRemove: boolean
}) {
  const queryClient = useQueryClient()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: keys.partyNotes(partyId) })
  const toggle = useMutation({
    mutationFn: (done: boolean) => setPartyNoteDone(partyId, note.id, done),
    onSuccess: async (_saved, done) => {
      toast.success(done ? "Follow-up done." : "Follow-up open again.")
      await refresh()
    },
    onError: (failure) => toast.error(errorMessage(failure)),
  })
  const remove = useMutation({
    mutationFn: () => removePartyNote(partyId, note.id),
    onSuccess: async () => {
      setConfirmOpen(false)
      toast.success("Note removed.")
      await refresh()
    },
  })
  const done = Boolean(note.done_at)
  const summary =
    note.body.length > 40 ? `${note.body.slice(0, 40)}…` : note.body

  return (
    <li className="flex min-w-0 items-start gap-3 px-4 py-3 text-sm">
      {note.follow_up_on && canWrite ? (
        <Checkbox
          className="mt-0.5"
          checked={done}
          disabled={toggle.isPending}
          aria-label={done ? `Open again: ${summary}` : `Mark done: ${summary}`}
          onCheckedChange={(checked) => toggle.mutate(checked)}
        />
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p
          dir="auto"
          className={
            done
              ? "break-words whitespace-pre-wrap text-foreground/60"
              : "break-words whitespace-pre-wrap"
          }
        >
          {note.body}
        </p>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-foreground/65">
          <FollowUpBadge note={note} today={today} />
          <span>
            <bdi>{note.created_by_name}</bdi> ·{" "}
            {formatPostedOn(note.created_at)}
            {done && note.done_by_name ? (
              <>
                {" "}
                · Done by <bdi>{note.done_by_name}</bdi>
              </>
            ) : null}
          </span>
        </div>
      </div>
      {canRemove ? (
        <AlertDialog
          open={confirmOpen}
          onOpenChange={(next) => {
            if (remove.isPending) return
            setConfirmOpen(next)
            if (!next) remove.reset()
          }}
        >
          <AlertDialogTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remove note: ${summary}`}
              />
            }
          >
            <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remove this note?</AlertDialogTitle>
              <AlertDialogDescription>
                The note leaves this customer's notes for everyone on the team.
              </AlertDialogDescription>
            </AlertDialogHeader>
            {remove.error ? (
              <p role="alert" className="text-sm text-destructive">
                {errorMessage(remove.error)}
              </p>
            ) : null}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={remove.isPending}>
                Keep note
              </AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                disabled={remove.isPending}
                onClick={() => remove.mutate()}
              >
                {remove.isPending ? "Removing…" : "Remove note"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </li>
  )
}

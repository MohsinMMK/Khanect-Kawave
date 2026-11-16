import { useId, useRef, useState, type FormEvent } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Add01Icon,
  Delete02Icon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons"
import { toast } from "@/lib/toast"

import { CompactEmpty } from "@/components/compact-empty"
import { DatePickerField } from "@/components/date-picker-field"
import { InlineField } from "@/components/inline-field"
import {
  RecordRows,
  RecordOpenRow,
  RecordSections,
} from "@/components/record-profile"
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
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
} from "@/components/ui/empty"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { RecordPanel } from "@/components/ui/record-panel"
import { Textarea } from "@/components/ui/textarea"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { SectionTitle } from "@/components/workspace-heading"
import { formatBusinessDate, shopToday } from "@/lib/shop-time"
import {
  createPartyNote,
  editPartyNote,
  removePartyNote,
  setPartyNoteDone,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { formatPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import type { Party, PartyNote } from "@/lib/types"
import { newIdempotencyKey } from "@/lib/idempotency"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { followUpState, openFollowUps, usePartyNotes } from "./party-notes"

const MAX_NOTE_CHARS = 2000

function FollowUpBadge({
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
 * Staff notes about a customer or supplier: open follow-ups soonest first,
 * then every other note newest first. The + beside the first heading (or
 * Add note in the empty state) opens a short form with an optional
 * follow-up date. A saved note's text and follow-up date are open fields
 * that save on leave or choice, as on every saved record (owner decision,
 * 21 Oct 2026); its menu deletes it. Notes never change
 * the books. An archived record shows its notes read-only.
 */
export function PartyNotes({ party }: { party: Party }) {
  const { user } = useAuth()
  const [adding, setAdding] = useState(false)
  // An archived customer or supplier keeps its notes read-only.
  const canWrite = can(user, "party_write") && party.is_active
  const notes = usePartyNotes(party.id)
  const today = shopToday()
  const rows = notes.data?.rows ?? []
  const open = openFollowUps(rows)
  const openIds = new Set(open.map((note) => note.id))
  const others = rows.filter((note) => !openIds.has(note.id))
  const canChange = (note: PartyNote) =>
    canWrite && (note.created_by_user_id === user?.id || user?.role === "owner")

  return (
    <RecordSections>
      {canWrite && adding ? (
        <AddNote
          partyId={party.id}
          today={today}
          onDone={() => setAdding(false)}
        />
      ) : null}

      <QueryGate
        isPending={notes.isPending}
        error={notes.error}
        onRetry={() => void notes.refetch()}
        isRetrying={notes.isFetching}
        recovery="Notes could not be loaded. Check the connection and try again."
      >
        {rows.length === 0 ? (
          adding ? null : (
            <Empty variant="panel">
              <EmptyHeader>
                <EmptyDescription>
                  {canWrite
                    ? "No notes yet. Notes and follow-up dates you add show here for everyone on the team."
                    : "No notes yet."}
                </EmptyDescription>
              </EmptyHeader>
              {canWrite ? (
                <EmptyContent>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setAdding(true)}
                  >
                    <HugeiconsIcon
                      icon={Add01Icon}
                      data-icon="inline-start"
                      aria-hidden="true"
                    />
                    Add note
                  </Button>
                </EmptyContent>
              ) : null}
            </Empty>
          )
        ) : null}
        {open.length ? (
          <section
            aria-label="Follow-ups"
            className="flex min-w-0 flex-col gap-2"
          >
            <NotesHeading
              title="Follow-ups"
              onAdd={canWrite && !adding ? () => setAdding(true) : undefined}
            />
            <RecordPanel render={<ul />} divided>
              {open.map((note) => (
                <NoteRow
                  key={note.id}
                  note={note}
                  partyId={party.id}
                  today={today}
                  canWrite={canWrite}
                  canChange={canChange(note)}
                />
              ))}
            </RecordPanel>
          </section>
        ) : null}
        {rows.length === 0 ? null : (
          <section aria-label="Notes" className="flex min-w-0 flex-col gap-2">
            <NotesHeading
              title={open.length ? "Other notes" : "Notes"}
              onAdd={
                canWrite && !adding && !open.length
                  ? () => setAdding(true)
                  : undefined
              }
            />
            {others.length ? (
              <RecordPanel render={<ul />} divided>
                {others.map((note) => (
                  <NoteRow
                    key={note.id}
                    note={note}
                    partyId={party.id}
                    today={today}
                    canWrite={canWrite}
                    canChange={canChange(note)}
                  />
                ))}
              </RecordPanel>
            ) : (
              <CompactEmpty>No other notes.</CompactEmpty>
            )}
          </section>
        )}
      </QueryGate>
    </RecordSections>
  )
}

/** A notes section heading; the first one carries the + for a new note. */
function NotesHeading({ title, onAdd }: { title: string; onAdd?: () => void }) {
  return (
    <div className="flex min-h-8 min-w-0 items-center justify-between gap-2">
      <SectionTitle size="sm" level={3}>
        {title}
      </SectionTitle>
      {onAdd ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="New note"
                onClick={onAdd}
              />
            }
          >
            <HugeiconsIcon icon={Add01Icon} aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent>New note</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  )
}

function AddNote({
  partyId,
  today,
  onDone,
}: {
  partyId: string
  today: string
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  // One key per note: a retry of the same text and date reuses it, so a lost
  // reply never adds the note twice; any change makes a new note attempt.
  const attempt = useRef<{
    key: string
    body: string
    follow_up_on: string | null
  } | null>(null)
  const create = useMutation({
    mutationFn: (note: { body: string; follow_up_on: string | null }) => {
      const last = attempt.current
      if (
        !last ||
        last.body !== note.body ||
        last.follow_up_on !== note.follow_up_on
      ) {
        attempt.current = { ...note, key: newIdempotencyKey("party-note") }
      }
      return createPartyNote(partyId, {
        ...note,
        idempotency_key: attempt.current!.key,
      })
    },
    onSuccess: async (_saved, note) => {
      attempt.current = null
      toast.success(
        note.follow_up_on ? "Note and follow-up added." : "Note added."
      )
      onDone()
      await queryClient.invalidateQueries({
        queryKey: keys.partyNotes(partyId),
      })
    },
  })
  return (
    <NoteForm
      label="New note"
      submitLabel="Add note"
      pendingLabel="Adding…"
      today={today}
      pending={create.isPending}
      failure={create.error}
      onSubmit={(note) => create.mutate(note)}
      onCancel={onDone}
    />
  )
}

/** The new note's text and optional follow-up date. */
function NoteForm({
  label,
  submitLabel,
  pendingLabel,
  today,
  pending,
  failure,
  onSubmit,
  onCancel,
}: {
  label: string
  submitLabel: string
  pendingLabel: string
  today: string
  pending: boolean
  failure: unknown
  onSubmit: (note: { body: string; follow_up_on: string | null }) => void
  onCancel: () => void
}) {
  const id = useId()
  const [body, setBody] = useState("")
  const [followUpOn, setFollowUpOn] = useState("")
  const [error, setError] = useState<string | null>(null)
  const shownError = error ?? (failure ? errorMessage(failure) : null)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!body.trim()) {
      setError("Write a note first.")
      return
    }
    setError(null)
    onSubmit({ body: body.trim(), follow_up_on: followUpOn || null })
  }

  return (
    <form
      aria-label={label}
      onSubmit={submit}
      noValidate
      className="flex min-w-0 flex-col gap-3"
      onKeyDown={(event) => {
        // Escape anywhere in the note (its text, the follow-up date, its
        // buttons) stays here, so it never closes the side peek and loses
        // the note, saved or not. The date's calendar sits outside the form
        // on the page and handles its own Escape, as does a button whose
        // popup is still open (it listens on the document).
        const target = event.target as HTMLElement
        if (
          event.key === "Escape" &&
          event.currentTarget.contains(target) &&
          !target.closest('[aria-expanded="true"]')
        )
          event.stopPropagation()
      }}
    >
      <Field data-invalid={shownError ? true : undefined}>
        <FieldLabel htmlFor={`${id}-body`}>{label}</FieldLabel>
        <Textarea
          id={`${id}-body`}
          rows={3}
          dir="auto"
          autoFocus
          maxLength={MAX_NOTE_CHARS}
          value={body}
          aria-invalid={shownError ? true : undefined}
          aria-describedby={shownError ? `${id}-error` : undefined}
          placeholder="What was agreed, what to remember, what to do next"
          onChange={(event) => {
            setBody(event.target.value)
            if (error) setError(null)
          }}
          onKeyDown={(event) => {
            // Escape drops the draft, but never while it is being saved.
            if (event.key === "Escape" && !pending) onCancel()
          }}
        />
        {shownError ? (
          <FieldError id={`${id}-error`}>{shownError}</FieldError>
        ) : null}
      </Field>
      <div className="flex min-w-0 flex-col gap-2">
        <DatePickerField
          id={`${id}-follow-up`}
          label="Follow up on"
          className="min-w-0"
          value={followUpOn}
          onChange={setFollowUpOn}
          minDate={today}
          placeholder="No follow-up"
          aria-describedby={`${id}-follow-up-help`}
        />
        <FieldDescription id={`${id}-follow-up-help`}>
          Optional. The note shows as due on that day.
        </FieldDescription>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          disabled={pending}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? pendingLabel : submitLabel}
        </Button>
      </div>
    </form>
  )
}

function NoteRow({
  note,
  partyId,
  today,
  canWrite,
  canChange,
}: {
  note: PartyNote
  partyId: string
  today: string
  canWrite: boolean
  canChange: boolean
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
  const moveFollowUp = useMutation({
    mutationFn: (followUpOn: string | null) =>
      editPartyNote(partyId, note.id, {
        body: note.body,
        follow_up_on: followUpOn,
      }),
    onSuccess: async (_saved, followUpOn) => {
      toast.success(followUpOn ? "Follow-up date saved." : "Follow-up removed.")
      await refresh()
    },
    onError: (failure) => toast.error(errorMessage(failure)),
  })
  const remove = useMutation({
    mutationFn: () => removePartyNote(partyId, note.id),
    onSuccess: async () => {
      setConfirmOpen(false)
      toast.success("Note deleted.")
      await refresh()
    },
  })
  const done = Boolean(note.done_at)
  const summary =
    note.body.length > 40 ? `${note.body.slice(0, 40)}…` : note.body

  return (
    <li
      role="group"
      aria-label={summary}
      className="flex min-w-0 items-start gap-3 px-4 py-3 text-sm"
    >
      {note.follow_up_on && canWrite ? (
        <Checkbox
          className="mt-0.5"
          checked={done}
          disabled={toggle.isPending}
          aria-label={done ? `Open again: ${summary}` : `Mark done: ${summary}`}
          onCheckedChange={(checked) => toggle.mutate(checked)}
        />
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {canChange ? (
          <div className="@container/record min-w-0 pb-1">
            <RecordRows>
              <InlineField
                label="Note"
                value={note.body}
                editor={{ kind: "multiline", maxLength: MAX_NOTE_CHARS }}
                canEdit
                validate={(value) =>
                  value.trim() ? undefined : "Write a note first."
                }
                onSave={async (body) => {
                  await editPartyNote(partyId, note.id, {
                    body: body.trim(),
                    follow_up_on: note.follow_up_on,
                  })
                  await refresh()
                }}
              />
              <RecordOpenRow label="Follow up on" half>
                <DatePickerField
                  id={`${note.id}-follow-up`}
                  label="Follow up on"
                  labelHidden
                  value={note.follow_up_on ?? ""}
                  disabled={moveFollowUp.isPending}
                  minDate={
                    note.follow_up_on && note.follow_up_on < today
                      ? undefined
                      : today
                  }
                  placeholder="No follow-up"
                  onChange={(next) => {
                    if (next !== (note.follow_up_on ?? ""))
                      moveFollowUp.mutate(next || null)
                  }}
                />
              </RecordOpenRow>
            </RecordRows>
          </div>
        ) : (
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
        )}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-foreground/65">
          <FollowUpBadge note={note} today={today} />
          <span>
            <bdi>{note.created_by_name}</bdi> ·{" "}
            {formatPostedOn(note.created_at)}
            {note.edited_at ? " · Edited" : null}
            {done && note.done_by_name ? (
              <>
                {" "}
                · Done by <bdi>{note.done_by_name}</bdi>
              </>
            ) : null}
          </span>
        </div>
      </div>
      {canChange ? (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="-me-2"
                  aria-label={`Note actions: ${summary}`}
                />
              }
            >
              <HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => setConfirmOpen(true)}
                >
                  <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <AlertDialog
            open={confirmOpen}
            onOpenChange={(next) => {
              if (remove.isPending) return
              setConfirmOpen(next)
              if (!next) remove.reset()
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete this note?</AlertDialogTitle>
                <AlertDialogDescription>
                  The note is removed for everyone on the team.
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
                  {remove.isPending ? "Deleting…" : "Delete note"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      ) : null}
    </li>
  )
}

import { useId, useState, type FormEvent } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { CompactEmpty } from "@/components/compact-empty"
import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import { QueryGate } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { RecordPanel } from "@/components/ui/record-panel"
import { Textarea } from "@/components/ui/textarea"
import { SectionTitle } from "@/components/workspace-heading"
import {
  addHandoverNote,
  fetchDayLists,
  saveDayList,
  tickDayTask,
} from "@/lib/api"
import { newIdempotencyKey } from "@/lib/idempotency"
import { formatPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import { formatShopTime } from "@/lib/shop-time"
import { toast } from "@/lib/toast"
import type { DayLists as DayListsData, DayTask } from "@/lib/types"
import { useBusinessMutation } from "@/lib/use-business-mutation"

type ListName = DayTask["list"]

const LISTS: readonly { list: ListName; title: string; empty: string }[] = [
  {
    list: "opening",
    title: "Opening",
    empty: "What the team does before the shop opens.",
  },
  {
    list: "closing",
    title: "Closing",
    empty: "What the team does before the shop closes.",
  },
]

/**
 * The Till's Day tab: the opening and closing lists, which start unticked
 * every business day, and the notes one shift leaves the next. Owners and
 * managers set the lists.
 */
export function DayLists({ canEdit }: { canEdit: boolean }) {
  const queryClient = useQueryClient()
  const day = useQuery({ queryKey: keys.dayLists, queryFn: fetchDayLists })
  // `opened` gives every opening a fresh draft; the list outlives the close
  // so the sheet can slide away.
  const [editing, setEditing] = useState<{
    list: ListName
    open: boolean
    opened: number
  }>({ list: "opening", open: false, opened: 0 })
  const keep = (next: DayListsData) =>
    queryClient.setQueryData(keys.dayLists, next)
  // A tick shows at once and comes back off if it did not save.
  const tick = useBusinessMutation({
    mutationFn: ({ task, ticked }: { task: DayTask; ticked: boolean }) =>
      tickDayTask(task.id, {
        ticked,
        business_date: day.data?.business_date ?? "",
      }),
    onSuccess: keep,
    onError: (error) => {
      toast.error(errorMessage(error))
      void day.refetch()
    },
  })
  const ticking = tick.isPending ? tick.variables : undefined

  return (
    <QueryGate
      isPending={day.isPending}
      error={day.data ? null : day.error}
      onRetry={() => void day.refetch()}
      isRetrying={day.isFetching}
      errorTitle="Could not load the lists"
    >
      {day.data ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {LISTS.map(({ list, title, empty }) => {
            const tasks = day.data.tasks.filter((task) => task.list === list)
            const isTicked = (task: DayTask) =>
              ticking?.task.id === task.id
                ? ticking.ticked
                : Boolean(task.ticked_at)
            return (
              <RecordPanel
                key={list}
                render={<section aria-label={title} />}
                variant="muted"
                padding="roomy"
                spacing="default"
                className="flex flex-col"
              >
                <div className="flex items-center justify-between gap-3">
                  <SectionTitle level={2} size="sm">
                    {tasks.length
                      ? `${title} · ${tasks.filter(isTicked).length} of ${tasks.length}`
                      : title}
                  </SectionTitle>
                  {canEdit ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setEditing((now) => ({
                          list,
                          open: true,
                          opened: now.opened + 1,
                        }))
                      }
                    >
                      {tasks.length ? "Edit list" : "Add tasks"}
                    </Button>
                  ) : null}
                </div>
                {tasks.length ? (
                  <ul className="flex flex-col gap-3 text-sm">
                    {tasks.map((task) => (
                      <li key={task.id}>
                        <label className="flex cursor-pointer items-start gap-2">
                          <Checkbox
                            className="mt-0.5"
                            checked={isTicked(task)}
                            disabled={tick.isPending}
                            onCheckedChange={(ticked) =>
                              tick.mutate({ task, ticked })
                            }
                          />
                          <span className="flex min-w-0 flex-col">
                            <bdi className="break-words">{task.label}</bdi>
                            {isTicked(task) && task.ticked_at ? (
                              <span className="text-muted-foreground">
                                <bdi>{task.ticked_by_name}</bdi> ·{" "}
                                {formatShopTime(new Date(task.ticked_at))}
                              </span>
                            ) : null}
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">{empty}</p>
                )}
              </RecordPanel>
            )
          })}
          <HandoverNotes notes={day.data.notes} onSaved={keep} />
          <EditListSheet
            key={editing.opened}
            open={editing.open}
            list={editing.list}
            tasks={day.data.tasks.filter((task) => task.list === editing.list)}
            onSaved={keep}
            onClose={() => setEditing((now) => ({ ...now, open: false }))}
          />
        </div>
      ) : null}
    </QueryGate>
  )
}

/** One task on each line, in order. */
function EditListSheet({
  open,
  list,
  tasks,
  onSaved,
  onClose,
}: {
  open: boolean
  list: ListName
  tasks: readonly DayTask[]
  onSaved: (next: DayListsData) => void
  onClose: () => void
}) {
  const formId = useId()
  const fieldId = useId()
  const [saved] = useState(() => tasks.map((task) => task.label).join("\n"))
  const [draft, setDraft] = useState(saved)
  const save = useBusinessMutation({
    mutationFn: (text: string) => saveDayList(list, text.split("\n")),
    onSuccess: (next) => {
      onSaved(next)
      onClose()
      toast.success("List saved.")
    },
  })
  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={list === "closing" ? "Closing list" : "Opening list"}
      contentSizing="content"
      dirty={draft !== saved}
      pending={save.isPending}
      footer={
        <Button type="submit" form={formId} loading={save.isPending}>
          Save list
        </Button>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault()
          save.mutate(draft)
        }}
      >
        <Field data-invalid={Boolean(save.error) || undefined}>
          <FieldLabel htmlFor={fieldId}>Tasks, one on each line</FieldLabel>
          <Textarea
            id={fieldId}
            rows={10}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          {save.error ? (
            <FieldError>{errorMessage(save.error)}</FieldError>
          ) : null}
        </Field>
      </form>
    </FormSheet>
  )
}

/** What one shift tells the next, newest first. */
function HandoverNotes({
  notes,
  onSaved,
}: {
  notes: DayListsData["notes"]
  onSaved: (next: DayListsData) => void
}) {
  const fieldId = useId()
  const [draft, setDraft] = useState("")
  const [noteId, setNoteId] = useState(() => newIdempotencyKey("hn"))
  const save = useBusinessMutation({
    mutationFn: addHandoverNote,
    onSuccess: (next) => {
      onSaved(next)
      setDraft("")
      setNoteId(newIdempotencyKey("hn"))
    },
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (draft.trim()) save.mutate({ id: noteId, note: draft })
  }
  return (
    <RecordPanel
      render={<section aria-label="Handover notes" />}
      variant="muted"
      padding="roomy"
      spacing="default"
      className="flex flex-col lg:col-span-2"
    >
      <SectionTitle level={2} size="sm">
        Handover notes
      </SectionTitle>
      <form onSubmit={submit} className="flex flex-col items-start gap-2">
        <Field>
          <FieldLabel htmlFor={fieldId} className="sr-only">
            New handover note
          </FieldLabel>
          <Textarea
            id={fieldId}
            rows={2}
            maxLength={2000}
            placeholder="What should the next shift know?"
            value={draft}
            readOnly={save.isPending}
            onChange={(event) => {
              setDraft(event.target.value)
              // Changed words are another note.
              if (save.isError) {
                save.reset()
                setNoteId(newIdempotencyKey("hn"))
              }
            }}
          />
          {save.error ? (
            <FieldError>{errorMessage(save.error)}</FieldError>
          ) : null}
        </Field>
        <Button
          type="submit"
          size="sm"
          disabled={!draft.trim()}
          loading={save.isPending}
        >
          Add note
        </Button>
      </form>
      {notes.length ? (
        <ul className="flex flex-col gap-3 text-sm">
          {notes.map((note) => (
            <li key={note.id} className="flex min-w-0 flex-col">
              <bdi className="break-words whitespace-pre-wrap">{note.note}</bdi>
              <span className="text-muted-foreground">
                <bdi>{note.written_by_name}</bdi> ·{" "}
                {formatPostedOn(note.written_at)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <CompactEmpty>No notes yet.</CompactEmpty>
      )}
    </RecordPanel>
  )
}

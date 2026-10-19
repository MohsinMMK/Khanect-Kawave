import { useBusinessAction } from "@/lib/use-business-action"
import { useEffect, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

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
import { QueryGate } from "@/components/query-state"
import { SectionTitle } from "@/components/workspace-heading"
import { RecordsTable } from "@/components/records-table"
import { StatusDot } from "@/components/register-cells"
import { staffLabel } from "@/lib/staff-labels"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { errorMessage, requiredTrimmed } from "@/components/form-utils"
import {
  closePeriod,
  createPeriod,
  fetchPeriods,
  reopenPeriod,
} from "@/lib/api"
import { keys } from "@/lib/query-keys"

import { suggestedPeriod } from "./suggested-period"

export function PeriodsPanel({
  initialCreating = false,
  onBusyChange,
}: {
  initialCreating?: boolean
  onBusyChange?: (busy: boolean) => void
} = {}) {
  const businessAction = useBusinessAction()

  const queryClient = useQueryClient()
  const periods = useQuery({ queryKey: keys.periods, queryFn: fetchPeriods })
  const [creating, setCreating] = useState(initialCreating)
  // Untouched fields show the suggested year; typing replaces it.
  const [nameInput, setName] = useState<string | null>(null)
  const [startInput, setStart] = useState<string | null>(null)
  const [endInput, setEnd] = useState<string | null>(null)
  const suggestion = suggestedPeriod(periods.data)
  const name = nameInput ?? suggestion.name
  const start = startInput ?? suggestion.start
  const end = endInput ?? suggestion.end
  const [createPending, setCreatePending] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [closeTarget, setCloseTarget] = useState<{
    id: string
    name: string
  } | null>(null)
  const [closePending, setClosePending] = useState(false)
  const [closeError, setCloseError] = useState<string | null>(null)
  const [reopenId, setReopenId] = useState<string | null>(null)
  const [reopenError, setReopenError] = useState<string | null>(null)
  const [reopenErrorId, setReopenErrorId] = useState<string | null>(null)
  const busy = createPending || closePending || reopenId !== null
  useEffect(() => {
    onBusyChange?.(busy)
  }, [busy, onBusyChange])
  useEffect(() => () => onBusyChange?.(false), [onBusyChange])

  async function submitCreate() {
    if (busy) return
    const nameError = requiredTrimmed(name, "Period name")
    if (nameError) {
      setCreateError(nameError)
      return
    }
    if (!start || !end) {
      setCreateError("Start and end dates are required")
      return
    }
    if (start > end) {
      setCreateError("End date must be on or after the start date")
      return
    }
    setCreateError(null)
    setCreatePending(true)
    try {
      const trimmedName = name.trim()
      await businessAction(() =>
        createPeriod({ name: trimmedName, starts_on: start, ends_on: end })
      )
      toast.success(`Books opened for ${trimmedName}`)
      // Refresh before closing so the next suggestion skips the new period.
      await queryClient.invalidateQueries({ queryKey: keys.periods })
      setName(null)
      setStart(null)
      setEnd(null)
      setCreating(false)
    } catch (cause) {
      setCreateError(errorMessage(cause))
    } finally {
      setCreatePending(false)
    }
  }

  async function submitClose(id: string, periodName: string) {
    if (closePending) return
    setCloseError(null)
    setClosePending(true)
    try {
      await businessAction(() => closePeriod(id))
      toast.success(`Books closed for ${periodName}`)
      setCloseTarget(null)
      void queryClient.invalidateQueries({
        queryKey: keys.periods,
      })
    } catch (cause) {
      setCloseError(errorMessage(cause))
    } finally {
      setClosePending(false)
    }
  }

  async function submitReopen(id: string, periodName: string) {
    if (busy) return
    setReopenError(null)
    setReopenErrorId(null)
    setReopenId(id)
    try {
      await businessAction(() => reopenPeriod(id))
      toast.success(`Books reopened for ${periodName}`)
      void queryClient.invalidateQueries({
        queryKey: keys.periods,
      })
    } catch (cause) {
      setReopenError(errorMessage(cause))
      setReopenErrorId(id)
    } finally {
      setReopenId(null)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-prose text-sm text-muted-foreground">
        An accounting period is the dates your books are open for. Sales,
        purchases and payments can only be saved on dates inside open books.
        Close a period once its records are checked, so nothing in it changes.
        You can reopen it later.
      </p>
      {!creating ? (
        <div className="flex justify-end">
          <Button
            type="button"
            disabled={busy}
            onClick={() => setCreating(true)}
          >
            Open books
          </Button>
        </div>
      ) : null}

      {creating ? (
        <section aria-label="Open books" className="grid gap-3 sm:grid-cols-3">
          <header className="flex flex-col gap-1 sm:col-span-full">
            <SectionTitle>Open books</SectionTitle>
            <p className="text-sm text-muted-foreground">
              Most shops open one calendar year at a time. The dates can't
              overlap books you already opened.
            </p>
          </header>
          <Field>
            <FieldLabel htmlFor="period-name">Name</FieldLabel>
            <Input
              id="period-name"
              value={name}
              disabled={busy}
              aria-invalid={createError !== null}
              aria-describedby={createError ? "period-form-error" : undefined}
              onChange={(event) => {
                setName(event.target.value)
                setCreateError(null)
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="period-start">Starts</FieldLabel>
            <Input
              id="period-start"
              type="date"
              value={start}
              disabled={busy}
              aria-invalid={createError !== null}
              aria-describedby={createError ? "period-form-error" : undefined}
              onChange={(event) => {
                setStart(event.target.value)
                setCreateError(null)
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="period-end">Ends</FieldLabel>
            <Input
              id="period-end"
              type="date"
              value={end}
              disabled={busy}
              aria-invalid={createError !== null}
              aria-describedby={createError ? "period-form-error" : undefined}
              onChange={(event) => {
                setEnd(event.target.value)
                setCreateError(null)
              }}
            />
          </Field>
          {createError ? (
            <FieldError id="period-form-error" className="sm:col-span-3">
              {createError}
            </FieldError>
          ) : null}
          <div className="flex flex-wrap gap-2 sm:col-span-3">
            <Button
              type="button"
              disabled={busy}
              onClick={() => void submitCreate()}
            >
              {createPending ? "Opening…" : "Open the books"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setCreating(false)
                setCreateError(null)
              }}
            >
              Cancel
            </Button>
          </div>
        </section>
      ) : null}
      <div>
        {" "}
        <QueryGate isPending={periods.isPending} error={periods.error}>
          <RecordsTable
            density="register"
            dividers={false}
            columnFit
            rows={periods.data ?? []}
            emptyTitle="No books open yet"
            emptyDescription="Open the books before saving sales."
            columns={[
              {
                id: "name",
                header: "Name",
                width: "identity",
                cell: (row) => row.name,
              },
              {
                id: "range",
                header: "Range",
                hideOnMobile: true,
                cell: (row) => `${row.starts_on} – ${row.ends_on}`,
              },
              {
                id: "status",
                header: "Status",
                kind: "status",
                cell: (row) => (
                  <StatusDot tone={row.status === "open" ? "success" : "muted"}>
                    {staffLabel(row.status)}
                  </StatusDot>
                ),
              },
              {
                id: "act",
                header: "",
                kind: "actions",
                cell: (row) => (
                  <div className="flex flex-col gap-2">
                    <div className="flex gap-2">
                      {row.status === "open" ? (
                        <AlertDialog
                          open={closeTarget?.id === row.id}
                          onOpenChange={(next) => {
                            if (closePending) return
                            if (!next) {
                              setCloseTarget(null)
                              setCloseError(null)
                            } else {
                              setCloseTarget({ id: row.id, name: row.name })
                            }
                          }}
                        >
                          <AlertDialogTrigger
                            disabled={busy}
                            render={<Button size="sm" variant="outline" />}
                          >
                            Close
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>
                                Close the books for {row.name}?
                              </AlertDialogTitle>
                              <AlertDialogDescription>
                                Nothing dated inside {row.name} can be saved or
                                changed while its books are closed. You can
                                reopen them later from this list.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            {closeError && closeTarget?.id === row.id ? (
                              <p
                                role="alert"
                                className="text-sm text-destructive"
                              >
                                {closeError}
                              </p>
                            ) : null}
                            <AlertDialogFooter>
                              <AlertDialogCancel disabled={closePending}>
                                Cancel
                              </AlertDialogCancel>
                              <AlertDialogAction
                                disabled={closePending}
                                onClick={() =>
                                  void submitClose(row.id, row.name)
                                }
                              >
                                {closePending && closeTarget?.id === row.id
                                  ? "Closing…"
                                  : "Close the books"}
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void submitReopen(row.id, row.name)}
                        >
                          {reopenId === row.id ? "Reopening…" : "Reopen"}
                        </Button>
                      )}
                    </div>
                    {reopenError &&
                    reopenErrorId === row.id &&
                    row.status !== "open" ? (
                      <p role="alert" className="text-sm text-destructive">
                        {reopenError}
                      </p>
                    ) : null}
                  </div>
                ),
              },
            ]}
          />
        </QueryGate>
      </div>
    </div>
  )
}

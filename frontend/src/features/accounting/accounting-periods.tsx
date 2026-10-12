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
import { StatusBadge } from "@/components/staff-status"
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
  const [name, setName] = useState("")
  const [start, setStart] = useState("")
  const [end, setEnd] = useState("")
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
      toast.success("Period opened")
      setName("")
      setStart("")
      setEnd("")
      setCreating(false)
      void queryClient.invalidateQueries({
        queryKey: keys.periods,
      })
    } catch (cause) {
      setCreateError(errorMessage(cause))
    } finally {
      setCreatePending(false)
    }
  }

  async function submitClose(id: string) {
    if (closePending) return
    setCloseError(null)
    setClosePending(true)
    try {
      await businessAction(() => closePeriod(id))
      toast.success("Period closed")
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

  async function submitReopen(id: string) {
    if (busy) return
    setReopenError(null)
    setReopenErrorId(null)
    setReopenId(id)
    try {
      await businessAction(() => reopenPeriod(id))
      toast.success("Period reopened")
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
      {!creating ? (
        <div className="flex justify-end">
          <Button
            type="button"
            disabled={busy}
            onClick={() => setCreating(true)}
          >
            New period
          </Button>
        </div>
      ) : null}

      {creating ? (
        <section aria-label="New period" className="grid gap-3 sm:grid-cols-3">
          <header className="flex flex-col gap-1 sm:col-span-full">
            <SectionTitle>New period</SectionTitle>
            <p className="text-sm text-muted-foreground">
              Choose a date range that does not overlap an existing period.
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
              {createPending ? "Opening…" : "Open period"}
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
            rows={periods.data ?? []}
            emptyTitle="No periods"
            emptyDescription="Open a period before posting."
            columns={[
              { id: "name", header: "Name", cell: (row) => row.name },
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
                cell: (row) => <StatusBadge value={row.status} />,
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
                                Close {row.name}?
                              </AlertDialogTitle>
                              <AlertDialogDescription>
                                Closed periods block posting. You can reopen
                                later from this list.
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
                                onClick={() => void submitClose(row.id)}
                              >
                                {closePending && closeTarget?.id === row.id
                                  ? "Closing…"
                                  : "Close period"}
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void submitReopen(row.id)}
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

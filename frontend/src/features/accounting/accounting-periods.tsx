import { useBusinessAction } from "@/lib/use-business-action"
import { useState } from "react"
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
import { RecordsTable } from "@/components/records-table"
import { StatusBadge } from "@/components/staff-status"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  closePeriod,
  createPeriod,
  fetchPeriods,
  reopenPeriod,
} from "@/lib/api"
import { keys } from "@/lib/query-keys"

export function PeriodsPanel({
  initialCreating = false,
}: {
  initialCreating?: boolean
}) {
  const businessAction = useBusinessAction()

  const queryClient = useQueryClient()
  const periods = useQuery({ queryKey: keys.periods, queryFn: fetchPeriods })
  const [creating, setCreating] = useState(initialCreating)
  const [name, setName] = useState("")
  const [start, setStart] = useState("")
  const [end, setEnd] = useState("")

  return (
    <div className="flex flex-col gap-4">
      {!creating ? (
        <div className="flex justify-end">
          <Button type="button" onClick={() => setCreating(true)}>
            New period
          </Button>
        </div>
      ) : null}

      {creating ? (
        <section className="grid gap-3 sm:grid-cols-3">
          <header className="flex flex-col gap-1 sm:col-span-full">
            <h2 className="font-heading text-lg font-semibold">New period</h2>
            <p className="text-sm text-muted-foreground">
              Choose a date range that does not overlap an existing period.
            </p>
          </header>
          <Field>
            <FieldLabel htmlFor="p-name">Name</FieldLabel>
            <Input
              id="p-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="p-start">Starts</FieldLabel>
            <Input
              id="p-start"
              type="date"
              value={start}
              onChange={(event) => setStart(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="p-end">Ends</FieldLabel>
            <Input
              id="p-end"
              type="date"
              value={end}
              onChange={(event) => setEnd(event.target.value)}
            />
          </Field>
          <div className="flex flex-wrap gap-2 sm:col-span-3">
            <Button
              type="button"
              onClick={async () => {
                await businessAction(() =>
                  createPeriod({ name, starts_on: start, ends_on: end })
                )
                toast.success("Period opened")
                setName("")
                setStart("")
                setEnd("")
                setCreating(false)
                void queryClient.invalidateQueries({
                  queryKey: keys.periods,
                })
              }}
            >
              Open period
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setCreating(false)}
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
                cell: (row) => (
                  <div className="flex gap-2">
                    {row.status === "open" ? (
                      <AlertDialog>
                        <AlertDialogTrigger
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
                              Closed periods block posting. You can reopen later
                              from this list.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction
                              onClick={async () => {
                                await businessAction(() => closePeriod(row.id))
                                toast.success("Period closed")
                                void queryClient.invalidateQueries({
                                  queryKey: keys.periods,
                                })
                              }}
                            >
                              Close period
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await businessAction(() => reopenPeriod(row.id))
                          toast.success("Period reopened")
                          void queryClient.invalidateQueries({
                            queryKey: keys.periods,
                          })
                        }}
                      >
                        Reopen
                      </Button>
                    )}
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

import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import { Clock01Icon } from "@hugeicons/core-free-icons"

import { DatabaseBarButton } from "@/components/ui/database"
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"
import { errorMessage } from "@/components/form-utils"
import {
  fetchRecordActivity,
  type CustomRecordKind,
} from "@/lib/custom-properties"
import { formatShop } from "@/lib/shop-time"
import { keys } from "@/lib/query-keys"

import { historyWords } from "./database-history-words"

/*
 * A record's history (owner decision 6): who changed what, and when,
 * newest first, from the shop's history log. It opens from the record
 * page's band, like Notion's page updates, and reads only when opened.
 * A cashier's copy leaves out credit and cost figures (the server's).
 */

/** Where a record's history is read from. */
export type RecordHistorySource = { kind: CustomRecordKind; id: string }

/** The band's History button and its list. */
export function RecordHistoryButton({ kind, id }: RecordHistorySource) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<DatabaseBarButton aria-label="History" title="History" />}
      >
        <HugeiconsIcon icon={Clock01Icon} aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={6}
        className="w-80 max-w-[calc(100vw-2rem)]"
      >
        <PopoverTitle variant="compact">History</PopoverTitle>
        {open ? <RecordHistoryList kind={kind} id={id} /> : null}
      </PopoverContent>
    </Popover>
  )
}

/** The record's changes, newest first: at most the last hundred. */
export function RecordHistoryList({ kind, id }: RecordHistorySource) {
  const { data, error, isPending } = useQuery({
    queryKey: keys.recordActivity(kind, id),
    queryFn: () => fetchRecordActivity(kind, id),
    // Any edit, built-in or the shop's own, adds to it: read it each time
    // it opens.
    staleTime: 0,
    refetchOnMount: "always",
  })
  if (isPending)
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton className="h-8" />
        <Skeleton className="h-8" />
      </div>
    )
  if (error)
    return <p className="text-sm text-destructive">{errorMessage(error)}</p>
  if (!data.length)
    return <p className="text-sm text-muted-foreground">No changes yet.</p>
  return (
    <ol className="flex flex-col gap-3" aria-label="Changes">
      {data.map((entry) => (
        <li key={entry.id} className="flex flex-col gap-0.5 text-sm">
          <span>
            <span className="font-medium">{entry.actor?.name ?? "Kawave"}</span>{" "}
            {historyWords(entry)}
          </span>
          <time
            dateTime={entry.occurred_at}
            className="text-xs text-muted-foreground"
          >
            {formatShop(entry.occurred_at)}
          </time>
        </li>
      ))}
    </ol>
  )
}

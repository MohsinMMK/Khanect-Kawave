import { useState } from "react"
import { useInfiniteQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { FormSheet } from "@/components/form-sheet"
import { LoadMoreRecords } from "@/components/load-more-records"
import { QueryGate } from "@/components/query-state"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty"
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import { RecordPanel } from "@/components/ui/record-panel"
import { useT, type Translate } from "@/lib/i18n/i18n"
import { formatBusinessDate, formatShopDay, formatShopTime } from "@/lib/qatar"
import { keys } from "@/lib/query-keys"

import { activityDestination, activityKindLabel } from "./calendar-activity"
import { fetchCalendarActivityDay, type ActivityEntry } from "./calendar-api"
import { ALL_ACTIVITY } from "./calendar-search"

/** Tills read as their kind; the API's label for them is one fixed word. */
const NAMED_BY_KIND: ReadonlySet<string> = new Set([
  "till_opened",
  "till_closed",
])

function entryTitle(entry: ActivityEntry, t: Translate): string {
  return NAMED_BY_KIND.has(entry.kind)
    ? activityKindLabel(entry.kind, t)
    : entry.label
}

/** Kind (when the list mixes them), party, time, person, place. */
function entryDetails(
  entry: ActivityEntry,
  showKind: boolean,
  t: Translate
): string {
  return [
    showKind && !NAMED_BY_KIND.has(entry.kind)
      ? activityKindLabel(entry.kind, t)
      : null,
    entry.party_name,
    formatShopTime(new Date(entry.at)),
    entry.actor_name,
    entry.location_name,
  ]
    .filter(Boolean)
    .join(" · ")
}

function ActivityRow({
  entry,
  showKind,
}: {
  entry: ActivityEntry
  showKind: boolean
}) {
  const t = useT()
  const destination = activityDestination(entry.target)
  const content = (
    <>
      <ItemContent>
        <ItemTitle>{entryTitle(entry, t)}</ItemTitle>
        <ItemDescription>{entryDetails(entry, showKind, t)}</ItemDescription>
      </ItemContent>
      {entry.backdated ? (
        <Badge variant="outline">
          {t("calendar.activity.recorded", {
            day: formatShopDay(entry.at) ?? entry.date,
          })}
        </Badge>
      ) : null}
    </>
  )
  return destination ? (
    <Item
      render={<Link {...destination} />}
      variant="list-row"
      size="row"
      interactive="button"
    >
      {content}
    </Item>
  ) : (
    <Item variant="list-row" size="row">
      {content}
    </Item>
  )
}

/**
 * One day's list: what happened, who did it and when, newest first. Each row
 * opens its record. It follows the app's language, unlike the calendar.
 */
export function CalendarActivitySheet({
  day,
  kind,
  onShowEverything,
  onClose,
}: {
  day: string | undefined
  kind: string | undefined
  onShowEverything: () => void
  onClose: () => void
}) {
  const t = useT()
  const open = day !== undefined && kind !== undefined
  // What it last showed stays in place while the sheet slides away.
  const [shown, setShown] = useState({ day: day ?? "", kind: kind ?? "" })
  if (open && (shown.day !== day || shown.kind !== kind))
    setShown({ day, kind })

  const everything = shown.kind === ALL_ACTIVITY
  const activity = useInfiniteQuery({
    queryKey: keys.calendarActivityDay(shown.day, shown.kind),
    queryFn: ({ pageParam, signal }) =>
      fetchCalendarActivityDay(
        shown.day,
        everything ? undefined : shown.kind,
        pageParam,
        signal
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled: open,
    refetchOnMount: "always",
  })
  const entries = activity.data?.pages.flatMap((page) => page.entries) ?? []

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={formatBusinessDate(shown.day)}
      description={
        everything
          ? t("calendar.activity.everything")
          : activityKindLabel(shown.kind, t)
      }
      footer={null}
    >
      <QueryGate
        isPending={activity.isPending}
        error={activity.error}
        onRetry={() => void activity.refetch()}
        isRetrying={activity.isFetching}
        recovery={t("calendar.activity.loadFailed")}
      >
        <div className="flex flex-col gap-3">
          {entries.length ? (
            <RecordPanel render={<ul />} divided>
              {entries.map((entry) => (
                <li key={entry.id}>
                  <ActivityRow entry={entry} showKind={everything} />
                </li>
              ))}
            </RecordPanel>
          ) : (
            <Empty variant="compact">
              <EmptyHeader>
                <EmptyDescription>
                  {t("calendar.activity.empty")}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
          <LoadMoreRecords
            hasMore={activity.hasNextPage}
            pending={activity.isFetchingNextPage}
            onLoad={() => void activity.fetchNextPage()}
            label={t("calendar.activity.loadMore")}
          />
          {everything ? null : (
            <div>
              <Button
                type="button"
                variant="outline"
                onClick={onShowEverything}
              >
                {t("calendar.activity.showEverything")}
              </Button>
            </div>
          )}
        </div>
      </QueryGate>
    </FormSheet>
  )
}

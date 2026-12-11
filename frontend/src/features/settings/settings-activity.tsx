import { Download01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useInfiniteQuery } from "@tanstack/react-query"
import { useDeferredValue, useState } from "react"

import { SearchField } from "@/components/search-field"
import { SettingsGroup, SettingsList } from "@/components/settings-rows"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs"
import { downloadCsv } from "@/lib/csv-download"
import { useT, type MessageKey } from "@/lib/i18n/i18n"
import {
  formatBusinessDate,
  formatShopTime,
  shopDay,
  shopToday,
} from "@/lib/shop-time"

import { SectionHeader } from "./settings-chrome"
import {
  ACTIVITY_CATEGORIES,
  fetchActivityLog,
  SETTINGS_DATA_KEYS,
  type ActivityCategory,
  type ActivityEvent,
  type ActivityLogQuery,
} from "./settings-data-api"
import { SettingsDataGate } from "./settings-states"
import { settingsDataRetry } from "./settings-states-model"

const ALL = "all"
const EVERYONE = "everyone"

const CATEGORY_LABEL: Record<ActivityCategory, MessageKey> = {
  sales: "settings.activity.category.sales",
  money: "settings.activity.category.money",
  stock: "settings.activity.category.stock",
  team: "settings.activity.category.team",
  settings: "settings.activity.category.settings",
}

/** Events in order, grouped by their shop day, newest day first. */
function groupActivityByDay(events: readonly ActivityEvent[]) {
  const days = new Map<string, ActivityEvent[]>()
  for (const event of events) {
    const day = shopDay(event.at) ?? event.at.slice(0, 10)
    const list = days.get(day) ?? []
    list.push(event)
    days.set(day, list)
  }
  return [...days.entries()]
}

function csvCell(value: string) {
  return /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
}

/**
 * Settings › Activity log: every change to sales, money, stock, team and
 * settings, read from the server's history with tabs by category, a
 * search, a person filter and an export of what is shown. Days group the
 * rows; nothing here changes anything.
 */
export function ActivityLogSection() {
  const t = useT()
  const [category, setCategory] = useState<ActivityCategory | typeof ALL>(ALL)
  const [person, setPerson] = useState<string>(EVERYONE)
  const [search, setSearch] = useState("")
  const q = useDeferredValue(search.trim())
  const query: ActivityLogQuery = {
    category: category === ALL ? undefined : category,
    person: person === EVERYONE ? undefined : person,
    q: q || undefined,
  }
  const log = useInfiniteQuery({
    queryKey: SETTINGS_DATA_KEYS.activity(query),
    queryFn: ({ pageParam }) =>
      fetchActivityLog({ ...query, cursor: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next_cursor,
    retry: settingsDataRetry,
  })
  const events = log.data?.pages.flatMap((page) => page.events) ?? []
  const people = log.data?.pages[0]?.people ?? []
  const today = shopToday()

  function categoryLabel(value: ActivityCategory) {
    return t(CATEGORY_LABEL[value])
  }

  function exportShown() {
    const header = ["Date", "Time", "Person", "Category", "What happened"]
    const rows = events.map((event) => [
      shopDay(event.at) ?? "",
      formatShopTime(new Date(event.at)),
      event.actor_name ?? "",
      categoryLabel(event.category),
      event.summary,
    ])
    downloadCsv(
      `activity-log-${today}.csv`,
      [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\n")
    )
  }

  const personItems = [
    { value: EVERYONE, label: t("settings.activity.everyone") },
    ...people.map((one) => ({ value: one.id, label: one.name })),
  ]

  return (
    <>
      <SectionHeader
        section="activity"
        title={t("settings.section.activity")}
        actions={
          <Button
            type="button"
            variant="outline"
            disabled={events.length === 0}
            onClick={exportShown}
          >
            <HugeiconsIcon icon={Download01Icon} data-icon="inline-start" />
            {t("settings.activity.export")}
          </Button>
        }
      />
      <div className="flex flex-col gap-3">
        <Tabs
          value={category}
          onValueChange={(next) =>
            setCategory(next as ActivityCategory | typeof ALL)
          }
        >
          <TabsList variant="scroll" aria-label={t("settings.activity.tabs")}>
            <TabsTab value={ALL}>{t("settings.activity.category.all")}</TabsTab>
            {ACTIVITY_CATEGORIES.map((value) => (
              <TabsTab key={value} value={value}>
                {categoryLabel(value)}
              </TabsTab>
            ))}
          </TabsList>
        </Tabs>
        <div className="flex flex-col gap-2 sm:flex-row">
          <SearchField
            type="search"
            className="sm:max-w-xs"
            value={search}
            onValueChange={setSearch}
            onClear={() => setSearch("")}
            placeholder={t("settings.activity.search")}
            aria-label={t("settings.activity.search")}
            clearLabel={t("toolbar.clearSearch")}
          />
          <Select
            value={person}
            onValueChange={(next) => setPerson(next ?? EVERYONE)}
            items={personItems}
          >
            <SelectTrigger
              className="sm:w-48"
              aria-label={t("settings.activity.person")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start" alignItemWithTrigger={false}>
              {personItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <SettingsDataGate
        isPending={log.isPending}
        error={log.error}
        onRetry={() => void log.refetch()}
        isRetrying={log.isFetching}
        rows={6}
      >
        {events.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {q || category !== ALL || person !== EVERYONE
              ? t("settings.activity.noMatches")
              : t("settings.activity.empty")}
          </p>
        ) : (
          <>
            {groupActivityByDay(events).map(([day, dayEvents]) => (
              <SettingsGroup
                key={day}
                title={
                  day === today
                    ? t("settings.activity.today")
                    : formatBusinessDate(day)
                }
              >
                <SettingsList>
                  {dayEvents.map((event) => (
                    <div
                      key={event.id}
                      role="listitem"
                      data-slot="activity-event"
                      className="flex min-w-0 items-start gap-3 px-4 py-3 text-sm"
                    >
                      <time
                        dateTime={event.at}
                        className="w-14 shrink-0 text-muted-foreground tabular-nums"
                      >
                        {formatShopTime(new Date(event.at))}
                      </time>
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span dir="auto" className="text-pretty">
                          {event.summary}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {[event.actor_name, categoryLabel(event.category)]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </div>
                    </div>
                  ))}
                </SettingsList>
              </SettingsGroup>
            ))}
            {log.hasNextPage ? (
              <Button
                type="button"
                variant="outline"
                className="self-center"
                disabled={log.isFetchingNextPage}
                onClick={() => void log.fetchNextPage()}
              >
                {log.isFetchingNextPage ? (
                  <Spinner data-icon="inline-start" aria-hidden="true" />
                ) : null}
                {t("settings.activity.more")}
              </Button>
            ) : null}
          </>
        )}
      </SettingsDataGate>
    </>
  )
}

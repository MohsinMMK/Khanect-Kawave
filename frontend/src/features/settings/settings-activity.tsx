import { Download01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useInfiniteQuery } from "@tanstack/react-query"
import { useDeferredValue, useState } from "react"

import { AppSelect } from "@/components/app-select"
import { SearchField } from "@/components/search-field"
import {
  SettingsGroup,
  SettingsList,
  SettingsListItem,
} from "@/components/settings-rows"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs"
import { downloadCsv } from "@/lib/csv-download"
import { buildCsv, type ExportColumn } from "@/lib/export-table"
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
import { SettingsDataGate, SettingsEmpty } from "./settings-states"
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
    const columns: ExportColumn<ActivityEvent>[] = [
      {
        header: t("settings.activity.csv.date"),
        value: ({ at }) => shopDay(at) ?? "",
      },
      {
        header: t("settings.activity.csv.time"),
        value: ({ at }) => formatShopTime(new Date(at)),
      },
      {
        header: t("settings.activity.csv.person"),
        value: ({ actor_name }) => actor_name ?? "",
      },
      {
        header: t("settings.activity.csv.category"),
        value: ({ category }) => categoryLabel(category),
      },
      {
        header: t("settings.activity.csv.what"),
        value: ({ summary }) => summary,
      },
    ]
    downloadCsv(`activity-log-${today}.csv`, buildCsv(columns, events))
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
          <div className="sm:w-48">
            <AppSelect
              id="settings-activity-person"
              aria-label={t("settings.activity.person")}
              value={person}
              placeholder={t("settings.activity.person")}
              options={personItems}
              onChange={(next) => setPerson(next || EVERYONE)}
            />
          </div>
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
          <SettingsEmpty
            kind={
              q || category !== ALL || person !== EVERYONE
                ? "no-results"
                : "nothing-yet"
            }
          >
            {q || category !== ALL || person !== EVERYONE
              ? t("settings.activity.noMatches")
              : t("settings.activity.empty")}
          </SettingsEmpty>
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
                    <SettingsListItem
                      key={event.id}
                      data-slot="activity-event"
                      media={
                        <time
                          dateTime={event.at}
                          className="w-14 text-muted-foreground tabular-nums"
                        >
                          {formatShopTime(new Date(event.at))}
                        </time>
                      }
                      title={<span dir="auto">{event.summary}</span>}
                      description={[
                        event.actor_name,
                        categoryLabel(event.category),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    />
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

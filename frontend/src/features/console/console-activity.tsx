import {
  Activity01Icon,
  Calendar03Icon,
  Note01Icon,
  Store01Icon,
  Tag01Icon,
  UserAccountIcon,
  UserCircleIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useEffect, useMemo, useState } from "react"

import {
  DatabaseReadCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  makeView,
  type DatabaseColumn,
} from "@/components/database/database-model"
import { FilterChoice, FilterDateRange } from "@/components/filter-fields"
import { IconTile } from "@/components/icon-tile"
import { LoadingBlock } from "@/components/query-state"
import { ActionChipLabel } from "@/components/record-sheet-parts"
import { ACTION_CHIP_CLASS } from "@/components/record-sheet-model"
import { FieldGroup } from "@/components/ui/field"
import { csvRowCount } from "@/lib/export-table"
import { STALE } from "@/lib/query-policy"

import {
  ACTIVITY_KIND_KEYS,
  activityAction,
  activityActor,
  activityTarget,
} from "./console-activity-format"
import {
  CONSOLE_ACTIVITY_KINDS,
  consoleGone,
  consoleKeys,
  fetchConsoleActivity,
  fetchConsoleActivityCsv,
  fetchConsoleOperators,
  type ConsoleActivityEntry,
  type ConsoleActivityFilter,
  type ConsoleOperator,
} from "./console-api"
import {
  formatConsoleDate,
  formatConsoleDateTime,
  useConsoleWords,
  type ConsoleWords,
} from "./console-format"
import { byInstant, CONSOLE_PAGE_ROWS } from "./console-database-model"
import { ConsoleChips } from "./console-peek"
import { ConsoleList } from "./console-list"
import { useConsoleEnded } from "./console-session"

type ActivityRow = ConsoleActivityEntry & { id: string }

const ACTIVITY_VIEWS_STORAGE_KEY = "kawave.console.activity.views.v1"

function entryRow(entry: ConsoleActivityEntry): ActivityRow {
  return { ...entry, id: entry.audit_id }
}

function activityTile() {
  return (
    <IconTile size="xs">
      <HugeiconsIcon
        icon={Activity01Icon}
        aria-hidden="true"
        className="size-4"
      />
    </IconTile>
  )
}

function activityColumns(
  { t, language }: ConsoleWords,
  timeZone: string
): DatabaseColumn<ActivityRow>[] {
  const when = (row: ActivityRow) =>
    formatConsoleDateTime(row.occurred_at, language, timeZone)
  return [
    {
      id: "what",
      type: "text",
      label: t("console.activity.what"),
      icon: Note01Icon,
      width: 260,
      title: true,
      value: (row) => activityAction(row, t),
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {activityTile()}
          <DatabaseTextCell
            title
            value={activityAction(row, t)}
            label={t("console.activity.what")}
            wrapped={wrapped}
          />
        </span>
      ),
    },
    {
      id: "when",
      type: "date",
      compare: byInstant((row: ActivityRow) => row.occurred_at),
      label: t("console.activity.when"),
      icon: Calendar03Icon,
      width: 190,
      value: (row) => row.occurred_at,
      preview: when,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>{when(row)}</DatabaseReadCell>
      ),
    },
    {
      id: "target",
      type: "text",
      label: t("console.activity.target"),
      icon: UserCircleIcon,
      width: 220,
      value: (row) => activityTarget(row),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{activityTarget(row)}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "who",
      type: "text",
      label: t("console.activity.who"),
      icon: UserAccountIcon,
      width: 200,
      value: (row) => activityActor(row, t),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{activityActor(row, t)}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "reason",
      type: "text",
      label: t("console.activity.reason"),
      icon: Tag01Icon,
      width: 280,
      value: (row) => row.reason ?? "",
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{row.reason ?? ""}</bdi>
        </DatabaseReadCell>
      ),
    },
  ]
}

/**
 * Console › Activity log: every Console action, newest first, as a shared
 * database register (DESIGN.md "Database views"), 50 at a time with Load
 * more. The server filters (kind, who, dates, shop, person) live in the
 * URL so a shop's "See activity" opens this list for that shop; the view's
 * own search narrows the rows loaded. Download CSV takes the same filtered
 * rows from the server. An entry opens in the side peek; the log is
 * append-only, so every cell only shows.
 */
export function ConsoleActivity({
  operator,
  filter,
  onFilterChange,
}: {
  operator: ConsoleOperator
  filter: ConsoleActivityFilter
  onFilterChange: (patch: Partial<ConsoleActivityFilter>) => void
}) {
  const words = useConsoleWords()
  const { t, language } = words
  const ended = useConsoleEnded()
  const timeZone = operator.time_zone
  const queryClient = useQueryClient()
  // A read the ended session refused: the page waits while the frame shows
  // the session's end.
  const [activityGone, setActivityGone] = useState(false)
  // The rows on screen name the shop or person a filter points at.
  const [rows, setRows] = useState<readonly ActivityRow[]>([])
  const operators = useQuery({
    queryKey: consoleKeys.operators,
    queryFn: ({ signal }) => fetchConsoleOperators(signal),
    staleTime: STALE.session,
    retry: false,
  })
  const gone = activityGone || consoleGone(operators.error)
  useEffect(() => {
    if (gone) ended()
  }, [ended, gone])

  const kindLabel = (kind: (typeof CONSOLE_ACTIVITY_KINDS)[number]) =>
    t(ACTIVITY_KIND_KEYS[kind])
  const operatorName = (id: string) => {
    const match = operators.data?.find((option) => option.operator_id === id)
    return match ? match.display_name || match.email : id
  }
  // The URL keeps only the id; the rows name the shop or person it points at.
  const shopName = (id: string) =>
    rows.find((row) => row.business_id === id)?.shop_name ?? id
  const personName = (id: string) =>
    rows.find((row) => row.target_id === id)?.target_name ?? id
  const dateLabel = (date: string) =>
    formatConsoleDate(`${date}T12:00:00Z`, language, "UTC")

  const chip = (
    key: keyof ConsoleActivityFilter,
    kind: string,
    label: string
  ) => ({
    key,
    kind,
    label,
    clearLabel: t("console.activity.filter.clear", { kind }),
    onClear: () => onFilterChange({ [key]: undefined }),
  })
  const chips = [
    filter.kind
      ? chip("kind", t("console.activity.filter.kind"), kindLabel(filter.kind))
      : null,
    filter.operator
      ? chip(
          "operator",
          t("console.activity.filter.operator"),
          operatorName(filter.operator)
        )
      : null,
    filter.from
      ? chip("from", t("console.activity.filter.from"), dateLabel(filter.from))
      : null,
    filter.to
      ? chip("to", t("console.activity.filter.to"), dateLabel(filter.to))
      : null,
    filter.shop
      ? chip("shop", t("console.activity.filter.shop"), shopName(filter.shop))
      : null,
    filter.person
      ? chip(
          "person",
          t("console.activity.filter.person"),
          personName(filter.person)
        )
      : null,
  ].filter((value) => value !== null)
  const panelCount = [
    filter.kind,
    filter.operator,
    filter.from,
    filter.to,
  ].filter(Boolean).length

  const columns = useMemo(
    () => activityColumns(words, timeZone),
    [words, timeZone]
  )
  const defaults = useMemo(
    () => [
      makeView({
        id: "all",
        name: t("console.activity.caption"),
        layout: "table",
      }),
    ],
    [t]
  )

  const refresh = () =>
    void queryClient.refetchQueries({
      queryKey: consoleKeys.activity(filter),
    })

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <ConsoleList<ActivityRow, ConsoleActivityFilter>
        label="Console activity"
        title={t("console.nav.activity")}
        titleIcon={Activity01Icon}
        noun={["entry", "entries"]}
        storageKey={ACTIVITY_VIEWS_STORAGE_KEY}
        defaults={defaults}
        columns={columns}
        source={{
          kind: "cursor",
          queryOf: () => filter,
          queryKey: (query) => consoleKeys.activity(query),
          pageSize: CONSOLE_PAGE_ROWS,
          // A failed read shows at once: an ended session is not retried.
          retry: false,
          fetchPage: (query, cursor, limit, signal) =>
            fetchConsoleActivity(
              query,
              cursor ?? undefined,
              limit,
              signal
            ).then(
              (page) => ({
                rows: page.entries.map(entryRow),
                next: page.next_cursor,
              }),
              (error: unknown) => {
                if (consoleGone(error)) setActivityGone(true)
                throw error
              }
            ),
        }}
        onShownRows={setRows}
        rowId={(row) => row.id}
        rowLabel={(row) => `${activityAction(row, t)}, ${activityTarget(row)}`}
        face={(row): DatabaseFace => ({
          title: activityAction(row, t),
          leading: activityTile(),
          subtitle: activityTarget(row),
        })}
        searchText={(row) =>
          `${activityAction(row, t)} ${activityTarget(row)} ${activityActor(row, t)} ${row.reason ?? ""}`
        }
        titleFilters={{
          appliedCount: panelCount,
          onClear: () =>
            onFilterChange({
              kind: undefined,
              operator: undefined,
              from: undefined,
              to: undefined,
            }),
          children: (
            <FieldGroup>
              <FilterChoice
                id="console-activity-kind"
                icon={Tag01Icon}
                label={t("console.activity.filter.kind")}
                anyLabel={t("console.activity.filter.allKinds")}
                value={filter.kind ?? ""}
                onChange={(value) =>
                  onFilterChange({
                    kind: CONSOLE_ACTIVITY_KINDS.find((kind) => kind === value),
                  })
                }
                options={CONSOLE_ACTIVITY_KINDS.map((kind) => ({
                  value: kind,
                  label: kindLabel(kind),
                }))}
              />
              <FilterChoice
                id="console-activity-operator"
                icon={UserAccountIcon}
                label={t("console.activity.filter.operator")}
                anyLabel={t("console.activity.filter.everyone")}
                value={filter.operator ?? ""}
                disabled={!operators.data}
                onChange={(value) =>
                  onFilterChange({ operator: value || undefined })
                }
                options={(operators.data ?? []).map((option) => ({
                  value: option.operator_id,
                  label: option.display_name || option.email,
                }))}
              />
              <FilterDateRange
                idPrefix="console-activity"
                label={t("console.activity.filter.date")}
                fromLabel={t("console.activity.filter.from")}
                toLabel={t("console.activity.filter.to")}
                placeholder={t("console.activity.filter.anyDate")}
                from={filter.from}
                to={filter.to}
                onChange={onFilterChange}
              />
            </FieldGroup>
          ),
        }}
        titleChips={chips}
        moreLabel={t("console.activity.more")}
        download={{
          // CSV is the server's own export (10,000 rows at most, cut
          // without saying so); Excel and PDF page through the same rows.
          serverCsv: async (query, limit) => {
            const text = await fetchConsoleActivityCsv(query)
            return { text, truncated: csvRowCount(text) >= limit }
          },
          onError: (error) => {
            if (!consoleGone(error)) return false
            ended()
            return true
          },
        }}
        refresh={{
          label: t("console.activity.refresh"),
          onSelect: refresh,
        }}
        state={
          gone ? (
            <LoadingBlock label={t("console.activity.loading")} />
          ) : undefined
        }
        loadError={{
          title: t("console.activity.loadFailed"),
          kept: t("console.activity.loadFailed"),
        }}
        emptyIcon={Activity01Icon}
        emptyTitle={t("console.activity.empty")}
        noMatchTitle={t("console.activity.empty")}
        peek={{
          noun: "entry",
          label: (row) =>
            `${activityAction(row, t)}, ${t("console.activity.caption")}`,
          title: (row) => activityAction(row, t),
          titleLabel: t("console.activity.what"),
          propertiesLabel: t("console.activity.caption"),
          leading: activityTile(),
          chips: (row) =>
            row.business_id ? (
              <ConsoleChips label={t("console.activity.caption")}>
                <Link
                  to="/console"
                  search={{ shop: row.business_id }}
                  className={ACTION_CHIP_CLASS}
                >
                  <ActionChipLabel
                    icon={Store01Icon}
                    label={row.shop_name ?? t("console.detail.shop")}
                  />
                </Link>
              </ConsoleChips>
            ) : undefined,
        }}
      />
    </div>
  )
}

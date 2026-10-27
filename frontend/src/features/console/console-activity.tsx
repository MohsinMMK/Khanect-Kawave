import { Activity01Icon } from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"
import { useEffect } from "react"

import { AppSelect } from "@/components/app-select"
import { DatePickerField } from "@/components/date-picker-field"
import { useRegisterDownload } from "@/hooks/use-register-download"
import {
  collectPages,
  CONSOLE_EXPORT_ROW_LIMIT,
  csvRowCount,
  exportColumnsFromTable,
} from "@/lib/export-table"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumn,
} from "@/components/records-table"
import { TextCell } from "@/components/register-cells"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"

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
} from "./console-format"
import { useConsoleEnded } from "./console-session"
import { TablePager } from "@/components/table-pager"
import { useCursorPages, useTablePageSize } from "@/lib/register-state"

type ActivityRow = ConsoleActivityEntry & { id: string }

/**
 * Console › Activity log: every Console action, newest first, 50 at a time.
 * Filters live in the URL so a shop's "See activity" opens this list for
 * that shop; Download CSV takes the same rows.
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
  const size = useTablePageSize("kawave.console.activity.page-size")
  const { area } = size
  const {
    query: activity,
    rows,
    pager,
  } = useCursorPages<ActivityRow>({
    queryKey: consoleKeys.activity(filter),
    size,
    retry: false,
    label: t("console.activity.caption"),
    fetchPage: (cursor, limit, signal) =>
      fetchConsoleActivity(filter, cursor ?? undefined, limit, signal).then(
        (page) => ({
          ...page,
          rows: page.entries.map((entry) => ({ ...entry, id: entry.audit_id })),
        })
      ),
  })
  const operators = useQuery({
    queryKey: consoleKeys.operators,
    queryFn: ({ signal }) => fetchConsoleOperators(signal),
    staleTime: 5 * 60_000,
    retry: false,
  })
  const gone = consoleGone(activity.error) || consoleGone(operators.error)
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

  const columns: RecordsTableColumn<ActivityRow>[] = [
    {
      id: "when",
      header: t("console.activity.when"),
      cell: (row) => (
        <span className="whitespace-nowrap tabular-nums">
          {formatConsoleDateTime(row.occurred_at, language, timeZone)}
        </span>
      ),
    },
    {
      id: "what",
      header: t("console.activity.what"),
      width: "identity",
      cell: (row) => <TextCell value={activityAction(row, t)} />,
    },
    {
      id: "target",
      header: t("console.activity.target"),
      cell: (row) => <TextCell value={activityTarget(row)} />,
    },
    {
      id: "who",
      header: t("console.activity.who"),
      hideOnMobile: true,
      cell: (row) => <TextCell value={activityActor(row, t)} />,
    },
    {
      id: "reason",
      header: t("console.activity.reason"),
      hideOnMobile: true,
      cell: (row) => <TextCell value={row.reason} />,
    },
  ]

  // CSV is the server's own export (10,000 rows at most); Excel and PDF page
  // through the same filtered rows, 100 at a time.
  const download = useRegisterDownload({
    name: "Console activity",
    shopName: "Khanect Console",
    columns: exportColumnsFromTable(columns),
    limit: CONSOLE_EXPORT_ROW_LIMIT,
    load: (limit) =>
      collectPages<ActivityRow, string>({
        limit,
        fetchPage: async (cursor, pageSize) => {
          const page = await fetchConsoleActivity(
            filter,
            cursor ?? undefined,
            pageSize
          )
          return {
            rows: page.entries.map((entry) => ({
              ...entry,
              id: entry.audit_id,
            })),
            next: page.next_cursor,
          }
        },
      }),
    // The server stops at the same 10,000 rows without saying so.
    serverCsv: async (limit) => {
      const text = await fetchConsoleActivityCsv(filter)
      return { text, truncated: csvRowCount(text) >= limit }
    },
    onError: (error) => {
      if (!consoleGone(error)) return false
      ended()
      return true
    },
  })

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WorkspaceToolbar
        title={t("console.nav.activity")}
        titleIcon={Activity01Icon}
        filters={{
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
              <Field>
                <FieldLabel htmlFor="console-activity-kind">
                  {t("console.activity.filter.kind")}
                </FieldLabel>
                <AppSelect
                  id="console-activity-kind"
                  placeholder={t("console.activity.filter.allKinds")}
                  clearLabel={t("console.activity.filter.allKinds")}
                  value={filter.kind ?? ""}
                  onChange={(value) =>
                    onFilterChange({
                      kind: CONSOLE_ACTIVITY_KINDS.find(
                        (kind) => kind === value
                      ),
                    })
                  }
                  options={CONSOLE_ACTIVITY_KINDS.map((kind) => ({
                    value: kind,
                    label: kindLabel(kind),
                  }))}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="console-activity-operator">
                  {t("console.activity.filter.operator")}
                </FieldLabel>
                <AppSelect
                  id="console-activity-operator"
                  placeholder={t("console.activity.filter.everyone")}
                  clearLabel={t("console.activity.filter.everyone")}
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
              </Field>
              <DatePickerField
                id="console-activity-from"
                label={t("console.activity.filter.from")}
                placeholder={t("console.activity.filter.anyDate")}
                value={filter.from ?? ""}
                maxDate={filter.to}
                onChange={(value) =>
                  onFilterChange({ from: value || undefined })
                }
              />
              <DatePickerField
                id="console-activity-to"
                label={t("console.activity.filter.to")}
                placeholder={t("console.activity.filter.anyDate")}
                value={filter.to ?? ""}
                minDate={filter.from}
                onChange={(value) => onFilterChange({ to: value || undefined })}
              />
            </FieldGroup>
          ),
        }}
        chips={chips}
        moreLabel={t("console.activity.more")}
        moreActions={[
          download,
          {
            label: t("console.activity.refresh"),
            onSelect: () => void activity.refetch(),
          },
        ]}
      />
      {activity.isPending || gone ? (
        <LoadingBlock label={t("console.activity.loading")} />
      ) : activity.isError && rows.length === 0 ? (
        <ErrorAlert
          error={activity.error}
          title={t("console.activity.loadFailed")}
          onRetry={() => void activity.refetch()}
          isRetrying={activity.isFetching}
        />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("console.activity.empty")}
        </p>
      ) : (
        <div ref={area} className="flex min-w-0 flex-col gap-4">
          {activity.isError ? (
            <ErrorAlert
              error={activity.error}
              title={t("console.activity.loadFailed")}
              onRetry={() => void activity.refetch()}
              isRetrying={activity.isFetching}
            />
          ) : null}
          <RecordsTable
            density="register"
            rows={rows}
            columns={columns}
            caption={t("console.activity.caption")}
            pinFirstColumn
            pager={<TablePager {...pager} />}
          />
        </div>
      )}
    </div>
  )
}

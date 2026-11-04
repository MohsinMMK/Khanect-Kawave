import { CustomerSupportIcon } from "@hugeicons/core-free-icons"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useEffect, useRef, useState } from "react"
import { toast } from "@/lib/toast"

import { errorMessage } from "@/components/form-utils"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import {
  RecordsTable,
  type RecordsTableColumn,
} from "@/components/records-table"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import type { MessageKey } from "@/lib/i18n/i18n"

import {
  CONSOLE_SUPPORT_SHOWS,
  consoleGone,
  consoleKeys,
  fetchConsoleSupport,
  markConsoleSupportDone,
  type ConsoleOperator,
  type ConsoleSupportRequest,
  type ConsoleSupportShow,
  type ConsoleSupportTopic,
} from "./console-api"
import { formatConsoleDateTime, useConsoleWords } from "./console-format"
import { useConsoleDownload } from "./use-console-download"
import { useConsoleEnded } from "./console-session"
import { TablePager } from "@/components/table-pager"
import { useTablePaging } from "@/lib/register-state"

type SupportRow = ConsoleSupportRequest & { id: string }

const SHOW_KEYS: Record<ConsoleSupportShow, MessageKey> = {
  open: "console.support.show.open",
  done: "console.support.show.done",
  all: "console.support.show.all",
}

const TOPIC_KEYS: Record<ConsoleSupportTopic, MessageKey> = {
  question: "console.support.topic.question",
  problem: "console.support.topic.problem",
  account: "console.support.topic.account",
  idea: "console.support.topic.idea",
}

/**
 * Console › Support: what people wrote from their shop's Contact support
 * page, open requests first. Khanect answers by email outside the app, then
 * marks the request done; requests are never deleted.
 */
export function ConsoleSupport({ operator }: { operator: ConsoleOperator }) {
  const { t, language } = useConsoleWords()
  const ended = useConsoleEnded()
  const queryClient = useQueryClient()
  const [show, setShow] = useState<ConsoleSupportShow>("open")
  const support = useQuery({
    queryKey: consoleKeys.support(show),
    queryFn: ({ signal }) => fetchConsoleSupport(show, signal),
    refetchInterval: 60_000,
    retry: false,
  })
  const gone = consoleGone(support.error)
  useEffect(() => {
    if (gone) ended()
  }, [ended, gone])
  const [marking, setMarking] = useState<string | null>(null)
  // One key per request, so a retry after a lost answer marks it once.
  const keys = useRef(new Map<string, string>())

  async function markDone(request: ConsoleSupportRequest) {
    const key = keys.current.get(request.request_id) ?? crypto.randomUUID()
    keys.current.set(request.request_id, key)
    setMarking(request.request_id)
    try {
      const result = await markConsoleSupportDone(request.request_id, key)
      keys.current.delete(request.request_id)
      if (result.done) toast.success(t("console.support.marked"))
      else toast.info(t("console.support.alreadyDone"))
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: consoleKeys.supportAll }),
        queryClient.invalidateQueries({ queryKey: consoleKeys.overviewAll }),
      ])
    } catch (error) {
      if (consoleGone(error)) ended()
      else
        toast.error(t("console.support.markFailed"), {
          description: errorMessage(error),
        })
    } finally {
      setMarking(null)
    }
  }

  const rows: SupportRow[] = (support.data ?? []).map((row) => ({
    ...row,
    id: row.request_id,
  }))
  const paging = useTablePaging({
    rows,
    storageKey: "kawave.console.support",
    resetKey: show,
  })
  const { area: pagingArea } = paging
  const columns: RecordsTableColumn<SupportRow>[] = [
    {
      id: "from",
      header: t("console.support.from"),
      width: "identity",
      exportValue: (row) =>
        `${row.sender_name.trim() || row.sender_email} (${row.shop_name})`,
      cell: (row) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate">
            <bdi>{row.sender_name.trim() || row.sender_email}</bdi>
          </span>
          <Link
            to="/console/$businessId"
            params={{ businessId: row.business_id }}
            className="truncate text-xs text-muted-foreground underline-offset-4 hover:underline"
          >
            {row.shop_name}
          </Link>
        </span>
      ),
    },
    {
      id: "message",
      header: t("console.support.message"),
      wrap: true,
      exportValue: (row) => `${t(TOPIC_KEYS[row.topic])}: ${row.message}`,
      cell: (row) => (
        <span className="flex min-w-0 flex-col gap-1">
          <span className="text-xs text-muted-foreground">
            {t(TOPIC_KEYS[row.topic])}
          </span>
          <span className="line-clamp-4 whitespace-pre-line" dir="auto">
            {row.message}
          </span>
        </span>
      ),
    },
    {
      id: "when",
      header: t("console.support.when"),
      hideOnMobile: true,
      cell: (row) => (
        <span className="whitespace-nowrap tabular-nums">
          {formatConsoleDateTime(row.created_at, language, operator.time_zone)}
        </span>
      ),
    },
    {
      id: "done",
      header: t("console.support.status"),
      kind: "actions",
      exportValue: (row) =>
        row.done_at
          ? row.done_by_name
            ? t("console.support.doneBy", { name: row.done_by_name })
            : t("console.support.doneShort")
          : t("console.support.show.open"),
      cell: (row) =>
        row.done_at ? (
          <span className="text-sm whitespace-nowrap text-muted-foreground">
            {row.done_by_name
              ? t("console.support.doneBy", { name: row.done_by_name })
              : t("console.support.doneShort")}
          </span>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={marking !== null}
            aria-busy={marking === row.request_id || undefined}
            aria-label={t("console.support.markFor", {
              name: row.sender_name.trim() || row.sender_email,
            })}
            onClick={() => void markDone(row)}
          >
            {marking === row.request_id ? (
              <Spinner data-icon="inline-start" aria-hidden="true" />
            ) : null}
            {t("console.support.mark")}
          </Button>
        ),
    },
  ]

  const download = useConsoleDownload({
    name: "Console support requests",
    columns,
    rows,
  })

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WorkspaceToolbar
        titleBand
        title={t("console.nav.support")}
        titleIcon={CustomerSupportIcon}
        moreLabel={t("console.support.more")}
        moreActions={[
          download,
          {
            label: t("console.support.refresh"),
            onSelect: () => void support.refetch(),
          },
        ]}
      />
      <ToggleGroup
        variant="outline"
        aria-label={t("console.support.show")}
        value={[show]}
        onValueChange={(next) => {
          const chosen = CONSOLE_SUPPORT_SHOWS.find(
            (option) => option === next[0]
          )
          if (chosen) setShow(chosen)
        }}
      >
        {CONSOLE_SUPPORT_SHOWS.map((option) => (
          <ToggleGroupItem key={option} value={option}>
            {t(SHOW_KEYS[option])}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {support.isPending || gone ? (
        <LoadingBlock label={t("console.support.loading")} />
      ) : support.isError && !support.data ? (
        <ErrorAlert
          error={support.error}
          title={t("console.support.loadFailed")}
          onRetry={() => void support.refetch()}
          isRetrying={support.isFetching}
        />
      ) : (
        <div ref={pagingArea} className="flex flex-col">
          <RecordsTable
            density="register"
            rows={paging.rows}
            pager={<TablePager {...paging.pager} />}
            columns={columns}
            caption={t("console.support.caption")}
            emptyTitle={t(
              show === "open"
                ? "console.support.noneOpen"
                : "console.support.none"
            )}
            emptyKind="nothing-yet"
            pinFirstColumn
          />
        </div>
      )}
    </div>
  )
}

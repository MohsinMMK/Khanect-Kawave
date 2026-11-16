import {
  Calendar03Icon,
  CheckmarkCircle02Icon,
  CustomerSupportIcon,
  Message01Icon,
  Store01Icon,
  Tag01Icon,
  UserCircleIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useEffect, useMemo, useRef, useState } from "react"
import { toast } from "@/lib/toast"

import {
  DatabaseReadCell,
  DatabaseTextCell,
  OptionChip,
} from "@/components/database/database-cells"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  makeView,
  type DatabaseColumn,
  type DatabaseOption,
} from "@/components/database/database-model"
import { useDatabaseRegisterView } from "@/components/database/use-database-register-page"
import { errorMessage } from "@/components/form-utils"
import { IconTile } from "@/components/icon-tile"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { ActionChipLabel } from "@/components/record-sheet-parts"
import { ACTION_CHIP_CLASS } from "@/components/record-sheet-model"
import type { MessageKey, Translate } from "@/lib/i18n/i18n"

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
import { byInstant, type ConsoleFilter } from "./console-database-model"
import {
  formatConsoleDateTime,
  useConsoleWords,
  type ConsoleWords,
} from "./console-format"
import { ConsoleList } from "./console-list"
import { ConsoleChipButton, ConsoleChips } from "./console-peek"
import { consoleRoleMay } from "./console-role"
import { useConsoleEnded } from "./console-session"

const SUPPORT_VIEWS_STORAGE_KEY = "kawave.console.support.views.v1"

const SHOW_KEYS: Record<ConsoleSupportShow, MessageKey> = {
  open: "console.support.show.open",
  done: "console.support.show.done",
  all: "console.support.show.all",
}

const TOPICS: readonly ConsoleSupportTopic[] = [
  "question",
  "problem",
  "account",
  "idea",
]

const TOPIC_KEYS: Record<ConsoleSupportTopic, MessageKey> = {
  question: "console.support.topic.question",
  problem: "console.support.topic.problem",
  account: "console.support.topic.account",
  idea: "console.support.topic.idea",
}

function senderName(request: ConsoleSupportRequest) {
  return request.sender_name.trim() || request.sender_email
}

function doneText(request: ConsoleSupportRequest, t: Translate) {
  if (!request.done_at) return t("console.support.show.open")
  return request.done_by_name
    ? t("console.support.doneBy", { name: request.done_by_name })
    : t("console.support.doneShort")
}

function stateOptions(t: Translate): DatabaseOption[] {
  return [
    { value: "open", label: t("console.support.show.open"), tone: "warning" },
    { value: "done", label: t("console.support.show.done"), tone: "success" },
  ]
}

function supportViews(t: Translate) {
  return CONSOLE_SUPPORT_SHOWS.map((show) =>
    makeView({
      id: show,
      name: t(SHOW_KEYS[show]),
      layout: "table",
      filters: show === "all" ? {} : { state: [show] },
    })
  )
}

function supportFilters(t: Translate): ConsoleFilter<ConsoleSupportRequest>[] {
  return [
    {
      id: "state",
      label: t("console.register.status"),
      icon: CheckmarkCircle02Icon,
      anyLabel: t("console.support.show.all"),
      options: stateOptions(t),
      matches: (request, [chosen]) =>
        chosen === "done" ? Boolean(request.done_at) : !request.done_at,
    },
    {
      id: "topic",
      label: t("console.activity.filter.kind"),
      icon: Tag01Icon,
      multiple: true,
      options: TOPICS.map((topic) => ({
        value: topic,
        label: t(TOPIC_KEYS[topic]),
      })),
      matches: (request, chosen) => chosen.includes(request.topic),
    },
  ]
}

function tile() {
  return (
    <IconTile size="xs">
      <HugeiconsIcon
        icon={CustomerSupportIcon}
        aria-hidden="true"
        className="size-4"
      />
    </IconTile>
  )
}

function supportColumns(
  { t, language }: ConsoleWords,
  timeZone: string
): DatabaseColumn<ConsoleSupportRequest>[] {
  const when = (request: ConsoleSupportRequest) =>
    formatConsoleDateTime(request.created_at, language, timeZone)
  const state = (request: ConsoleSupportRequest): DatabaseOption => ({
    value: request.done_at ? "done" : "open",
    label: doneText(request, t),
    tone: request.done_at ? "success" : "warning",
  })
  return [
    {
      id: "from",
      type: "text",
      label: t("console.support.from"),
      icon: UserCircleIcon,
      width: 220,
      title: true,
      sortable: true,
      value: senderName,
      cell: (request, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {tile()}
          <DatabaseTextCell
            title
            value={senderName(request)}
            label={t("console.support.from")}
            wrapped={wrapped}
          />
        </span>
      ),
    },
    {
      id: "shop",
      type: "text",
      label: t("console.detail.shop"),
      icon: Store01Icon,
      width: 200,
      sortable: true,
      value: (request) => request.shop_name,
      cell: (request, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{request.shop_name}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "topic",
      type: "select",
      options: TOPICS.map((topic) => ({
        value: topic,
        label: t(TOPIC_KEYS[topic]),
      })),
      label: t("console.activity.filter.kind"),
      icon: Tag01Icon,
      width: 140,
      filter: "topic",
      value: (request) => t(TOPIC_KEYS[request.topic]),
      cell: (request, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {t(TOPIC_KEYS[request.topic])}
        </DatabaseReadCell>
      ),
    },
    {
      id: "message",
      type: "text",
      label: t("console.support.message"),
      icon: Message01Icon,
      width: 360,
      value: (request) => request.message,
      cell: (request, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <span dir="auto" className="min-w-0 truncate">
            {request.message}
          </span>
        </DatabaseReadCell>
      ),
    },
    {
      id: "when",
      type: "date",
      compare: byInstant(
        (request: ConsoleSupportRequest) => request.created_at
      ),
      label: t("console.support.when"),
      icon: Calendar03Icon,
      width: 190,
      sortable: true,
      value: (request) => request.created_at,
      preview: when,
      cell: (request, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>{when(request)}</DatabaseReadCell>
      ),
    },
    {
      id: "done",
      type: "status",
      options: stateOptions(t),
      // The words name who closed it; rules read open or done.
      filterValue: (request: ConsoleSupportRequest) =>
        request.done_at ? "done" : "open",
      label: t("console.register.status"),
      icon: CheckmarkCircle02Icon,
      width: 190,
      filter: "state",
      value: (request) => doneText(request, t),
      preview: (request) => <OptionChip option={state(request)} />,
      cell: (request, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <OptionChip option={state(request)} />
        </DatabaseReadCell>
      ),
    },
  ]
}

/**
 * Console › Support: what people wrote from their shop's Contact support
 * page, open requests first, as a shared database register (DESIGN.md
 * "Database views"). Its saved views are Open, Done and All (the server
 * sends the requests of the open view, at most 200); a request opens in
 * the side peek. Khanect answers by email outside the app, then marks the
 * request done from its peek; requests are never deleted.
 */
export function ConsoleSupport({ operator }: { operator: ConsoleOperator }) {
  const words = useConsoleWords()
  const { t } = words
  const ended = useConsoleEnded()
  const queryClient = useQueryClient()
  const defaults = useMemo(() => supportViews(t), [t])
  const activeView = useDatabaseRegisterView({
    storageKey: SUPPORT_VIEWS_STORAGE_KEY,
    defaults,
  })
  // The open view's Status asks the server for just those requests.
  const chosenState = activeView.filters.state?.[0]
  const show: ConsoleSupportShow =
    chosenState === "open" || chosenState === "done" ? chosenState : "all"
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
  // A Viewer cannot mark a request done, so the chip is not shown.
  const mayMarkDone = consoleRoleMay(operator.role, "support.done")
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

  const columns = useMemo(
    () => supportColumns(words, operator.time_zone),
    [words, operator.time_zone]
  )
  const filters = useMemo(() => supportFilters(t), [t])
  const rows = useMemo(() => support.data ?? [], [support.data])

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <ConsoleList<ConsoleSupportRequest>
        label="Console support requests"
        title={t("console.nav.support")}
        titleIcon={CustomerSupportIcon}
        noun={["request", "requests"]}
        storageKey={SUPPORT_VIEWS_STORAGE_KEY}
        defaults={defaults}
        columns={columns}
        filters={filters}
        rows={rows}
        rowId={(request) => request.request_id}
        rowLabel={(request) => `${senderName(request)}, ${request.shop_name}`}
        face={(request): DatabaseFace => ({
          title: senderName(request),
          leading: tile(),
          subtitle: <bdi>{request.shop_name}</bdi>,
          muted: Boolean(request.done_at),
        })}
        rowMuted={(request) => Boolean(request.done_at)}
        searchText={(request) =>
          `${senderName(request)} ${request.sender_email} ${request.shop_name} ${request.message}`
        }
        state={
          support.isPending || gone ? (
            <LoadingBlock label={t("console.support.loading")} />
          ) : support.isError && !support.data ? (
            <ErrorAlert
              error={support.error}
              title={t("console.support.loadFailed")}
              onRetry={() => void support.refetch()}
              isRetrying={support.isFetching}
            />
          ) : undefined
        }
        emptyIcon={CustomerSupportIcon}
        emptyTitle={t(
          show === "open" ? "console.support.noneOpen" : "console.support.none"
        )}
        moreLabel={t("console.support.more")}
        refresh={{
          label: t("console.support.refresh"),
          onSelect: () => void support.refetch(),
        }}
        peek={{
          noun: "request",
          label: (request) =>
            `${senderName(request)}, ${t("console.support.caption")}`,
          title: senderName,
          titleLabel: t("console.support.from"),
          propertiesLabel: t("console.support.caption"),
          leading: tile(),
          chips: (request) => (
            <ConsoleChips label={t("console.support.caption")}>
              {request.done_at || !mayMarkDone ? null : (
                <ConsoleChipButton
                  icon={CheckmarkCircle02Icon}
                  label={t("console.support.mark")}
                  accessibleLabel={t("console.support.markFor", {
                    name: senderName(request),
                  })}
                  disabled={marking !== null}
                  onClick={() => void markDone(request)}
                />
              )}
              <Link
                to="/console/$businessId"
                params={{ businessId: request.business_id }}
                aria-label={t("console.email.openShopFor", {
                  name: request.shop_name,
                })}
                className={ACTION_CHIP_CLASS}
              >
                <ActionChipLabel
                  icon={Store01Icon}
                  label={t("console.detail.shop")}
                />
              </Link>
            </ConsoleChips>
          ),
          sections: (request) => (
            <p
              dir="auto"
              className="ps-6 text-sm whitespace-pre-line text-foreground"
            >
              {request.message}
            </p>
          ),
        }}
      />
    </div>
  )
}

import {
  ArrowRight01Icon,
  DashboardSquare01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import {
  useEffect,
  useId,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react"

import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { SectionTitle } from "@/components/workspace-heading"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import type { MessageKey } from "@/lib/i18n/i18n"

import {
  activityAction,
  activityActor,
  activityTarget,
} from "./console-activity-format"
import {
  CONSOLE_TREND_DAYS,
  consoleGone,
  consoleKeys,
  fetchConsoleOverview,
  type ConsoleAttention,
  type ConsoleOperator,
  type ConsoleOverview as Overview,
  type ConsoleTrendDay,
  type ConsoleTrendDays,
} from "./console-api"
import {
  formatConsoleDate,
  formatConsoleNumber,
  formatRelativeTime,
  useConsoleWords,
  type ConsoleWords,
} from "./console-format"
import { ConsoleFacts } from "./console-facts"
import { consoleViewSearch } from "./console-register"
import { useConsoleEnded } from "./console-session"
import { useNow } from "./use-now"

/**
 * Console › Overview: what needs someone now, the shop and people counts,
 * sign-ups and active shops per day, and the latest Console activity. Every
 * figure is a count read from the database; nothing is estimated.
 */
export function ConsoleOverview({ operator }: { operator: ConsoleOperator }) {
  const words = useConsoleWords()
  const { t } = words
  const ended = useConsoleEnded()
  const [days, setDays] = useState<ConsoleTrendDays>(30)
  const overview = useQuery({
    queryKey: consoleKeys.overview(days),
    queryFn: ({ signal }) => fetchConsoleOverview(days, signal),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
    retry: false,
  })
  const gone = consoleGone(overview.error)
  useEffect(() => {
    if (gone) ended()
  }, [ended, gone])

  return (
    <div className="flex min-w-0 flex-col gap-8">
      <WorkspaceToolbar
        title={t("console.nav.overview")}
        titleIcon={DashboardSquare01Icon}
        moreLabel={t("console.overview.more")}
        moreActions={[
          {
            label: t("console.overview.refresh"),
            onSelect: () => void overview.refetch(),
          },
        ]}
      />
      {overview.isPending || gone ? (
        <LoadingBlock label={t("console.overview.loading")} />
      ) : overview.isError && !overview.data ? (
        <ErrorAlert
          error={overview.error}
          title={t("console.overview.loadFailed")}
          onRetry={() => void overview.refetch()}
          isRetrying={overview.isFetching}
        />
      ) : (
        <>
          <AttentionList
            attention={{
              ...overview.data.attention,
              backup: overview.data.system.backup === "ok" ? 0 : 1,
              credentials_due: overview.data.system.credentials_due,
            }}
            words={words}
            timeZone={operator.time_zone}
          />
          <Counts overview={overview.data} words={words} />
          <Trend
            trend={overview.data.trend}
            days={days}
            onDays={setDays}
            words={words}
          />
          <Recent overview={overview.data} words={words} />
        </>
      )}
    </div>
  )
}

/** The attention counts plus the system checks, each as a count. */
type AttentionCounts = ConsoleAttention & {
  backup: number
  credentials_due: number
}

type AttentionItem = {
  key: keyof AttentionCounts
  one: MessageKey
  many: MessageKey
  /** Opens the list behind the count; the item is plain text without one. */
  link?: (className: string, children: ReactNode) => ReactNode
}

const ATTENTION: readonly AttentionItem[] = [
  {
    key: "waiting",
    one: "console.overview.attention.waitingOne",
    many: "console.overview.attention.waitingMany",
    link: (className, children) => (
      <Link
        to="/console"
        search={consoleViewSearch("waiting")}
        className={className}
      >
        {children}
      </Link>
    ),
  },
  {
    key: "failed_creation",
    one: "console.overview.attention.failedOne",
    many: "console.overview.attention.failedMany",
    link: (className, children) => (
      <Link
        to="/console"
        search={consoleViewSearch("failed")}
        className={className}
      >
        {children}
      </Link>
    ),
  },
  {
    key: "support_open",
    one: "console.overview.attention.supportOne",
    many: "console.overview.attention.supportMany",
    link: (className, children) => (
      <Link to="/console/support" className={className}>
        {children}
      </Link>
    ),
  },
  {
    key: "stalled",
    one: "console.overview.attention.stalledOne",
    many: "console.overview.attention.stalledMany",
    link: (className, children) => (
      <Link
        to="/console"
        search={consoleViewSearch("stalled")}
        className={className}
      >
        {children}
      </Link>
    ),
  },
  {
    key: "people_locked",
    one: "console.overview.attention.lockedOne",
    many: "console.overview.attention.lockedMany",
    link: (className, children) => (
      <Link to="/console/sign-ins" className={className}>
        {children}
      </Link>
    ),
  },
  {
    key: "emails_failed_week",
    one: "console.overview.attention.emailsOne",
    many: "console.overview.attention.emailsMany",
    link: (className, children) => (
      <Link to="/console/email" className={className}>
        {children}
      </Link>
    ),
  },
  {
    key: "invitations_expiring",
    one: "console.overview.attention.invitationsOne",
    many: "console.overview.attention.invitationsMany",
  },
  {
    key: "shops_at_member_limit",
    one: "console.overview.attention.atLimitOne",
    many: "console.overview.attention.atLimitMany",
    link: (className, children) => (
      <Link to="/console/plans" className={className}>
        {children}
      </Link>
    ),
  },
  {
    key: "backup",
    one: "console.overview.attention.backup",
    many: "console.overview.attention.backup",
    link: (className, children) => (
      <Link to="/console/system" className={className}>
        {children}
      </Link>
    ),
  },
  {
    key: "credentials_due",
    one: "console.overview.attention.credentialsOne",
    many: "console.overview.attention.credentialsMany",
    link: (className, children) => (
      <Link to="/console/system" className={className}>
        {children}
      </Link>
    ),
  },
]

const ROW =
  "flex min-h-11 min-w-0 items-center gap-3 px-3 py-2 text-sm md:min-h-9"
const LINK_ROW = `${ROW} outline-hidden hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset`

function AttentionList({
  attention,
  words: { t, language },
  timeZone,
}: {
  attention: AttentionCounts
  words: ConsoleWords
  timeZone: string
}) {
  const titleId = useId()
  const items = ATTENTION.filter((item) => Number(attention[item.key]) > 0)
  return (
    <section aria-labelledby={titleId} className="flex min-w-0 flex-col gap-3">
      <SectionTitle id={titleId} size="sm">
        {t("console.overview.attention")}
      </SectionTitle>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("console.overview.attention.none")}
        </p>
      ) : (
        <ul className="flex min-w-0 flex-col divide-y rounded-lg border">
          {items.map((item) => {
            const count = Number(attention[item.key])
            const text = t(count === 1 ? item.one : item.many, { count })
            const oldest =
              item.key === "waiting" && attention.oldest_waiting_at
                ? t("console.overview.attention.oldest", {
                    date: formatConsoleDate(
                      attention.oldest_waiting_at,
                      language,
                      timeZone
                    ),
                  })
                : null
            const body = (
              <>
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{text}</span>
                  {oldest ? (
                    <span className="ms-2 text-muted-foreground">{oldest}</span>
                  ) : null}
                </span>
                {item.link ? (
                  <HugeiconsIcon
                    icon={ArrowRight01Icon}
                    strokeWidth={2}
                    className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
                    aria-hidden="true"
                  />
                ) : null}
              </>
            )
            return (
              <li key={item.key}>
                {item.link ? (
                  item.link(LINK_ROW, body)
                ) : (
                  <div className={ROW}>{body}</div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function Counts({
  overview,
  words: { t, language },
}: {
  overview: Overview
  words: ConsoleWords
}) {
  const { shops, people, signups } = overview
  return (
    <div className="grid min-w-0 grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-3">
      <ConsoleFacts
        title={t("console.overview.shops")}
        rows={[
          {
            label: t("console.overview.shops.waiting"),
            value: formatConsoleNumber(shops.waiting, language),
          },
          {
            label: t("console.overview.shops.setup"),
            value: formatConsoleNumber(shops.setup, language),
          },
          {
            label: t("console.overview.shops.approved"),
            value: formatConsoleNumber(shops.approved, language),
          },
          {
            label: t("console.overview.shops.declined"),
            value: formatConsoleNumber(shops.declined, language),
          },
          {
            label: t("console.overview.shops.suspended"),
            value: formatConsoleNumber(shops.suspended, language),
          },
          {
            label: t("console.overview.shops.failed"),
            value: formatConsoleNumber(shops.failed, language),
          },
        ]}
      />
      <ConsoleFacts
        title={t("console.overview.people")}
        rows={[
          {
            label: t("console.overview.people.now"),
            value: formatConsoleNumber(people.signed_in_now, language),
          },
          {
            label: t("console.overview.people.day"),
            value: formatConsoleNumber(people.active_day, language),
          },
          {
            label: t("console.overview.people.week"),
            value: formatConsoleNumber(people.active_week, language),
          },
          {
            label: t("console.overview.people.month"),
            value: formatConsoleNumber(people.active_month, language),
          },
        ]}
      />
      <ConsoleFacts
        title={t("console.overview.signups")}
        rows={[
          {
            label: t("console.overview.signups.thisWeek"),
            value: formatConsoleNumber(signups.this_week, language),
          },
          {
            label: t("console.overview.signups.lastWeek"),
            value: formatConsoleNumber(signups.last_week, language),
          },
        ]}
      />
    </div>
  )
}

function Trend({
  trend,
  days,
  onDays,
  words,
}: {
  trend: ConsoleTrendDay[]
  days: ConsoleTrendDays
  onDays: (days: ConsoleTrendDays) => void
  words: ConsoleWords
}) {
  const { t } = words
  const titleId = useId()
  return (
    <section aria-labelledby={titleId} className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <SectionTitle id={titleId} size="sm">
          {t("console.overview.trend")}
        </SectionTitle>
        <ToggleGroup
          variant="outline"
          aria-label={t("console.overview.trend.days")}
          value={[String(days)]}
          onValueChange={(next) => {
            const chosen = CONSOLE_TREND_DAYS.find(
              (option) => String(option) === next[0]
            )
            if (chosen) onDays(chosen)
          }}
        >
          {CONSOLE_TREND_DAYS.map((option) => (
            <ToggleGroupItem key={option} value={String(option)}>
              {t("console.overview.trend.option", { count: option })}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-2">
        <DayBars
          title={t("console.overview.trend.signups")}
          days={trend.map((day) => ({ day: day.day, value: day.signups }))}
          words={words}
        />
        <DayBars
          title={t("console.overview.trend.activeShops")}
          days={trend.map((day) => ({ day: day.day, value: day.active_shops }))}
          words={words}
        />
      </div>
    </section>
  )
}

/** A Qatar calendar day (YYYY-MM-DD) as the operator reads dates. */
function dayLabel(day: string, { language }: ConsoleWords): string {
  // Noon UTC is the same calendar day in every zone from UTC-11 to UTC+11.
  return formatConsoleDate(`${day}T12:00:00Z`, language, "UTC")
}

/**
 * One measure per day as bars in the primary colour, from zero, oldest on
 * the left. Pointing at a bar reads its day and value in the line above; a
 * day not counted yet has no bar. Screen readers get the same numbers as a
 * table.
 */
function DayBars({
  title,
  days,
  words,
}: {
  title: string
  days: { day: string; value: number | null }[]
  words: ConsoleWords
}) {
  const { t, language } = words
  const titleId = useId()
  const [active, setActive] = useState<number | null>(null)
  const peak = Math.max(0, ...days.map((day) => day.value ?? 0))
  const shown = active === null ? null : days[active]
  const readout = shown
    ? shown.value === null
      ? t("console.overview.trend.notCounted", {
          date: dayLabel(shown.day, words),
        })
      : t("console.overview.trend.value", {
          date: dayLabel(shown.day, words),
          count: formatConsoleNumber(shown.value, language),
        })
    : t("console.overview.trend.peak", {
        count: formatConsoleNumber(peak, language),
      })

  return (
    <figure aria-labelledby={titleId} className="flex min-w-0 flex-col gap-2">
      <figcaption className="flex min-w-0 items-baseline justify-between gap-3 text-sm">
        <span id={titleId} className="font-medium">
          {title}
        </span>
        <span
          className="truncate text-muted-foreground tabular-nums"
          aria-hidden="true"
        >
          {readout}
        </span>
      </figcaption>
      <div
        dir="ltr"
        aria-hidden="true"
        className={`flex h-32 min-w-0 items-end border-b ${days.length > 45 ? "gap-px" : "gap-0.5"}`}
        onPointerLeave={() => setActive(null)}
      >
        {days.map((day, index) => (
          <div
            key={day.day}
            className="flex h-full min-w-0 flex-1 items-end"
            onPointerEnter={() => setActive(index)}
          >
            {day.value !== null && day.value > 0 ? (
              <div
                className="h-(--bar-height) w-full rounded-t-sm bg-primary data-[dim=true]:opacity-40"
                data-dim={active !== null && active !== index}
                style={
                  {
                    "--bar-height": `${(day.value / Math.max(peak, 1)) * 100}%`,
                  } as CSSProperties
                }
              />
            ) : null}
          </div>
        ))}
      </div>
      {days.length > 0 ? (
        <div
          dir="ltr"
          aria-hidden="true"
          className="flex justify-between text-xs text-muted-foreground"
        >
          <span>{dayLabel(days[0].day, words)}</span>
          <span>{dayLabel(days[days.length - 1].day, words)}</span>
        </div>
      ) : null}
      <table className="sr-only">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">{t("console.overview.trend.day")}</th>
            <th scope="col">{title}</th>
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr key={day.day}>
              <th scope="row">{dayLabel(day.day, words)}</th>
              <td>
                {day.value === null
                  ? t("console.overview.trend.notCountedCell")
                  : formatConsoleNumber(day.value, language)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}

function Recent({
  overview,
  words,
}: {
  overview: Overview
  words: ConsoleWords
}) {
  const { t } = words
  const titleId = useId()
  const now = useNow()
  return (
    <section aria-labelledby={titleId} className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <SectionTitle id={titleId} size="sm">
          {t("console.overview.recent")}
        </SectionTitle>
        <Link
          to="/console/activity"
          className="text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          {t("console.overview.recent.all")}
        </Link>
      </div>
      {overview.recent.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("console.overview.recent.none")}
        </p>
      ) : (
        <ul className="flex min-w-0 flex-col divide-y rounded-lg border">
          {overview.recent.map((entry) => {
            const target = activityTarget(entry)
            return (
              <li
                key={entry.audit_id}
                className={`${ROW} flex-wrap justify-between gap-y-0.5`}
              >
                <span className="min-w-0">
                  <span className="font-medium">
                    {activityAction(entry, t)}
                  </span>
                  {target ? (
                    <span className="text-muted-foreground" dir="auto">
                      {` · ${target}`}
                    </span>
                  ) : null}
                </span>
                <span className="text-muted-foreground">
                  {[
                    activityActor(entry, t),
                    formatRelativeTime(entry.occurred_at, now, words),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

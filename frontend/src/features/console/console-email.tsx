import { Mail01Icon } from "@hugeicons/core-free-icons"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useEffect, useId, useRef, useState } from "react"
import { toast } from "@/lib/toast"

import { errorMessage } from "@/components/form-utils"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { RecordRow, RecordSection } from "@/components/record-profile"
import {
  RecordsTable,
  type RecordsTableColumn,
} from "@/components/records-table"
import { TextCell } from "@/components/register-cells"
import { TablePager } from "@/components/table-pager"
import { Badge } from "@/components/ui/badge"
import { SectionTitle } from "@/components/workspace-heading"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { useTablePaging } from "@/lib/register-state"

import {
  consoleGone,
  consoleKeys,
  fetchConsoleEmail,
  sendConsoleTestEmail,
  type ConsoleEmailPurpose,
  type ConsoleFailedEmail,
  type ConsoleOperator,
} from "./console-api"
import {
  formatConsoleDateTime,
  formatConsoleNumber,
  readableValue,
  useConsoleWords,
} from "./console-format"
import { useConsoleEnded } from "./console-session"
import { MAIL_MODE_KEYS } from "./console-system-words"

type PurposeRow = ConsoleEmailPurpose & { id: string }
type ShopRow = {
  id: string
  business_id: string
  shop_name: string
  used: number
}

/**
 * Console › Email: whether mail is on, the day's sends against the shared
 * quota and the staff budget, each kind of email this week, the shops using
 * the staff budget and the emails that could not be sent (open the shop to
 * send the person a new link). A test email goes to the operator.
 */
export function ConsoleEmail({ operator }: { operator: ConsoleOperator }) {
  const { t, language } = useConsoleWords()
  const ended = useConsoleEnded()
  const queryClient = useQueryClient()
  const email = useQuery({
    queryKey: consoleKeys.email,
    queryFn: ({ signal }) => fetchConsoleEmail(signal),
    refetchInterval: 60_000,
    retry: false,
  })
  const gone = consoleGone(email.error)
  useEffect(() => {
    if (gone) ended()
  }, [ended, gone])
  const [sending, setSending] = useState(false)
  const testKey = useRef(crypto.randomUUID())
  const kindsId = useId()
  const shopsId = useId()
  const failedId = useId()

  async function sendTest() {
    setSending(true)
    try {
      const result = await sendConsoleTestEmail(testKey.current)
      testKey.current = crypto.randomUUID()
      toast.success(t("console.email.test.sent", { email: result.sent_to }))
      await queryClient.invalidateQueries({ queryKey: consoleKeys.email })
    } catch (error) {
      if (consoleGone(error)) ended()
      else
        toast.error(t("console.email.test.failed"), {
          description: errorMessage(error),
        })
    } finally {
      setSending(false)
    }
  }

  const purposeColumns: RecordsTableColumn<PurposeRow>[] = [
    {
      id: "purpose",
      header: t("console.email.kind"),
      width: "identity",
      cell: (row) => <TextCell value={readableValue(row.purpose)} />,
    },
    {
      id: "sent",
      header: t("console.email.sent"),
      numeric: true,
      cell: (row) => formatConsoleNumber(row.sent, language),
    },
    {
      id: "waiting",
      header: t("console.email.waiting"),
      numeric: true,
      hideOnMobile: true,
      cell: (row) => formatConsoleNumber(row.waiting, language),
    },
    {
      id: "failed",
      header: t("console.email.failed"),
      numeric: true,
      cell: (row) => formatConsoleNumber(row.failed, language),
    },
  ]

  const shopColumns: RecordsTableColumn<ShopRow>[] = [
    {
      id: "shop",
      header: t("console.email.shop"),
      width: "identity",
      cell: (row) => (
        <Link
          to="/console/$businessId"
          params={{ businessId: row.business_id }}
          className="truncate underline-offset-4 hover:underline"
        >
          {row.shop_name}
        </Link>
      ),
    },
    {
      id: "used",
      header: t("console.email.shopUsed"),
      numeric: true,
      cell: (row) =>
        t("console.email.ofLimit", {
          used: formatConsoleNumber(row.used, language),
          limit: formatConsoleNumber(email.data?.shop_share ?? 0, language),
        }),
    },
  ]

  const failedColumns: RecordsTableColumn<ConsoleFailedEmail>[] = [
    {
      id: "recipient",
      header: t("console.email.recipient"),
      width: "identity",
      cell: (row) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate">
            <bdi>{row.recipient}</bdi>
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {readableValue(row.purpose)}
          </span>
        </span>
      ),
    },
    {
      id: "why",
      header: t("console.email.why"),
      hideOnMobile: true,
      cell: (row) => (
        <span className="flex min-w-0 items-center gap-2">
          <Badge variant="secondary">
            {t(
              row.status === "expired"
                ? "console.email.status.expired"
                : "console.email.status.dead"
            )}
          </Badge>
          {row.last_error ? (
            <TextCell value={readableValue(row.last_error)} />
          ) : null}
        </span>
      ),
    },
    {
      id: "when",
      header: t("console.email.when"),
      hideOnMobile: true,
      cell: (row) => (
        <span className="whitespace-nowrap tabular-nums">
          {formatConsoleDateTime(row.created_at, language, operator.time_zone)}
        </span>
      ),
    },
    {
      id: "open",
      header: t("console.email.openShop"),
      kind: "actions",
      cell: (row) =>
        row.business_id ? (
          <Link
            to="/console/$businessId"
            params={{ businessId: row.business_id }}
            aria-label={t("console.email.openShopFor", {
              name: row.shop_name ?? row.business_id,
            })}
            className="text-sm whitespace-nowrap underline-offset-4 hover:underline"
          >
            {row.shop_name ?? t("console.email.openShop")}
          </Link>
        ) : (
          "—"
        ),
    },
  ]

  const mailOff = email.data?.mail === "off"
  // The two lists that grow with the shops page like every Console register.
  const failedPaging = useTablePaging({
    rows: email.data?.failed ?? [],
    storageKey: "kawave.console.email.failed",
  })
  const { area: failedArea } = failedPaging
  const shopsPaging = useTablePaging({
    rows: (email.data?.staff_shops ?? []).map((row) => ({
      ...row,
      id: row.business_id,
    })),
    storageKey: "kawave.console.email.shops",
  })
  const { area: shopsArea } = shopsPaging

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WorkspaceToolbar
        titleBand
        title={t("console.nav.email")}
        titleIcon={Mail01Icon}
        moreLabel={t("console.email.more")}
        moreActions={[
          {
            label: t("console.email.refresh"),
            onSelect: () => void email.refetch(),
          },
        ]}
        primaryAction={{
          label: t("console.email.test"),
          shortLabel: t("console.email.testShort"),
          disabled: !email.data || mailOff,
          pending: sending,
          onClick: () => void sendTest(),
        }}
      />
      {email.isPending || gone ? (
        <LoadingBlock label={t("console.email.loading")} />
      ) : email.isError && !email.data ? (
        <ErrorAlert
          error={email.error}
          title={t("console.email.loadFailed")}
          onRetry={() => void email.refetch()}
          isRetrying={email.isFetching}
        />
      ) : (
        <>
          <RecordSection title={t("console.email.today")}>
            <RecordRow
              label={t("console.email.mail")}
              hint={mailOff ? t("console.email.offHint") : null}
            >
              {t(MAIL_MODE_KEYS[email.data.mail])}
            </RecordRow>
            <RecordRow label={t("console.email.quota")}>
              {t("console.email.ofLimit", {
                used: formatConsoleNumber(email.data.quota.used, language),
                limit: formatConsoleNumber(email.data.quota.limit, language),
              })}
            </RecordRow>
            <RecordRow
              label={t("console.email.staff")}
              hint={t("console.email.shopShare", {
                count: email.data.shop_share,
              })}
            >
              {t("console.email.ofLimit", {
                used: formatConsoleNumber(email.data.staff.used, language),
                limit: formatConsoleNumber(email.data.staff.limit, language),
              })}
            </RecordRow>
            <RecordRow
              label={t("console.email.pending")}
              hint={
                email.data.oldest_pending_at
                  ? t("console.email.oldest", {
                      date: formatConsoleDateTime(
                        email.data.oldest_pending_at,
                        language,
                        operator.time_zone
                      ),
                    })
                  : null
              }
            >
              {formatConsoleNumber(email.data.pending, language)}
            </RecordRow>
          </RecordSection>
          <section
            aria-labelledby={failedId}
            className="flex min-w-0 flex-col gap-3"
          >
            <SectionTitle id={failedId} size="sm">
              {t("console.email.notSent")}
            </SectionTitle>
            {email.data.failed.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("console.email.notSent.none")}
              </p>
            ) : (
              <div ref={failedArea} className="flex flex-col">
                <RecordsTable
                  fit={false}
                  density="register"
                  rows={failedPaging.rows}
                  columns={failedColumns}
                  caption={t("console.email.notSent.caption")}
                  pinFirstColumn
                  pager={<TablePager {...failedPaging.pager} />}
                />
              </div>
            )}
          </section>
          <section
            aria-labelledby={kindsId}
            className="flex min-w-0 flex-col gap-3"
          >
            <SectionTitle id={kindsId} size="sm">
              {t("console.email.kinds")}
            </SectionTitle>
            {email.data.by_purpose.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("console.email.kinds.none")}
              </p>
            ) : (
              <RecordsTable
                fit={false}
                density="register"
                rows={email.data.by_purpose.map((row) => ({
                  ...row,
                  id: row.purpose,
                }))}
                columns={purposeColumns}
                caption={t("console.email.kinds.caption")}
                pinFirstColumn
              />
            )}
          </section>
          <section
            aria-labelledby={shopsId}
            className="flex min-w-0 flex-col gap-3"
          >
            <SectionTitle id={shopsId} size="sm">
              {t("console.email.shops")}
            </SectionTitle>
            {email.data.staff_shops.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("console.email.shops.none")}
              </p>
            ) : (
              <div ref={shopsArea} className="flex flex-col">
                <RecordsTable
                  fit={false}
                  density="register"
                  rows={shopsPaging.rows}
                  columns={shopColumns}
                  caption={t("console.email.shops.caption")}
                  pinFirstColumn
                  pager={<TablePager {...shopsPaging.pager} />}
                />
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}

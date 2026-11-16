import {
  Alert02Icon,
  Calendar03Icon,
  Mail01Icon,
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
} from "@/components/database/database-cells"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  makeView,
  type DatabaseColumn,
} from "@/components/database/database-model"
import { errorMessage } from "@/components/form-utils"
import { IconTile } from "@/components/icon-tile"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { RecordRow, RecordSection } from "@/components/record-profile"
import { ACTION_CHIP_CLASS } from "@/components/record-sheet-model"
import { ActionChipLabel } from "@/components/record-sheet-parts"
import { Badge } from "@/components/ui/badge"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import type { Translate } from "@/lib/i18n/i18n"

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
  type ConsoleWords,
} from "./console-format"
import { byInstant } from "./console-database-model"
import { ConsoleList } from "./console-list"
import { ConsoleChips } from "./console-peek"
import { consoleRoleMay } from "./console-role"
import { useConsoleEnded } from "./console-session"
import { MAIL_MODE_KEYS } from "./console-system-words"

const FAILED_VIEWS_STORAGE_KEY = "kawave.console.email.failed.views.v1"
const KINDS_VIEWS_STORAGE_KEY = "kawave.console.email.kinds.views.v1"
const SHOPS_VIEWS_STORAGE_KEY = "kawave.console.email.shops.views.v1"

type PurposeRow = ConsoleEmailPurpose & { id: string }
type StaffShop = { business_id: string; shop_name: string; used: number }

function tile(icon: typeof Mail01Icon) {
  return (
    <IconTile size="xs">
      <HugeiconsIcon icon={icon} aria-hidden="true" className="size-4" />
    </IconTile>
  )
}

function oneView(id: string, name: string) {
  return [makeView({ id, name, layout: "table" })]
}

function purposeColumns({
  t,
  language,
}: ConsoleWords): DatabaseColumn<PurposeRow>[] {
  const number = (label: string, id: "sent" | "waiting" | "failed") =>
    ({
      id,
      label,
      type: "number",
      icon: Mail01Icon,
      width: 130,
      numeric: true,
      sortable: true,
      value: (row: PurposeRow) => row[id],
      preview: (row: PurposeRow) => formatConsoleNumber(row[id], language),
      cell: (row: PurposeRow) => (
        <DatabaseReadCell numeric>
          {formatConsoleNumber(row[id], language)}
        </DatabaseReadCell>
      ),
    }) satisfies DatabaseColumn<PurposeRow>
  return [
    {
      id: "purpose",
      type: "text",
      label: t("console.email.kind"),
      icon: Tag01Icon,
      width: 240,
      title: true,
      sortable: true,
      value: (row) => readableValue(row.purpose),
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {tile(Tag01Icon)}
          <DatabaseTextCell
            title
            value={readableValue(row.purpose)}
            label={t("console.email.kind")}
            wrapped={wrapped}
          />
        </span>
      ),
    },
    number(t("console.email.sent"), "sent"),
    number(t("console.email.waiting"), "waiting"),
    number(t("console.email.failed"), "failed"),
  ]
}

function staffShopColumns(
  { t, language }: ConsoleWords,
  limit: number
): DatabaseColumn<StaffShop>[] {
  const used = (row: StaffShop) =>
    t("console.email.ofLimit", {
      used: formatConsoleNumber(row.used, language),
      limit: formatConsoleNumber(limit, language),
    })
  return [
    {
      id: "shop",
      type: "text",
      label: t("console.email.shop"),
      icon: Store01Icon,
      width: 260,
      title: true,
      sortable: true,
      value: (row) => row.shop_name,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {tile(Store01Icon)}
          <DatabaseTextCell
            title
            value={row.shop_name}
            label={t("console.email.shop")}
            wrapped={wrapped}
          />
        </span>
      ),
    },
    {
      id: "used",
      type: "number",
      label: t("console.email.shopUsed"),
      icon: Mail01Icon,
      width: 170,
      numeric: true,
      sortable: true,
      value: (row) => row.used,
      preview: used,
      cell: (row) => <DatabaseReadCell numeric>{used(row)}</DatabaseReadCell>,
    },
  ]
}

function failedColumns(
  { t, language }: ConsoleWords,
  timeZone: string
): DatabaseColumn<ConsoleFailedEmail>[] {
  const why = (row: ConsoleFailedEmail) =>
    [
      t(
        row.status === "expired"
          ? "console.email.status.expired"
          : "console.email.status.dead"
      ),
      row.last_error ? readableValue(row.last_error) : "",
    ]
      .filter(Boolean)
      .join(" · ")
  const when = (row: ConsoleFailedEmail) =>
    formatConsoleDateTime(row.created_at, language, timeZone)
  return [
    {
      id: "recipient",
      type: "email",
      label: t("console.email.recipient"),
      icon: UserCircleIcon,
      width: 260,
      title: true,
      sortable: true,
      value: (row) => row.recipient,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {tile(Alert02Icon)}
          <DatabaseTextCell
            title
            value={row.recipient}
            label={t("console.email.recipient")}
            wrapped={wrapped}
            type="email"
          />
        </span>
      ),
    },
    {
      id: "purpose",
      type: "select",
      label: t("console.email.kind"),
      icon: Tag01Icon,
      width: 200,
      value: (row) => readableValue(row.purpose),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {readableValue(row.purpose)}
        </DatabaseReadCell>
      ),
    },
    {
      id: "why",
      type: "text",
      label: t("console.email.why"),
      icon: Alert02Icon,
      width: 260,
      value: why,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <span className="flex min-w-0 items-center gap-2">
            <Badge variant="secondary">
              {t(
                row.status === "expired"
                  ? "console.email.status.expired"
                  : "console.email.status.dead"
              )}
            </Badge>
            {row.last_error ? (
              <span className="truncate">{readableValue(row.last_error)}</span>
            ) : null}
          </span>
        </DatabaseReadCell>
      ),
    },
    {
      id: "when",
      type: "date",
      compare: byInstant((row: ConsoleFailedEmail) => row.created_at),
      label: t("console.email.when"),
      icon: Calendar03Icon,
      width: 190,
      sortable: true,
      value: (row) => row.created_at,
      preview: when,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>{when(row)}</DatabaseReadCell>
      ),
    },
    {
      id: "shop",
      type: "text",
      label: t("console.email.openShop"),
      icon: Store01Icon,
      width: 200,
      value: (row) => row.shop_name ?? "",
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{row.shop_name ?? ""}</bdi>
        </DatabaseReadCell>
      ),
    },
  ]
}

/** The chip that opens a shop's page, named for the shop. */
function OpenShopChip({
  businessId,
  name,
  t,
}: {
  businessId: string
  name: string
  t: Translate
}) {
  return (
    <ConsoleChips label={t("console.email.openShop")}>
      <Link
        to="/console/$businessId"
        params={{ businessId }}
        aria-label={t("console.email.openShopFor", { name })}
        className={ACTION_CHIP_CLASS}
      >
        <ActionChipLabel
          icon={Store01Icon}
          label={t("console.email.openShop")}
        />
      </Link>
    </ConsoleChips>
  )
}

/**
 * Console › Email: whether mail is on, the day's sends against the shared
 * quota and the staff budget, each kind of email this week, the shops using
 * the staff budget and the emails that could not be sent (open the shop to
 * send the person a new link). A test email goes to the operator.
 */
export function ConsoleEmail({ operator }: { operator: ConsoleOperator }) {
  const words = useConsoleWords()
  const { t, language } = words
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
  // One peek at a time across the three lists.
  const [peek, setPeek] = useState<{
    list: "failed" | "kinds" | "shops"
    id: string
  } | null>(null)
  const peekProps = (list: "failed" | "kinds" | "shops") => ({
    peekId: peek?.list === list ? peek.id : null,
    onPeekChange: (id: string | null) => setPeek(id ? { list, id } : null),
  })
  const testKey = useRef(crypto.randomUUID())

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

  const mailOff = email.data?.mail === "off"
  const failedCols = useMemo(
    () => failedColumns(words, operator.time_zone),
    [words, operator.time_zone]
  )
  const purposeCols = useMemo(() => purposeColumns(words), [words])
  const shopCols = useMemo(
    () => staffShopColumns(words, email.data?.shop_share ?? 0),
    [words, email.data?.shop_share]
  )
  const failedViews = useMemo(
    () => oneView("all", t("console.email.notSent.caption")),
    [t]
  )
  const kindViews = useMemo(
    () => oneView("all", t("console.email.kinds.caption")),
    [t]
  )
  const shopViews = useMemo(
    () => oneView("all", t("console.email.shops.caption")),
    [t]
  )
  const purposeRows = useMemo(
    () =>
      (email.data?.by_purpose ?? []).map((row) => ({
        ...row,
        id: row.purpose,
      })),
    [email.data]
  )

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
        primaryAction={
          // A Viewer cannot send one, so the button is not shown.
          consoleRoleMay(operator.role, "email.test")
            ? {
                label: t("console.email.test"),
                shortLabel: t("console.email.testShort"),
                disabled: !email.data || mailOff,
                pending: sending,
                onClick: () => void sendTest(),
              }
            : null
        }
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
          <ConsoleList<ConsoleFailedEmail>
            section
            label="Console emails not sent"
            title={t("console.email.notSent")}
            titleIcon={Mail01Icon}
            noun={["email", "emails"]}
            storageKey={FAILED_VIEWS_STORAGE_KEY}
            defaults={failedViews}
            columns={failedCols}
            rows={email.data.failed}
            {...peekProps("failed")}
            rowId={(row) => row.id}
            rowLabel={(row) => row.recipient}
            face={(row): DatabaseFace => ({
              title: row.recipient,
              leading: tile(Alert02Icon),
              subtitle: readableValue(row.purpose),
            })}
            searchText={(row) =>
              `${row.recipient} ${row.purpose} ${row.shop_name ?? ""}`
            }
            emptyIcon={Mail01Icon}
            emptyTitle={t("console.email.notSent.none")}
            peek={{
              noun: "email",
              label: (row) =>
                `${row.recipient}, ${t("console.email.notSent.caption")}`,
              title: (row) => row.recipient,
              titleLabel: t("console.email.recipient"),
              propertiesLabel: t("console.email.notSent.caption"),
              leading: tile(Alert02Icon),
              chips: (row) =>
                row.business_id ? (
                  <OpenShopChip
                    businessId={row.business_id}
                    name={row.shop_name ?? row.business_id}
                    t={t}
                  />
                ) : undefined,
            }}
          />
          <ConsoleList<PurposeRow>
            section
            label="Console emails by kind"
            title={t("console.email.kinds")}
            titleIcon={Mail01Icon}
            noun={["kind", "kinds"]}
            storageKey={KINDS_VIEWS_STORAGE_KEY}
            defaults={kindViews}
            columns={purposeCols}
            rows={purposeRows}
            {...peekProps("kinds")}
            rowId={(row) => row.id}
            rowLabel={(row) => readableValue(row.purpose)}
            face={(row): DatabaseFace => ({
              title: readableValue(row.purpose),
              leading: tile(Tag01Icon),
            })}
            searchText={(row) => row.purpose}
            emptyIcon={Mail01Icon}
            emptyTitle={t("console.email.kinds.none")}
            peek={{
              noun: "kind",
              label: (row) =>
                `${readableValue(row.purpose)}, ${t("console.email.kinds.caption")}`,
              title: (row) => readableValue(row.purpose),
              titleLabel: t("console.email.kind"),
              propertiesLabel: t("console.email.kinds.caption"),
              leading: tile(Tag01Icon),
            }}
          />
          <ConsoleList<StaffShop>
            section
            label="Console staff emails by shop"
            title={t("console.email.shops")}
            titleIcon={Store01Icon}
            noun={["shop", "shops"]}
            storageKey={SHOPS_VIEWS_STORAGE_KEY}
            defaults={shopViews}
            columns={shopCols}
            rows={email.data.staff_shops}
            {...peekProps("shops")}
            rowId={(row) => row.business_id}
            rowLabel={(row) => row.shop_name}
            face={(row): DatabaseFace => ({
              title: row.shop_name,
              leading: tile(Store01Icon),
            })}
            searchText={(row) => row.shop_name}
            emptyIcon={Store01Icon}
            emptyTitle={t("console.email.shops.none")}
            peek={{
              noun: "shop",
              label: (row) =>
                `${row.shop_name}, ${t("console.email.shops.caption")}`,
              title: (row) => row.shop_name,
              titleLabel: t("console.email.shop"),
              propertiesLabel: t("console.email.shops.caption"),
              leading: tile(Store01Icon),
              chips: (row) => (
                <OpenShopChip
                  businessId={row.business_id}
                  name={row.shop_name}
                  t={t}
                />
              ),
            }}
          />
        </>
      )}
    </div>
  )
}

import {
  Calendar03Icon,
  CheckmarkCircle02Icon,
  GiftIcon,
  HashtagIcon,
  Money03Icon,
  PencilEdit02Icon,
  SparklesIcon,
  Store01Icon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useEffect, useMemo, useState } from "react"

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
import { databaseTone } from "@/components/database/database-status"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { NotAdded, RecordRow, RecordSection } from "@/components/record-profile"
import { ACTION_CHIP_CLASS } from "@/components/record-sheet-model"
import { ActionChipLabel } from "@/components/record-sheet-parts"
import { Button } from "@/components/ui/button"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import type { Translate } from "@/lib/i18n/i18n"

import { AiTile } from "./console-ai-fields"
import {
  aiAmount,
  aiCost,
  aiLastDay,
  aiMonthsLabel,
  AI_NOTHING,
  aiPlanPrice,
  aiRequestText,
  aiShopRows,
  AI_STATUS_KEYS,
  aiStatusLabel,
  AI_STATUS_TONES,
  AI_STATUSES,
  aiTermLabel,
  type AiShopRow,
  type AiTerm,
} from "./console-ai-model"
import {
  AiGiftSheet,
  AiPaymentSheet,
  type AiActionShop,
} from "./console-ai-payment"
import {
  AiPlanSheet,
  AiServiceSheet,
  type AiPlanEditing,
} from "./console-ai-setup"
import {
  consoleGone,
  consoleKeys,
  fetchConsoleAi,
  type ConsoleAiPlan,
  type ConsoleAiRequest,
  type ConsoleAiView,
  type ConsoleOperator,
} from "./console-api"
import { toneOption, type ConsoleFilter } from "./console-database-model"
import {
  formatConsoleDate,
  formatConsoleNumber,
  useConsoleWords,
  type ConsoleWords,
} from "./console-format"
import { ConsoleList } from "./console-list"
import { ConsoleChipButton, ConsoleChips } from "./console-peek"
import { useConsoleEnded } from "./console-session"
import { useNow } from "./use-now"

const SHOPS_VIEWS_STORAGE_KEY = "kawave.console.ai.shops.views.v1"
const PLANS_VIEWS_STORAGE_KEY = "kawave.console.ai.plans.views.v1"

/** Who pays with their own key, and what any other shop is on or asked for. */
function planText(row: AiShopRow, t: Translate): string {
  if (row.request) return row.request.plan_name
  if (row.shop?.payer === "own_key") return t("console.ai.status.ownKey")
  return row.shop?.plan_name ?? AI_NOTHING
}

function paidForText(row: AiShopRow, t: Translate): string {
  if (row.request)
    return row.request.kind === "extra"
      ? t("console.ai.kind.extra")
      : aiTermLabel(row.request.months, t)
  return aiTermLabel(row.shop?.months ?? null, t)
}

function shopColumns(
  words: ConsoleWords,
  timeZone: string,
  now: number
): DatabaseColumn<AiShopRow>[] {
  const { t, language } = words
  const option = (row: AiShopRow): DatabaseOption => ({
    value: row.status,
    label: aiStatusLabel(row, now, t, timeZone),
    tone: databaseTone(AI_STATUS_TONES[row.status]),
  })
  const until = (row: AiShopRow) =>
    row.shop?.ends_at
      ? aiLastDay(row.shop.ends_at, language, timeZone)
      : AI_NOTHING
  const left = (row: AiShopRow) =>
    row.shop && row.shop.left !== null && row.shop.questions !== null
      ? t("console.ai.leftOf", {
          left: formatConsoleNumber(row.shop.left, language),
          questions: formatConsoleNumber(row.shop.questions, language),
        })
      : AI_NOTHING
  return [
    {
      id: "shop",
      type: "text",
      label: t("console.ai.shop"),
      icon: Store01Icon,
      width: 240,
      title: true,
      sortable: true,
      value: (row) => row.shop_name,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          <AiTile kind="shop" />
          <DatabaseTextCell
            title
            value={row.shop_name}
            label={t("console.ai.shop")}
            wrapped={wrapped}
          />
        </span>
      ),
    },
    {
      id: "plan",
      type: "text",
      label: t("console.ai.plan"),
      icon: SparklesIcon,
      width: 160,
      sortable: true,
      value: (row) => planText(row, t),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <bdi>{planText(row, t)}</bdi>
        </DatabaseReadCell>
      ),
    },
    {
      id: "paidFor",
      type: "text",
      label: t("console.ai.paidFor"),
      icon: Tag01Icon,
      width: 140,
      value: (row) => paidForText(row, t),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {paidForText(row, t)}
        </DatabaseReadCell>
      ),
    },
    {
      id: "paidUntil",
      type: "date",
      label: t("console.ai.paidUntil"),
      icon: Calendar03Icon,
      width: 150,
      sortable: true,
      value: (row) => row.shop?.ends_at ?? null,
      preview: until,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>{until(row)}</DatabaseReadCell>
      ),
    },
    {
      id: "left",
      type: "number",
      label: t("console.ai.left"),
      icon: HashtagIcon,
      width: 160,
      numeric: true,
      noSum: true,
      sortable: true,
      value: (row) => row.shop?.left ?? null,
      preview: left,
      cell: (row) => <DatabaseReadCell numeric>{left(row)}</DatabaseReadCell>,
    },
    {
      id: "status",
      type: "status",
      options: statusOptions(t),
      filterValue: (row: AiShopRow) => row.status,
      label: t("console.register.status"),
      icon: CheckmarkCircle02Icon,
      width: 180,
      filter: "status",
      value: (row) => option(row).label,
      preview: (row) => <OptionChip option={option(row)} />,
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <OptionChip option={option(row)} />
        </DatabaseReadCell>
      ),
    },
  ]
}

function statusOptions(t: Translate): DatabaseOption[] {
  return AI_STATUSES.map((status) =>
    toneOption(status, (value) => t(AI_STATUS_KEYS[value]), AI_STATUS_TONES)
  )
}

function shopFilters(t: Translate): ConsoleFilter<AiShopRow>[] {
  return [
    {
      id: "status",
      label: t("console.register.status"),
      icon: CheckmarkCircle02Icon,
      multiple: true,
      options: statusOptions(t),
      matches: (row, chosen) => chosen.includes(row.status),
    },
  ]
}

function planColumns(words: ConsoleWords): DatabaseColumn<ConsoleAiPlan>[] {
  const { t, language } = words
  const kind = (plan: ConsoleAiPlan) =>
    t(plan.kind === "extra" ? "console.ai.kind.extra" : "console.ai.kind.plan")
  const price = (months: AiTerm): DatabaseColumn<ConsoleAiPlan> => {
    // A pack has one price, whatever the length.
    const text = (plan: ConsoleAiPlan) => {
      const value =
        plan.kind === "extra" && months !== 1 ? null : aiPlanPrice(plan, months)
      return value === null ? AI_NOTHING : aiAmount(value, plan.currency)
    }
    return {
      id: `price${months}`,
      type: "text",
      label: aiMonthsLabel(months, t),
      icon: Money03Icon,
      width: 150,
      value: text,
      cell: (plan) => <DatabaseReadCell numeric>{text(plan)}</DatabaseReadCell>,
    }
  }
  const offered = (plan: ConsoleAiPlan): DatabaseOption => ({
    value: plan.offered ? "yes" : "no",
    label: t(plan.offered ? "console.ai.offered" : "console.ai.notOffered"),
    tone: databaseTone(plan.offered ? "success" : "muted"),
  })
  return [
    {
      id: "name",
      type: "text",
      label: t("console.plans.name"),
      icon: SparklesIcon,
      width: 220,
      title: true,
      sortable: true,
      value: (plan) => plan.name,
      cell: (plan, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          <AiTile kind="plan" />
          <DatabaseTextCell
            title
            value={plan.name}
            label={t("console.plans.name")}
            wrapped={wrapped}
          />
        </span>
      ),
    },
    {
      id: "kind",
      type: "text",
      label: t("console.ai.planForm.kind"),
      icon: Tag01Icon,
      width: 140,
      value: kind,
      cell: (plan, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>{kind(plan)}</DatabaseReadCell>
      ),
    },
    {
      id: "questions",
      type: "number",
      label: t("console.ai.questions"),
      icon: HashtagIcon,
      width: 130,
      numeric: true,
      noSum: true,
      sortable: true,
      value: (plan) => plan.questions,
      preview: (plan) => formatConsoleNumber(plan.questions, language),
      cell: (plan) => (
        <DatabaseReadCell numeric>
          {formatConsoleNumber(plan.questions, language)}
        </DatabaseReadCell>
      ),
    },
    price(1),
    price(6),
    price(12),
    {
      id: "offered",
      type: "status",
      options: (["yes", "no"] as const).map((value) =>
        offered({ offered: value === "yes" } as ConsoleAiPlan)
      ),
      filterValue: (plan: ConsoleAiPlan) => offered(plan).value,
      label: t("console.register.status"),
      icon: CheckmarkCircle02Icon,
      width: 140,
      value: (plan) => offered(plan).label,
      preview: (plan) => <OptionChip option={offered(plan)} />,
      cell: (plan, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          <OptionChip option={offered(plan)} />
        </DatabaseReadCell>
      ),
    },
  ]
}

/** What an owner asked to pay for and the code on their payment. */
function RequestFacts({
  request,
  timeZone,
  words: { t, language },
}: {
  request: ConsoleAiRequest
  timeZone: string
  words: ConsoleWords
}) {
  return (
    <RecordSection title={t("console.ai.request")}>
      <RecordRow label={t("console.ai.request.code")}>
        <bdi dir="ltr">{request.code}</bdi>
      </RecordRow>
      <RecordRow label={t("console.ai.request.for")}>
        {aiRequestText(request, t)}
      </RecordRow>
      <RecordRow label={t("console.ai.request.amount")}>
        <bdi dir="ltr">{aiAmount(request.amount, request.currency)}</bdi>
      </RecordRow>
      <RecordRow label={t("console.ai.request.asked")}>
        {formatConsoleDate(request.requested_at, language, timeZone)}
      </RecordRow>
    </RecordSection>
  )
}

/**
 * Console › AI: the shops using AI with those waiting for a payment first,
 * this month's use, what shops can buy and the settings every shop on
 * Kawave's key shares. Only a super admin records a payment, gives questions
 * or changes anything; everyone else reads it all.
 */
export function ConsoleAi({ operator }: { operator: ConsoleOperator }) {
  const words = useConsoleWords()
  const { t } = words
  const ended = useConsoleEnded()
  const canChange = operator.role === "super_admin"
  const ai = useQuery({
    queryKey: consoleKeys.ai,
    queryFn: ({ signal }) => fetchConsoleAi(signal),
    refetchInterval: 60_000,
    retry: false,
  })
  const now = useNow(ai.dataUpdatedAt)
  const gone = consoleGone(ai.error)
  useEffect(() => {
    if (gone) ended()
  }, [ended, gone])
  // One peek at a time across the two lists.
  const [peek, setPeek] = useState<{
    list: "shops" | "plans"
    id: string
  } | null>(null)
  const peekProps = (list: "shops" | "plans") => ({
    peekId: peek?.list === list ? peek.id : null,
    onPeekChange: (id: string | null) => setPeek(id ? { list, id } : null),
  })
  const [paying, setPaying] = useState<{ shop: AiActionShop | null } | null>(
    null
  )
  const [gifting, setGifting] = useState<AiActionShop | null>(null)
  const [editing, setEditing] = useState<AiPlanEditing | null>(null)
  const [changing, setChanging] = useState(false)

  const shopCols = useMemo(
    () => shopColumns(words, operator.time_zone, now),
    [now, operator.time_zone, words]
  )
  const filters = useMemo(() => shopFilters(t), [t])
  const planCols = useMemo(() => planColumns(words), [words])
  const shopViews = useMemo(
    () => [
      makeView({ id: "all", name: t("console.allShops"), layout: "table" }),
      makeView({
        id: "waiting",
        name: t("console.ai.status.waiting"),
        layout: "table",
        filters: { status: ["waiting"] },
      }),
    ],
    [t]
  )
  const planViews = useMemo(
    () => [
      makeView({ id: "all", name: t("console.ai.plans"), layout: "table" }),
    ],
    [t]
  )
  const shopRows = useMemo(
    () => (ai.data ? aiShopRows(ai.data.shops, ai.data.requests) : []),
    [ai.data]
  )
  const planRows = useMemo(
    () => [...(ai.data?.plans ?? [])].sort((a, b) => a.position - b.position),
    [ai.data]
  )

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WorkspaceToolbar
        titleBand
        title={t("console.nav.ai")}
        titleIcon={SparklesIcon}
        moreLabel={t("console.ai.more")}
        moreActions={[
          ...(canChange && ai.data
            ? [
                {
                  label: t("console.ai.planForm.new"),
                  onSelect: () =>
                    setEditing({
                      kind: "create",
                      position: (planRows.at(-1)?.position ?? 0) + 1,
                    }),
                },
              ]
            : []),
          {
            label: t("console.ai.refresh"),
            onSelect: () => void ai.refetch(),
          },
        ]}
        primaryAction={
          canChange
            ? {
                label: t("console.ai.payment.title"),
                shortLabel: t("console.ai.payment.short"),
                disabled: !ai.data,
                onClick: () => setPaying({ shop: null }),
              }
            : null
        }
      />
      {ai.isPending || gone ? (
        <LoadingBlock label={t("console.ai.loading")} />
      ) : ai.isError && !ai.data ? (
        <ErrorAlert
          error={ai.error}
          title={t("console.ai.loadFailed")}
          onRetry={() => void ai.refetch()}
          isRetrying={ai.isFetching}
        />
      ) : (
        <>
          <ConsoleList<AiShopRow>
            section
            label="Console AI shops"
            title={t("console.ai.shops")}
            titleIcon={Store01Icon}
            noun={["shop", "shops"]}
            storageKey={SHOPS_VIEWS_STORAGE_KEY}
            defaults={shopViews}
            columns={shopCols}
            filters={filters}
            rows={shopRows}
            {...peekProps("shops")}
            rowId={(row) => row.business_id}
            rowLabel={(row) => row.shop_name}
            face={(row): DatabaseFace => ({
              title: row.shop_name,
              leading: <AiTile kind="shop" />,
              subtitle: planText(row, t),
            })}
            searchText={(row) =>
              `${row.shop_name} ${planText(row, t)} ${row.request?.code ?? ""}`
            }
            emptyIcon={SparklesIcon}
            emptyTitle={t("console.ai.shops.none")}
            peek={{
              noun: "shop",
              label: (row) => `${row.shop_name}, ${t("console.ai.shops")}`,
              title: (row) => row.shop_name,
              titleLabel: t("console.ai.shop"),
              propertiesLabel: t("console.ai.shops"),
              leading: <AiTile kind="shop" />,
              chips: (row) => (
                <ConsoleChips label={t("console.ai.shops")}>
                  {canChange ? (
                    <>
                      <ConsoleChipButton
                        icon={Money03Icon}
                        label={t("console.ai.payment.title")}
                        accessibleLabel={t("console.ai.payment.titleFor", {
                          name: row.shop_name,
                        })}
                        onClick={() => setPaying({ shop: row })}
                      />
                      <ConsoleChipButton
                        icon={GiftIcon}
                        label={t("console.ai.gift.submit")}
                        accessibleLabel={t("console.ai.gift.title", {
                          name: row.shop_name,
                        })}
                        onClick={() => setGifting(row)}
                      />
                    </>
                  ) : null}
                  <Link
                    to="/console/$businessId"
                    params={{ businessId: row.business_id }}
                    aria-label={t("console.email.openShopFor", {
                      name: row.shop_name,
                    })}
                    className={ACTION_CHIP_CLASS}
                  >
                    <ActionChipLabel
                      icon={Store01Icon}
                      label={t("console.email.openShop")}
                    />
                  </Link>
                </ConsoleChips>
              ),
              sections: (row) =>
                row.request ? (
                  <RequestFacts
                    request={row.request}
                    timeZone={operator.time_zone}
                    words={words}
                  />
                ) : undefined,
            }}
          />
          <MonthFacts view={ai.data} words={words} />
          <ConsoleList<ConsoleAiPlan>
            section
            label="Console AI plans"
            title={t("console.ai.plans")}
            titleIcon={SparklesIcon}
            noun={["plan", "plans"]}
            storageKey={PLANS_VIEWS_STORAGE_KEY}
            defaults={planViews}
            columns={planCols}
            rows={planRows}
            {...peekProps("plans")}
            rowId={(plan) => plan.id}
            rowLabel={(plan) => plan.name}
            face={(plan): DatabaseFace => ({
              title: plan.name,
              leading: <AiTile kind="plan" />,
              muted: !plan.offered,
            })}
            rowMuted={(plan) => !plan.offered}
            searchText={(plan) => plan.name}
            emptyIcon={SparklesIcon}
            emptyTitle={t("console.ai.plans.none")}
            emptyNote={canChange ? t("console.ai.plans.noneHint") : undefined}
            readOnlyEmpty={!canChange}
            peek={{
              noun: "plan",
              label: (plan) => `${plan.name}, ${t("console.ai.plans")}`,
              title: (plan) => plan.name,
              titleLabel: t("console.plans.name"),
              propertiesLabel: t("console.ai.plans"),
              leading: <AiTile kind="plan" />,
              chips: (plan) =>
                canChange ? (
                  <ConsoleChips label={t("console.ai.plans")}>
                    <ConsoleChipButton
                      icon={PencilEdit02Icon}
                      label={t("console.plans.edit.title", {
                        name: plan.name,
                      })}
                      onClick={() => setEditing({ kind: "edit", plan })}
                    />
                  </ConsoleChips>
                ) : undefined,
            }}
          />
          <ServiceFacts
            view={ai.data}
            words={words}
            onChange={canChange ? () => setChanging(true) : null}
          />
          {canChange ? (
            <>
              <AiPaymentSheet
                shop={paying?.shop ?? null}
                open={paying !== null}
                onClose={() => setPaying(null)}
              />
              <AiGiftSheet shop={gifting} onClose={() => setGifting(null)} />
              <AiPlanSheet editing={editing} onClose={() => setEditing(null)} />
              <AiServiceSheet
                service={ai.data.service}
                open={changing}
                onClose={() => setChanging(false)}
              />
            </>
          ) : null}
        </>
      )}
    </div>
  )
}

/** Every shop's answered questions this month, what they cost and today's count. */
function MonthFacts({
  view: { month, service },
  words: { t, language },
}: {
  view: ConsoleAiView
  words: ConsoleWords
}) {
  return (
    <RecordSection title={t("console.ai.month.title")}>
      <RecordRow label={t("console.ai.questions")}>
        {formatConsoleNumber(month.questions, language)}
      </RecordRow>
      <RecordRow
        label={t("console.ai.month.cost")}
        hint={t("console.ai.month.costHint")}
      >
        {aiCost(month.cost_micros, language)}
      </RecordRow>
      <RecordRow label={t("console.ai.month.today")}>
        {t("console.ai.leftOf", {
          left: formatConsoleNumber(service.asked_today, language),
          questions: formatConsoleNumber(service.daily_questions, language),
        })}
      </RecordRow>
    </RecordSection>
  )
}

/** The shared settings; the keys only say whether the app has them. */
function ServiceFacts({
  view: { service },
  words: { t, language },
  onChange,
}: {
  view: ConsoleAiView
  words: ConsoleWords
  onChange: (() => void) | null
}) {
  const key = (set: boolean) =>
    t(set ? "console.ai.key.set" : "console.ai.key.notSet")
  return (
    <RecordSection title={t("console.ai.service.title")}>
      <RecordRow
        label={t("console.ai.service.state")}
        hint={service.paused ? t("console.ai.service.pausedHint") : null}
        actions={
          onChange ? (
            <Button variant="outline" size="sm" onClick={onChange}>
              {t("console.ai.service.changeShort")}
            </Button>
          ) : null
        }
      >
        {t(
          service.paused
            ? "console.ai.service.paused"
            : "console.ai.service.working"
        )}
      </RecordRow>
      <RecordRow label={t("console.ai.service.howToPay")}>
        {service.how_to_pay || (
          <NotAdded>{t("console.ai.service.howToPayNone")}</NotAdded>
        )}
      </RecordRow>
      <RecordRow
        label={t("console.ai.service.limit")}
        hint={t("console.ai.service.daily")}
      >
        {formatConsoleNumber(service.daily_questions, language)}
      </RecordRow>
      <RecordRow
        label={t("console.ai.key.kawave")}
        hint={t("console.ai.key.kawaveHint")}
      >
        {key(service.kawave_key_set)}
      </RecordRow>
      <RecordRow
        label={t("console.ai.key.seal")}
        hint={t("console.ai.key.sealHint")}
      >
        {key(service.seal_key_set)}
      </RecordRow>
    </RecordSection>
  )
}

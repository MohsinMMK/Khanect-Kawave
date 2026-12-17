import {
  ArrowTurnBackwardIcon,
  Calendar03Icon,
  CheckmarkCircle02Icon,
  HashtagIcon,
  Money03Icon,
  Note01Icon,
  SparklesIcon,
  Tag01Icon,
  UserCircleIcon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { useEffect, useState } from "react"

import {
  DatabaseReadCell,
  DatabaseStatusChip,
} from "@/components/database/database-cells"
import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import type { DatabaseColumn } from "@/components/database/database-model"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { RecordRow, RecordSection } from "@/components/record-profile"
import { SheetMoreMenu } from "@/components/record-sheet-parts"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { SectionTitle } from "@/components/workspace-heading"
import type { Translate } from "@/lib/i18n/i18n"
import { DEFAULT_SHOP_ZONE } from "@/lib/shop-time"

import {
  AI_ALLOWANCE_KEYS,
  AI_ALLOWANCE_TONES,
  aiAllowanceState,
  aiAmount,
  aiCost,
  aiLastDay,
  aiMethodLabel,
  AI_NOTHING,
  aiPaidUntil,
  AI_PAYER_KEYS,
  aiQuestionsLeft,
  aiRequestText,
  aiReversedIds,
  aiTermLabel,
} from "./console-ai-model"
import {
  AiGiftSheet,
  AiPaymentSheet,
  AiReverseDialog,
} from "./console-ai-payment"
import {
  consoleGone,
  consoleKeys,
  fetchConsoleShopAi,
  type ConsoleAiAllowance,
  type ConsoleAiPayment,
  type ConsoleShopAi,
} from "./console-api"
import {
  formatConsoleDate,
  formatConsoleNumber,
  useConsoleWords,
  type ConsoleWords,
} from "./console-format"
import { useConsoleEnded, useConsoleOperator } from "./console-session"
import { useNow } from "./use-now"

const ALLOWANCES_STORAGE_KEY = "kawave.console.shop-ai-allowances.v1"
const PAYMENTS_STORAGE_KEY = "kawave.console.shop-ai-payments.v1"

/**
 * One shop's AI: who pays, what is paid and left, the owner's open request,
 * this month's use, the questions given and every payment. A super admin
 * records a payment, gives questions and reverses a payment; others read.
 */
export function ShopAi({
  businessId,
  shopName,
}: {
  businessId: string
  shopName: string
}) {
  const { t } = useConsoleWords()
  const ended = useConsoleEnded()
  const ai = useQuery({
    queryKey: consoleKeys.shopAi(businessId),
    queryFn: ({ signal }) => fetchConsoleShopAi(businessId, signal),
    retry: false,
  })
  const gone = consoleGone(ai.error)
  useEffect(() => {
    if (gone) ended()
  }, [ended, gone])
  if (ai.isPending || gone)
    return <LoadingBlock label={t("console.ai.loading")} />
  if (ai.isError && !ai.data)
    return (
      <ErrorAlert
        error={ai.error}
        title={t("console.ai.loadFailed")}
        onRetry={() => void ai.refetch()}
        isRetrying={ai.isFetching}
      />
    )
  return (
    <ShopAiView
      businessId={businessId}
      shopName={shopName}
      ai={ai.data}
      loadedAt={ai.dataUpdatedAt}
    />
  )
}

function ShopAiView({
  businessId,
  shopName,
  ai,
  loadedAt,
}: {
  businessId: string
  shopName: string
  ai: ConsoleShopAi
  loadedAt: number
}) {
  const words = useConsoleWords()
  const { t, language } = words
  const operator = useConsoleOperator()
  const timeZone = operator?.time_zone ?? DEFAULT_SHOP_ZONE
  // What is paid for runs on the shop's clock, as its owner reads it.
  const shopZone = ai.time_zone ?? timeZone
  const canChange = operator?.role === "super_admin"
  const now = useNow(loadedAt)
  const [chosen, setChosen] = useState<"payment" | "gift" | null>(null)
  const [reversing, setReversing] = useState<ConsoleAiPayment | null>(null)
  const shop = { business_id: businessId, shop_name: shopName }
  const paidUntil = aiPaidUntil(ai.allowances, now)
  const request = ai.request

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <RecordSection title={t("console.nav.ai")}>
        <RecordRow label={t("console.ai.payer")}>
          {t(AI_PAYER_KEYS[ai.payer])}
        </RecordRow>
        {request ? (
          <RecordRow
            label={t("console.ai.request")}
            hint={t("console.ai.request.since", {
              code: request.code,
              date: formatConsoleDate(request.requested_at, language, timeZone),
            })}
          >
            {`${aiRequestText(request, t)} · ${aiAmount(request.amount, request.currency)}`}
          </RecordRow>
        ) : null}
        <RecordRow
          label={t("console.ai.paidUntil")}
          actions={
            canChange ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setChosen("payment")}
              >
                {t("console.ai.payment.title")}
              </Button>
            ) : null
          }
        >
          {paidUntil === null
            ? t("console.ai.paidNothing")
            : aiLastDay(paidUntil, language, shopZone)}
        </RecordRow>
        <RecordRow
          label={t("console.ai.questionsLeft")}
          actions={
            canChange ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setChosen("gift")}
              >
                {t("console.ai.gift.submit")}
              </Button>
            ) : null
          }
        >
          {formatConsoleNumber(aiQuestionsLeft(ai, now), language)}
        </RecordRow>
        {ai.included ? (
          <RecordRow label={t("console.ai.status.included")}>
            {t("console.ai.includedUse", {
              plan: ai.included.plan_name,
              used: formatConsoleNumber(ai.included.used, language),
              questions: formatConsoleNumber(ai.included.questions, language),
            })}
          </RecordRow>
        ) : null}
        <RecordRow label={t("console.ai.month.title")}>
          {t("console.ai.month.use", {
            count: formatConsoleNumber(ai.month.questions, language),
            cost: aiCost(ai.month.cost_micros, language),
          })}
        </RecordRow>
      </RecordSection>
      <div className="flex min-w-0 flex-col gap-1">
        <SectionTitle size="sm" level={3}>
          {t("console.ai.allowances")}
        </SectionTitle>
        <DatabaseInlineTable
          label={t("console.ai.allowances")}
          storageKey={ALLOWANCES_STORAGE_KEY}
          columns={allowanceColumns(words, shopZone, now)}
          rows={ai.allowances}
          rowId={(allowance) => allowance.id}
          rowLabel={(allowance) => allowanceName(allowance, t)}
          empty={t("console.ai.allowances.none")}
          stackOnPhones
        />
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <SectionTitle size="sm" level={3}>
          {t("console.ai.payments")}
        </SectionTitle>
        <DatabaseInlineTable
          label={t("console.ai.payments")}
          storageKey={PAYMENTS_STORAGE_KEY}
          columns={paymentColumns({
            words,
            timeZone,
            reversed: aiReversedIds(ai.payments),
            onReverse: canChange ? setReversing : null,
          })}
          rows={ai.payments}
          rowId={(payment) => payment.id}
          rowLabel={(payment) => paymentName(payment, t)}
          empty={t("console.ai.payments.none")}
          stackOnPhones
        />
      </div>
      {canChange ? (
        <>
          <AiPaymentSheet
            shop={shop}
            open={chosen === "payment"}
            onClose={() => setChosen(null)}
          />
          <AiGiftSheet
            shop={chosen === "gift" ? shop : null}
            onClose={() => setChosen(null)}
          />
          <AiReverseDialog
            shop={shop}
            payment={reversing}
            ai={ai}
            loadedAt={loadedAt}
            timeZone={shopZone}
            onClose={() => setReversing(null)}
          />
        </>
      ) : null}
    </div>
  )
}

/** The plan it came from, or what it is. */
function allowanceName(allowance: ConsoleAiAllowance, t: Translate): string {
  if (allowance.source === "gift") return t("console.ai.source.gift")
  if (allowance.source === "included") return t("console.ai.status.included")
  return (
    allowance.plan_name ??
    t(
      allowance.source === "extra"
        ? "console.ai.kind.extra"
        : "console.ai.kind.plan"
    )
  )
}

function paymentName(payment: ConsoleAiPayment, t: Translate): string {
  if (payment.kind === "reversal") return t("console.ai.payment.reversal")
  return (
    payment.plan_name ??
    t(
      payment.kind === "extra"
        ? "console.ai.kind.extra"
        : "console.ai.kind.plan"
    )
  )
}

function allowanceColumns(
  { t, language }: ConsoleWords,
  timeZone: string,
  now: number
): DatabaseColumn<ConsoleAiAllowance>[] {
  const left = (allowance: ConsoleAiAllowance) =>
    t("console.ai.leftOf", {
      left: formatConsoleNumber(
        Math.max(0, allowance.questions - allowance.used),
        language
      ),
      questions: formatConsoleNumber(allowance.questions, language),
    })
  const runs = (allowance: ConsoleAiAllowance) =>
    t("console.ai.allowance.dates", {
      start: formatConsoleDate(allowance.starts_at, language, timeZone),
      end: aiLastDay(allowance.ends_at, language, timeZone),
    })
  return [
    {
      id: "name",
      type: "text",
      label: t("console.ai.source"),
      icon: SparklesIcon,
      width: 180,
      title: true,
      value: (allowance) => allowanceName(allowance, t),
      cell: (allowance, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          <DatabaseReadCell wrapped={wrapped}>
            <bdi className="min-w-0 truncate">
              {allowanceName(allowance, t)}
            </bdi>
          </DatabaseReadCell>
        </span>
      ),
    },
    {
      id: "left",
      type: "number",
      label: t("console.ai.questionsLeft"),
      icon: HashtagIcon,
      width: 160,
      numeric: true,
      noSum: true,
      value: (allowance) => allowance.questions - allowance.used,
      preview: left,
      cell: (allowance) => (
        <DatabaseReadCell numeric>{left(allowance)}</DatabaseReadCell>
      ),
    },
    {
      id: "runs",
      type: "date",
      label: t("console.ai.allowance.when"),
      icon: Calendar03Icon,
      width: 250,
      value: (allowance) => allowance.starts_at,
      preview: runs,
      cell: (allowance, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>{runs(allowance)}</DatabaseReadCell>
      ),
    },
    {
      id: "state",
      type: "status",
      label: t("console.register.status"),
      icon: CheckmarkCircle02Icon,
      width: 140,
      value: (allowance) =>
        t(AI_ALLOWANCE_KEYS[aiAllowanceState(allowance, now)]),
      cell: (allowance, wrapped) => {
        const state = aiAllowanceState(allowance, now)
        return (
          <DatabaseReadCell wrapped={wrapped}>
            <DatabaseStatusChip tone={AI_ALLOWANCE_TONES[state]}>
              {t(AI_ALLOWANCE_KEYS[state])}
            </DatabaseStatusChip>
          </DatabaseReadCell>
        )
      },
    },
  ]
}

/** Every payment as recorded; a reversed one says so and offers nothing. */
function paymentColumns({
  words: { t, language },
  timeZone,
  reversed,
  onReverse,
}: {
  words: ConsoleWords
  timeZone: string
  reversed: ReadonlySet<string>
  onReverse: ((payment: ConsoleAiPayment) => void) | null
}): DatabaseColumn<ConsoleAiPayment>[] {
  const amount = (payment: ConsoleAiPayment) =>
    aiAmount(payment.amount, payment.currency)
  // The received date is a plain day, so it is read as one in every zone.
  const received = (payment: ConsoleAiPayment) =>
    formatConsoleDate(`${payment.received_on}T00:00:00Z`, language, "UTC")
  const text = (
    id: string,
    label: string,
    icon: typeof Note01Icon,
    width: number,
    value: (payment: ConsoleAiPayment) => string
  ): DatabaseColumn<ConsoleAiPayment> => ({
    id,
    type: "text",
    label,
    icon,
    width,
    value,
    cell: (payment, wrapped) => (
      <DatabaseReadCell wrapped={wrapped}>
        <bdi>{value(payment)}</bdi>
      </DatabaseReadCell>
    ),
  })
  return [
    {
      id: "name",
      type: "text",
      label: t("console.ai.payment.what"),
      icon: SparklesIcon,
      width: 220,
      title: true,
      value: (payment) => paymentName(payment, t),
      cell: (payment, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          <DatabaseReadCell wrapped={wrapped}>
            <bdi className="min-w-0 truncate">{paymentName(payment, t)}</bdi>
          </DatabaseReadCell>
          {reversed.has(payment.id) ? (
            <Badge variant="outline">{t("console.ai.payment.reversed")}</Badge>
          ) : null}
          {onReverse &&
          payment.kind !== "reversal" &&
          !reversed.has(payment.id) ? (
            <SheetMoreMenu
              label={t("console.ai.payment.menu", {
                name: paymentName(payment, t),
                amount: amount(payment),
              })}
            >
              <DropdownMenuGroup>
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => onReverse(payment)}
                >
                  <HugeiconsIcon
                    icon={ArrowTurnBackwardIcon}
                    aria-hidden="true"
                  />
                  {t("console.ai.reverse.submit")}
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </SheetMoreMenu>
          ) : null}
        </span>
      ),
    },
    {
      id: "amount",
      type: "text",
      label: t("console.ai.payment.amountPaid"),
      icon: Money03Icon,
      width: 150,
      value: amount,
      cell: (payment) => (
        <DatabaseReadCell numeric>{amount(payment)}</DatabaseReadCell>
      ),
    },
    text("paidFor", t("console.ai.paidFor"), Tag01Icon, 130, (payment) =>
      payment.kind === "plan" ? aiTermLabel(payment.months, t) : AI_NOTHING
    ),
    {
      id: "received",
      type: "date",
      label: t("console.ai.payment.received"),
      icon: Calendar03Icon,
      width: 150,
      value: (payment) => payment.received_on,
      preview: received,
      cell: (payment, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {received(payment)}
        </DatabaseReadCell>
      ),
    },
    text(
      "method",
      t("console.ai.payment.method"),
      Wallet01Icon,
      140,
      (payment) => aiMethodLabel(payment.method, t)
    ),
    text(
      "reference",
      t("console.ai.payment.reference"),
      Note01Icon,
      180,
      (payment) => payment.reference || AI_NOTHING
    ),
    text(
      "by",
      t("console.ai.payment.by"),
      UserCircleIcon,
      200,
      (payment) =>
        `${payment.operator_name} · ${formatConsoleDate(
          payment.created_at,
          language,
          timeZone
        )}`
    ),
  ]
}

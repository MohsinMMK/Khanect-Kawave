import { ArrowLeft01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useId, useState, type ReactNode } from "react"
import { toast } from "sonner"

import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import {
  SettingsGroup,
  SettingsList,
  SettingsListItem,
} from "@/components/settings-rows"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle, WorkspaceTitle } from "@/components/workspace-heading"
import type { StepUpProof } from "@/lib/google-sign-in"
import { useT } from "@/lib/i18n/i18n"

import { ApproveShopDialog } from "./approve-shop-dialog"
import { ConsoleUnavailable } from "./console-home"
import {
  CONSOLE_PAGE_REFRESH_MS,
  approveConsoleShop,
  consoleGone,
  consoleKeys,
  fetchConsoleShop,
  isWaitingForApproval,
  type ConsoleMember,
  type ConsoleShop,
  type ConsoleShopSetup,
} from "./console-api"
import {
  approvedViaLabel,
  businessTypeLabel,
  formatConsoleDate,
  formatConsoleDateTime,
  lastActiveLabel,
  lastActiveWhen,
  memberRoleLabel,
  memberStatusLabel,
  ownerWithEmail,
  shopBadges,
  taxStatusLabel,
  useConsoleWords,
  type ConsoleWords,
} from "./console-format"
import { useNow } from "./use-now"

function BackToShops() {
  const t = useT()
  return (
    <Button
      role="link"
      nativeButton={false}
      variant="ghost"
      size="sm"
      className="self-start"
      render={<Link to="/console" />}
    >
      <HugeiconsIcon
        icon={ArrowLeft01Icon}
        className="rtl:rotate-180"
        data-icon="inline-start"
        aria-hidden="true"
      />
      {t("console.allShops")}
    </Button>
  )
}

/**
 * One shop: how it stands, how it was set up and who uses it. The shop is
 * reread every 30 seconds and on window focus. Approving refreshes the list
 * and the shell's waiting count.
 */
export function ConsoleShopDetailPage({ businessId }: { businessId: string }) {
  const words = useConsoleWords()
  const { t } = words
  const now = useNow()
  const queryClient = useQueryClient()
  const [approving, setApproving] = useState(false)
  const detail = useQuery({
    queryKey: consoleKeys.shop(businessId),
    queryFn: ({ signal }) => fetchConsoleShop(businessId, signal),
    refetchInterval: (query) =>
      consoleGone(query.state.error) ? false : CONSOLE_PAGE_REFRESH_MS,
    refetchOnWindowFocus: (query) => !consoleGone(query.state.error),
    staleTime: 0,
    retry: false,
  })
  const data = detail.data

  async function approve(proof: StepUpProof) {
    const shop = data?.shop
    if (!shop) return
    const result = await approveConsoleShop(shop.business_id, proof)
    if (result.approved)
      toast.success(t("console.detail.approved", { name: shop.shop_name }))
    else toast.info(t("console.detail.alreadyApproved"))
    setApproving(false)
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: consoleKeys.shops }),
      queryClient.invalidateQueries({ queryKey: consoleKeys.summary }),
    ])
  }

  if (detail.isPending)
    return (
      <>
        <BackToShops />
        <LoadingBlock label={t("console.detail.loading")} />
      </>
    )

  // A shop is never deleted, so a 404 on a reread means the Console itself
  // is gone; on the first load it may also be a wrong shop id.
  if (data && consoleGone(detail.error))
    return (
      <>
        <BackToShops />
        <ConsoleUnavailable />
      </>
    )

  if (!data)
    return (
      <>
        <BackToShops />
        {consoleGone(detail.error) ? (
          <Empty variant="compact" kind="no-results">
            <EmptyHeader>
              <EmptyTitle>{t("console.detail.notFound")}</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : (
          <ErrorAlert
            error={detail.error}
            title={t("console.detail.loadFailed")}
            onRetry={() => void detail.refetch()}
            isRetrying={detail.isFetching}
          />
        )}
      </>
    )

  const { shop, setup, members } = data
  return (
    <>
      <BackToShops />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <WorkspaceTitle>{shop.shop_name}</WorkspaceTitle>
          <div className="flex flex-wrap items-center gap-2">
            {shopBadges(shop, t).map((badge) => (
              <Badge key={badge.label} variant={badge.variant}>
                {badge.label}
              </Badge>
            ))}
          </div>
        </div>
        {isWaitingForApproval(shop) ? (
          <Button type="button" onClick={() => setApproving(true)}>
            {t("console.approveShop")}
          </Button>
        ) : null}
      </div>
      {detail.isError ? (
        <ErrorAlert
          error={detail.error}
          title={t("console.detail.refreshFailed")}
          onRetry={() => void detail.refetch()}
          isRetrying={detail.isFetching}
        />
      ) : null}
      <ShopFacts shop={shop} now={now} words={words} />
      <SetupDetails setup={setup} words={words} />
      <ShopUsers members={members} now={now} words={words} />
      <ApproveShopDialog
        shop={shop}
        open={approving}
        onOpenChange={setApproving}
        approve={approve}
      />
    </>
  )
}

type Fact = { label: string; value: ReactNode; ltr?: boolean }

/** A titled part of the shop page. */
function FactSection({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  const titleId = `console-section-${useId().replace(/[^\w-]/g, "")}`
  return (
    <section aria-labelledby={titleId} className="flex min-w-0 flex-col gap-3">
      <SectionTitle id={titleId} level={2} size="sm">
        {title}
      </SectionTitle>
      {children}
    </section>
  )
}

/**
 * Read-only facts as a flat `RecordPanel` holding a description list, two
 * columns from the small breakpoint (DESIGN.md, Choosing the component).
 */
function FactList({ facts }: { facts: Fact[] }) {
  return (
    <RecordPanel
      render={<dl />}
      padding="default"
      spacing="default"
      className="grid sm:grid-cols-2"
    >
      {facts.map((fact) => (
        <div key={fact.label} className="min-w-0">
          <dt className="text-muted-foreground">{fact.label}</dt>
          <dd
            className="mt-1 min-w-0 break-words"
            dir={fact.ltr ? "ltr" : "auto"}
          >
            {fact.value}
          </dd>
        </div>
      ))}
    </RecordPanel>
  )
}

function ShopFacts({
  shop,
  now,
  words,
}: {
  shop: ConsoleShop
  now: number
  words: ConsoleWords
}) {
  const { t, language } = words
  const facts: Fact[] = [
    { label: t("console.detail.owner"), value: ownerWithEmail(shop) },
    {
      label: t("console.detail.users"),
      value: t("console.detail.usersActive", {
        active: shop.members_active,
        total: shop.members_total,
      }),
    },
    {
      label: t("console.detail.created"),
      value: formatConsoleDate(shop.created_at, language),
    },
    {
      label: t("console.detail.finishedSetup"),
      value: shop.setup_finished
        ? shop.requested_at
          ? formatConsoleDateTime(shop.requested_at, language)
          : t("console.detail.yes")
        : t("console.detail.notYet"),
    },
  ]
  if (shop.access_status === "approved")
    facts.push({
      label: t("console.detail.approvedFact"),
      value: `${
        shop.approved_at
          ? formatConsoleDateTime(shop.approved_at, language)
          : t("console.detail.yes")
      }${shop.approved_via ? ` · ${approvedViaLabel(shop.approved_via, t)}` : ""}`,
    })
  facts.push({
    label: t("console.detail.lastActive"),
    value: lastActiveWhen(shop.last_seen_at, now, words),
  })
  return (
    <FactSection title={t("console.detail.shop")}>
      <FactList facts={facts} />
    </FactSection>
  )
}

function SetupDetails({
  setup,
  words: { t },
}: {
  setup: ConsoleShopSetup | null
  words: ConsoleWords
}) {
  const notGiven = t("console.detail.notGiven")
  return (
    <FactSection title={t("console.detail.setup")}>
      {setup ? (
        <FactList
          facts={[
            {
              label: t("console.detail.businessType"),
              value: businessTypeLabel(setup.business_profile, t),
            },
            {
              label: t("console.detail.currency"),
              value: setup.base_currency,
              ltr: true,
            },
            {
              label: t("console.detail.taxStatus"),
              value: taxStatusLabel(setup.tax_status, t),
            },
            {
              label: t("console.detail.address"),
              value: setup.business_address || notGiven,
            },
            {
              label: t("console.detail.phone"),
              value: setup.business_phone || notGiven,
              ltr: Boolean(setup.business_phone),
            },
            {
              label: t("console.detail.email"),
              value: setup.business_email || notGiven,
              ltr: Boolean(setup.business_email),
            },
          ]}
        />
      ) : (
        <Empty variant="compact" kind="no-results">
          <EmptyHeader>
            <EmptyTitle>{t("console.detail.setupMissing")}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      )}
    </FactSection>
  )
}

function memberBadgeVariant(status: ConsoleMember["status"]) {
  return status === "active" ? "secondary" : "destructive"
}

function ShopUsers({
  members,
  now,
  words,
}: {
  members: ConsoleMember[]
  now: number
  words: ConsoleWords
}) {
  const { t, language } = words
  return (
    <SettingsGroup title={t("console.detail.users")}>
      {members.length === 0 ? (
        <Empty variant="compact" kind="no-results">
          <EmptyHeader>
            <EmptyTitle>{t("console.detail.noUsers")}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <SettingsList>
          {members.map((member) => (
            <SettingsListItem
              key={member.identity_id}
              title={
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="min-w-0 break-words">
                    {member.display_name || member.email}
                  </span>
                  <Badge variant={memberBadgeVariant(member.status)}>
                    {memberStatusLabel(member.status, t)}
                  </Badge>
                </span>
              }
              description={
                <>
                  <span className="block break-words">
                    {member.email} · {memberRoleLabel(member.role, t)}
                  </span>
                  <span className="block">
                    {t("console.detail.joined", {
                      date: formatConsoleDate(member.joined_at, language),
                    })}{" "}
                    · {lastActiveLabel(member.last_seen_at, now, words)}
                  </span>
                </>
              }
            />
          ))}
        </SettingsList>
      )}
    </SettingsGroup>
  )
}

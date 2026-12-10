import { useNewSale } from "@/features/sell/use-new-sale"
import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle } from "@/components/workspace-heading"
import {
  WorkspaceToolbar,
  type WorkspaceToolbarPrimaryAction,
} from "@/components/workspace-toolbar"
import { AmountFigure } from "@/components/money-text"
import { SetupChecklist } from "@/features/home/setup-checklist"
import { TableServiceTiles } from "@/features/home/table-service-tiles"
import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link, linkOptions } from "@tanstack/react-router"
import {
  Alert02Icon,
  ArrowRight01Icon,
  DeliveryTruck01Icon,
  FileDollarIcon,
  Home01Icon,
  Invoice01Icon,
  Package01Icon,
  ShoppingBag01Icon,
  ShoppingCart01Icon,
  SmartPhone01Icon,
  Store01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  fetchCashSessions,
  fetchHomeSummary,
  fetchOperationalAlerts,
  fetchOpenPeriods,
  fetchPeriods,
} from "@/lib/api"
import { shopFrom } from "@/lib/business-type"
import { useAuth } from "@/lib/auth"
import { useT } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import { settingsQueryOptions } from "@/lib/settings-query"
import { taxStatusLabel } from "@/lib/tax-status"
import { can } from "@/lib/permissions"
import { isBooksRole } from "@/lib/roles"
import { formatMoney } from "@/lib/money"
import { formatShop, shopToday } from "@/lib/shop-time"
import { readinessTarget } from "@/features/settings/settings-model"
import { newInvoiceLink } from "@/features/invoices/invoice-links"

/**
 * A Things-to-do action. Server hrefs are in-app paths with a query string,
 * so they go through the router; anything else stays a plain link.
 */
function AlertActionLink({ href, label }: { href: string; label: string }) {
  const className = `${buttonVariants({ variant: "link", size: "text-link" })} self-start`
  if (!href.startsWith("/") || href.startsWith("//")) {
    return (
      <a href={href} className={className}>
        {label}
      </a>
    )
  }
  const target = readinessTarget(href)
  return (
    <Link
      // Server hrefs are internal app paths; the route types are dynamic.
      to={target.to as never}
      search={target.search as never}
      className={className}
    >
      {label}
    </Link>
  )
}

/** The small kind tile in an info drawer's record header. */
function SheetTile({ icon }: { icon: typeof Store01Icon }) {
  return (
    <IconTile size="drawer">
      <HugeiconsIcon icon={icon} aria-hidden="true" className="size-5" />
    </IconTile>
  )
}

const numberFormat = new Intl.NumberFormat("en-GB")

// Home's shortcuts: each create opens the same form as the + menu.
const homeTaskLinks = {
  newInvoice: newInvoiceLink(),
  newQuote: linkOptions({ to: "/quotes/new", search: {} }),
  addCustomer: linkOptions({ to: "/customers", search: { create: true } }),
  customers: linkOptions({ to: "/customers" }),
  newPurchase: linkOptions({ to: "/purchases", search: { create: true } }),
  addItem: linkOptions({ to: "/catalog", search: { create: true } }),
  catalog: linkOptions({ to: "/catalog" }),
  addSupplier: linkOptions({ to: "/suppliers", search: { create: true } }),
  devices: linkOptions({ to: "/devices" }),
}
type HomeTaskLink = (typeof homeTaskLinks)[keyof typeof homeTaskLinks]

function TaskLink({
  title,
  description,
  icon,
  link,
  onAction,
}: {
  title: string
  description: string
  icon: typeof ShoppingCart01Icon
  onAction?: () => void
  link?: HomeTaskLink
}) {
  const content = (
    <>
      <HugeiconsIcon
        icon={icon}
        size={26}
        strokeWidth={1.6}
        className="shrink-0"
        aria-hidden="true"
      />
      <span className="min-w-0 md:flex-1">
        <span className="block text-sm font-medium">{title}</span>
        <span className="mt-1 hidden text-sm text-foreground/70 md:block">
          {description}
        </span>
      </span>
      <HugeiconsIcon
        icon={ArrowRight01Icon}
        size={18}
        className="hidden shrink-0 md:block rtl:rotate-180"
        aria-hidden="true"
      />
    </>
  )
  return (
    <RecordPanel
      variant="muted"
      layout="task"
      padding="tile"
      spacing="tile"
      interactive="tile"
      render={
        link ? <Link {...link} /> : <button type="button" onClick={onAction} />
      }
    >
      {content}
    </RecordPanel>
  )
}

export function HomePage() {
  const t = useT()
  const { openSale } = useNewSale()
  const { user } = useAuth()
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [alertsOpen, setAlertsOpen] = useState(false)
  const settings = useQuery(settingsQueryOptions())
  const devicesOn = shopFrom(settings.data).features.device_identity
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
  })
  const cash = useQuery({ queryKey: keys.cash, queryFn: fetchCashSessions })
  const operationalAlerts = useQuery({
    queryKey: keys.operationalAlerts,
    queryFn: fetchOperationalAlerts,
    enabled: Boolean(user),
  })
  const homeSummary = useQuery({
    queryKey: keys.homeSummary,
    queryFn: fetchHomeSummary,
    enabled: Boolean(user),
  })
  const openTill = cash.data?.find((session) => session.status === "open")
  const books = user ? isBooksRole(user.role) : false
  // Task links that start a recording follow the per-person permissions.
  const canRunTill = can(user, "sales_document_issue")
  const canAddParty = can(user, "party_write")
  const canRecordPurchase = can(user, "purchase_record")
  const canAddItems = can(user, "catalog_write")
  // The summary says whether to offer a first item or customer.
  // oxlint-disable-next-line react/purity -- Today in Qatar; a re-render that moves to a new day should use it.
  const today = new Date()
  // Books matter on Home only when no open period covers today in Qatar.
  const todayDate = shopToday(today)
  const todayPeriod = periods.data?.find(
    (period) => period.starts_on <= todayDate && todayDate <= period.ends_on
  )
  // A closed period over today needs reopening, not a new one; the new-period
  // suggestion skips years an existing period already covers.
  const allPeriods = useQuery({
    queryKey: keys.periods,
    queryFn: fetchPeriods,
    enabled: books && periods.isSuccess && !todayPeriod,
  })
  const closedTodayPeriod = todayPeriod
    ? undefined
    : allPeriods.data?.find(
        (period) => period.starts_on <= todayDate && todayDate <= period.ends_on
      )

  const periodLabel = periods.isPending
    ? t("home.period.checking")
    : periods.isError
      ? t("home.period.statusUnavailable")
      : todayPeriod
        ? t("home.period.openNamed", { name: todayPeriod.name })
        : closedTodayPeriod
          ? t("home.period.closedNamed", { name: closedTodayPeriod.name })
          : t("home.period.notOpen")
  const tillLabel = cash.isPending
    ? t("home.till.checking")
    : cash.isError
      ? t("home.till.statusUnavailable")
      : openTill
        ? t("home.till.open")
        : t("home.till.closed")
  const taxLabel = settings.data ? taxStatusLabel(settings.data, t) : undefined
  const alertCount = operationalAlerts.data?.reduce(
    (total, alert) => total + alert.count,
    0
  )
  const summaryUnavailable = homeSummary.isError
  const summaryPending = homeSummary.isPending
  const transactionsLabel = summaryPending
    ? "—"
    : summaryUnavailable
      ? t("home.unavailable")
      : numberFormat.format(homeSummary.data.transactions)
  const devicesLabel = summaryPending
    ? "—"
    : summaryUnavailable
      ? t("home.unavailable")
      : numberFormat.format(homeSummary.data.available_devices)
  const alertsLabel = operationalAlerts.isPending
    ? "—"
    : operationalAlerts.isError
      ? t("home.unavailable")
      : numberFormat.format(alertCount ?? 0)

  const primaryAction: WorkspaceToolbarPrimaryAction | null = periods.isPending
    ? {
        label: t("home.period.checking"),
        shortLabel: t("home.action.wait"),
        disabled: true,
        pending: true,
      }
    : periods.isError
      ? {
          label: t("home.action.retryPeriod"),
          shortLabel: t("home.action.retry"),
          pending: periods.isFetching,
          onClick: () => void periods.refetch(),
        }
      : !todayPeriod && books && closedTodayPeriod
        ? {
            label: t("home.action.reopenPeriod", {
              name: closedTodayPeriod.name,
            }),
            shortLabel: t("home.action.openPeriodShort"),
            render: (
              <Link
                to="/accounting"
                search={{ view: "periods", period: closedTodayPeriod.id }}
              />
            ),
          }
        : !todayPeriod && books
          ? {
              label: t("home.action.openPeriod", {
                year: todayDate.slice(0, 4),
              }),
              shortLabel: t("home.action.openPeriodShort"),
              render: <Link to="/accounting" search={{ task: "new-period" }} />,
            }
          : !todayPeriod
            ? null
            : cash.isPending
              ? {
                  label: t("home.till.checking"),
                  shortLabel: t("home.action.wait"),
                  disabled: true,
                  pending: true,
                }
              : cash.isError
                ? {
                    label: t("home.action.retryTill"),
                    shortLabel: t("home.action.retry"),
                    pending: cash.isFetching,
                    onClick: () => void cash.refetch(),
                  }
                : openTill || !canRunTill
                  ? {
                      label: t("shell.newSale"),
                      shortLabel: t("shell.newSaleShort"),
                      onClick: () => openSale(),
                    }
                  : {
                      label: t("home.action.openTill"),
                      shortLabel: t("home.till"),
                      render: (
                        <Link
                          to="/money"
                          search={{ task: "cash-shift", party: undefined }}
                        />
                      ),
                    }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <WorkspaceToolbar
        titleBand
        role="region"
        aria-label={t("home.header.region")}
        title={t("nav.today")}
        titleIcon={Home01Icon}
        moreActions={[
          {
            label: t("home.shopDetails"),
            onSelect: () => setDetailsOpen(true),
          },
        ]}
        primaryAction={primaryAction}
      />

      {periods.isSuccess && !todayPeriod ? (
        <Alert variant="warning">
          <AlertDescription>
            {t("home.period.explain")}
            {books ? null : <> {t("home.status.askToOpenPeriod")}</>}
          </AlertDescription>
        </Alert>
      ) : null}

      <SetupChecklist />

      <section
        aria-label={t("home.overview.region")}
        data-tour="overview"
        className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:gap-6"
      >
        <RecordPanel
          variant="muted"
          padding="roomy"
          spacing="default"
          className="flex min-h-40 items-center justify-between md:min-h-72 md:flex-col md:items-stretch lg:min-h-[23rem]"
        >
          <HugeiconsIcon
            icon={Invoice01Icon}
            size={56}
            strokeWidth={1.5}
            className="shrink-0 text-primary"
            aria-hidden="true"
          />
          <div className="min-w-0 text-end md:text-start">
            <SectionTitle>{t("home.overview.salesToday")}</SectionTitle>
            <p className="mt-1 md:mt-2">
              <AmountFigure>
                {summaryPending
                  ? t("home.overview.checking")
                  : summaryUnavailable
                    ? t("home.unavailable")
                    : formatMoney(homeSummary.data.sales_total)}
              </AmountFigure>
            </p>
            <p className="mt-3 hidden text-sm text-muted-foreground md:block">
              {t("home.overview.salesNote")}
            </p>
            {summaryUnavailable ? (
              <Button
                variant="link"
                size="text-link"
                className="mt-2"
                onClick={() => void homeSummary.refetch()}
              >
                {t("home.overview.retry")}
              </Button>
            ) : null}
          </div>
        </RecordPanel>
        <div className="grid gap-3">
          <RecordPanel
            className="flex min-h-24 items-center"
            spacing="summary"
            padding="roomy"
          >
            <HugeiconsIcon
              icon={ShoppingCart01Icon}
              size={28}
              strokeWidth={1.6}
              className="shrink-0"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <SectionTitle level={3} size="sm">
                {t("home.overview.salesCount")}
              </SectionTitle>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("home.overview.salesCountNote")}
              </p>
            </div>
            <strong className="max-w-36 text-end font-medium">
              <AmountFigure>{transactionsLabel}</AmountFigure>
            </strong>
          </RecordPanel>
          {devicesOn ? (
            <RecordPanel
              className="flex min-h-24 items-center"
              spacing="summary"
              padding="roomy"
            >
              <HugeiconsIcon
                icon={Package01Icon}
                size={28}
                strokeWidth={1.6}
                className="shrink-0"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <SectionTitle level={3} size="sm">
                  {t("home.overview.devices")}
                </SectionTitle>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t("home.overview.devicesNote")}
                </p>
              </div>
              <strong className="max-w-36 text-end font-medium">
                <AmountFigure>{devicesLabel}</AmountFigure>
              </strong>
            </RecordPanel>
          ) : null}
          <RecordPanel
            render={
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => setAlertsOpen(true)}
              />
            }
            className="flex min-h-24 w-full items-center text-start"
            interactive
            spacing="summary"
            padding="roomy"
          >
            <HugeiconsIcon
              icon={Alert02Icon}
              size={28}
              strokeWidth={1.6}
              className="shrink-0 text-warning-foreground"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <SectionTitle level={3} size="sm">
                {t("home.alerts.title")}
              </SectionTitle>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("home.alerts.note")}
              </p>
            </div>
            <strong className="max-w-36 text-end font-medium text-warning-foreground">
              <AmountFigure>{alertsLabel}</AmountFigure>
            </strong>
          </RecordPanel>
        </div>
      </section>

      {homeSummary.data?.table_service ? (
        <TableServiceTiles summary={homeSummary.data.table_service} />
      ) : null}

      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <section aria-labelledby="home-sales-heading">
          <SectionTitle id="home-sales-heading" className="mb-2">
            {t("home.sales.heading")}
          </SectionTitle>
          <div className="grid grid-cols-2 gap-2 md:flex md:flex-col md:gap-1">
            <TaskLink
              title={t("shell.newSale")}
              description={t("home.sales.newSaleNote")}
              icon={ShoppingCart01Icon}
              onAction={() => openSale()}
            />
            <TaskLink
              title={t("shell.newInvoice")}
              description={t("home.sales.newInvoiceNote")}
              icon={Invoice01Icon}
              link={homeTaskLinks.newInvoice}
            />
            <TaskLink
              title={t("shell.newQuote")}
              description={t("home.sales.newQuoteNote")}
              icon={FileDollarIcon}
              link={homeTaskLinks.newQuote}
            />
            {canAddParty ? (
              <TaskLink
                title={t("shell.addCustomer")}
                description={t("home.sales.addCustomerNote")}
                icon={UserGroupIcon}
                link={homeTaskLinks.addCustomer}
              />
            ) : (
              <TaskLink
                title={t("nav.customers")}
                description={t("home.sales.customersNote")}
                icon={UserGroupIcon}
                link={homeTaskLinks.customers}
              />
            )}
          </div>
        </section>
        <section aria-labelledby="home-stock-heading">
          <SectionTitle id="home-stock-heading" className="mb-2">
            {books || canAddParty
              ? t("home.stock.headingBooks")
              : t("home.stock.headingDevices")}
          </SectionTitle>
          <div className="grid grid-cols-2 gap-2 md:flex md:flex-col md:gap-1">
            {books && canRecordPurchase ? (
              <TaskLink
                title={t("shell.newPurchase")}
                description={t("home.stock.purchaseNote")}
                icon={ShoppingBag01Icon}
                link={homeTaskLinks.newPurchase}
              />
            ) : null}
            {books && canAddItems ? (
              <TaskLink
                title={t("shell.addItem")}
                description={t(
                  devicesOn
                    ? "home.stock.addItemNote"
                    : "home.stock.addItemNoteGeneral"
                )}
                icon={Package01Icon}
                link={homeTaskLinks.addItem}
              />
            ) : (
              <TaskLink
                title={t("home.stock.browseCatalog")}
                description={t("home.stock.catalogNote")}
                icon={Package01Icon}
                link={homeTaskLinks.catalog}
              />
            )}
            {canAddParty ? (
              <TaskLink
                title={t("shell.addSupplier")}
                description={t("home.stock.addSupplierNote")}
                icon={DeliveryTruck01Icon}
                link={homeTaskLinks.addSupplier}
              />
            ) : null}
            {books || !devicesOn ? null : (
              <TaskLink
                title={t("home.stock.devices")}
                description={t("home.stock.devicesNote")}
                icon={SmartPhone01Icon}
                link={homeTaskLinks.devices}
              />
            )}
          </div>
        </section>
      </div>

      <FormSheet
        open={alertsOpen}
        onOpenChange={setAlertsOpen}
        title={t("home.alerts.title")}
        description={t("home.alerts.description")}
        descriptionFit="yield"
        headerLayout="record"
        titleLeading={<SheetTile icon={Alert02Icon} />}
        size="profile"
        contentSizing="fill"
        mobileDrawerSize="tall"
        mobileClosePlacement="header"
        footer={null}
      >
        {operationalAlerts.isPending ? (
          <p className="text-sm text-muted-foreground">
            {t("home.alerts.checking")}
          </p>
        ) : operationalAlerts.isError ? (
          <Alert variant="destructive">
            <AlertDescription layout="inline-action">
              <span>{t("home.alerts.loadFailed")}</span>
              <Button
                variant="outline"
                onClick={() => void operationalAlerts.refetch()}
              >
                {t("home.alerts.reload")}
              </Button>
            </AlertDescription>
          </Alert>
        ) : operationalAlerts.data.length ? (
          // Each alert is a task (server title, sentence and action), not a
          // label and value, so it keeps the section shape without rows.
          <RecordSections>
            {operationalAlerts.data.map((alert) => (
              <section
                key={alert.id}
                aria-labelledby={`home-alert-${alert.id}`}
                className="flex min-w-0 flex-col gap-1 text-sm"
              >
                <div className="flex items-start justify-between gap-3">
                  <SectionTitle
                    id={`home-alert-${alert.id}`}
                    level={3}
                    size="sm"
                  >
                    {alert.title}
                  </SectionTitle>
                  <Badge variant="outline">{alert.count}</Badge>
                </div>
                <p className="text-foreground/70">{alert.description}</p>
                <AlertActionLink
                  href={alert.action_href}
                  label={alert.action_label}
                />
              </section>
            ))}
          </RecordSections>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t("home.alerts.empty")}
          </p>
        )}
      </FormSheet>

      <FormSheet
        open={detailsOpen}
        onOpenChange={setDetailsOpen}
        title={t("home.shopDetails")}
        description={settings.data?.shop_name || undefined}
        descriptionFit="yield"
        headerLayout="record"
        titleLeading={<SheetTile icon={Store01Icon} />}
        size="profile"
        contentSizing="fill"
        mobileDrawerSize="tall"
        mobileClosePlacement="header"
        footer={null}
      >
        <RecordSections>
          <RecordSection title={t("home.status.title")}>
            <RecordRow label={t("home.accountingPeriod")}>
              {periodLabel}
            </RecordRow>
            <RecordRow label={t("home.till")}>
              <span className="flex min-w-0 flex-col">
                <span>{tillLabel}</span>
                {openTill ? (
                  <span className="text-foreground/70">
                    {t("home.details.tillOpened", {
                      date: formatShop(openTill.opened_at),
                    })}
                  </span>
                ) : null}
              </span>
            </RecordRow>
            <RecordRow label={t("home.details.currency")}>
              {settings.data?.base_currency ?? (
                <NotAdded>
                  {settings.isPending
                    ? t("home.details.checkingStatus")
                    : t("home.unavailable")}
                </NotAdded>
              )}
            </RecordRow>
            <RecordRow label={t("home.details.tax")}>
              {settings.isPending || !taxLabel ? (
                <NotAdded>
                  {settings.isPending
                    ? t("home.details.checkingStatus")
                    : t("home.unavailable")}
                </NotAdded>
              ) : (
                <Badge variant="outline">{taxLabel}</Badge>
              )}
            </RecordRow>
          </RecordSection>
        </RecordSections>
      </FormSheet>
    </div>
  )
}

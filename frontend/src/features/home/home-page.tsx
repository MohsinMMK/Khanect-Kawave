import { useNewSale } from "@/features/sell/use-new-sale"
import { RecordPanel } from "@/components/ui/record-panel"
import {
  CenteredWorkspaceHeader,
  SectionTitle,
} from "@/components/workspace-heading"
import { AmountFigure } from "@/components/money-text"
import { SetupChecklist } from "@/features/home/setup-checklist"
import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import {
  Alert02Icon,
  ArrowDown01Icon,
  ArrowRight01Icon,
  ArrowRight02Icon,
  Invoice01Icon,
  Loading03Icon,
  Money01Icon,
  MoreVerticalIcon,
  Package01Icon,
  RefreshIcon,
  Search01Icon,
  ShoppingBag01Icon,
  ShoppingCart01Icon,
  SmartPhone01Icon,
  Store01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { FormSheet } from "@/components/form-sheet"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  fetchCashSessions,
  fetchHomeSummary,
  fetchOperationalAlerts,
  fetchParties,
  fetchOpenPeriods,
  fetchProducts,
  fetchSettings,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { useT } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import { can } from "@/lib/permissions"
import { isBooksRole } from "@/lib/roles"
import { formatQar } from "@/lib/money"

function HeaderActionContent({
  label,
  shortLabel,
  icon = ArrowRight02Icon,
}: {
  label: string
  shortLabel: string
  icon?: typeof ArrowRight02Icon
}) {
  return (
    <>
      <span className="sr-only">{label}</span>
      <span aria-hidden="true" className="md:hidden">
        {shortLabel}
      </span>
      <span aria-hidden="true" className="hidden md:inline">
        {label}
      </span>
      <HugeiconsIcon
        icon={icon}
        className="hidden md:inline rtl:rotate-180"
        aria-hidden="true"
      />
    </>
  )
}

function TaskLink({
  title,
  description,
  icon,
  to,
  search,
  onAction,
}: {
  title: string
  description: string
  icon: typeof ShoppingCart01Icon
  onAction?: () => void
  to?:
    | "/invoices"
    | "/money"
    | "/customers"
    | "/purchases"
    | "/devices"
    | "/catalog"
  search?: { task: "receipt"; party: undefined }
}) {
  const className =
    "group flex min-h-20 flex-col items-center justify-center gap-2 px-2 py-3 text-center transition-colors outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none md:min-h-22 md:flex-row md:justify-start md:gap-6 md:bg-transparent md:px-2 md:py-4 md:text-start"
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
        <span className="block text-sm font-medium md:text-base">{title}</span>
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
  return to ? (
    <RecordPanel
      variant="muted"
      render={<Link to={to} search={search} />}
      className={className}
    >
      {content}
    </RecordPanel>
  ) : (
    <RecordPanel
      variant="muted"
      render={<button type="button" onClick={onAction} />}
      className={className}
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
  const [statusOpen, setStatusOpen] = useState(false)
  const [alertsOpen, setAlertsOpen] = useState(false)
  const settings = useQuery({ queryKey: keys.settings, queryFn: fetchSettings })
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
  })
  const cash = useQuery({ queryKey: keys.cash, queryFn: fetchCashSessions })
  const products = useQuery({ queryKey: keys.products, queryFn: fetchProducts })
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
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
  const openPeriod = periods.data?.[0]
  const openTill = cash.data?.find((session) => session.status === "open")
  const books = user ? isBooksRole(user.role) : false
  // Task links that start a recording follow the per-person permissions.
  const canTakePayment = can(user, "customer_payment_record")
  const canAddParty = can(user, "party_write")
  const canRecordPurchase = can(user, "purchase_record")
  const canAddItems = can(user, "catalog_write")
  const catalogEmpty = products.isSuccess && products.data.length === 0
  const partiesEmpty = parties.isSuccess && parties.data.length === 0
  // oxlint-disable-next-line react/purity -- Today's date label; a re-render that moves to a new day should show it.
  const today = new Date()
  const dateLabel = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Qatar",
  }).format(today)

  const periodLabel = periods.isPending
    ? t("home.period.checking")
    : periods.isError
      ? t("home.period.statusUnavailable")
      : openPeriod
        ? t("home.period.openNamed", { name: openPeriod.name })
        : t("home.period.notOpen")
  const tillLabel = cash.isPending
    ? t("home.till.checking")
    : cash.isError
      ? t("home.till.statusUnavailable")
      : openTill
        ? t("home.till.open")
        : t("home.till.closed")
  const periodDotClass = periods.isError
    ? "bg-destructive"
    : periods.isPending
      ? "bg-muted-foreground"
      : openPeriod
        ? "bg-success"
        : "bg-warning"
  const tillDotClass = cash.isError
    ? "bg-destructive"
    : cash.isPending || !openPeriod
      ? "bg-muted-foreground"
      : openTill
        ? "bg-success"
        : "bg-warning"
  const compactPeriodLabel = periods.isPending
    ? t("home.period.checking")
    : periods.isError
      ? t("home.period.unavailableShort")
      : openPeriod
        ? t("home.period.openShort")
        : t("home.period.notOpenShort")
  const compactTillLabel = cash.isPending
    ? t("home.till.checking")
    : cash.isError
      ? t("home.till.unavailableShort")
      : openTill
        ? t("home.till.open")
        : t("home.till.closed")
  const statusDotClass =
    periods.isError || cash.isError
      ? "bg-destructive"
      : periods.isPending || cash.isPending
        ? "bg-muted-foreground"
        : openPeriod && openTill
          ? "bg-success"
          : "bg-warning"
  const taxStatus = settings.data?.tax_status
  const taxLabel =
    taxStatus === "not_configured"
      ? t("home.details.taxNotConfigured")
      : taxStatus?.replaceAll("_", " ")
  const alertCount = operationalAlerts.data?.reduce(
    (total, alert) => total + alert.count,
    0
  )
  const numberFormat = new Intl.NumberFormat("en-GB")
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

  return (
    <div className="flex min-w-0 flex-col gap-0">
      <CenteredWorkspaceHeader
        role="region"
        aria-label={t("home.header.region")}
        title={t("nav.home")}
        leading={
          <SidebarTrigger className="relative z-10 size-11 shrink-0 md:hidden print:hidden" />
        }
        afterTitle={
          <>
            <span
              aria-hidden="true"
              className="hidden h-6 w-px shrink-0 bg-border md:inline"
            />
            <time
              dir="ltr"
              className="hidden text-sm text-muted-foreground lg:inline"
            >
              {dateLabel}
            </time>
          </>
        }
        trailing={
          <div
            aria-label={t("home.header.statusAndActions")}
            className="relative z-10 ms-auto flex min-w-0 items-center justify-end gap-1 md:w-full md:flex-wrap md:justify-start md:gap-2 lg:w-auto lg:justify-end"
          >
            <Popover open={statusOpen} onOpenChange={setStatusOpen}>
              <PopoverTrigger
                render={
                  <Button
                    variant="outline"
                    size="header-status"
                    aria-label={t("home.status.trigger", {
                      period: periodLabel,
                      till: tillLabel,
                    })}
                  />
                }
              >
                <HugeiconsIcon
                  icon={MoreVerticalIcon}
                  size={22}
                  className="md:hidden"
                  aria-hidden="true"
                />
                <span
                  aria-hidden="true"
                  className={`hidden size-2.5 shrink-0 rounded-full md:inline ${statusDotClass}`}
                />
                <span className="hidden min-w-0 truncate text-sm md:inline">
                  {compactPeriodLabel} · {compactTillLabel}
                </span>
                <HugeiconsIcon
                  icon={ArrowDown01Icon}
                  size={16}
                  className="hidden shrink-0 text-muted-foreground md:inline"
                  aria-hidden="true"
                />
              </PopoverTrigger>
              <PopoverContent
                variant="compact-menu"
                align="end"
                sideOffset={8}
                className="w-72 max-w-[calc(100vw-2rem)]"
              >
                <PopoverTitle variant="compact">
                  {t("home.status.title")}
                </PopoverTitle>
                <dl className="mt-3 flex flex-col gap-3 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <dt className="text-muted-foreground">
                      {t("home.accountingPeriod")}
                    </dt>
                    <dd className="flex max-w-40 items-start gap-2 text-end font-medium">
                      <span
                        aria-hidden="true"
                        className={`mt-1 size-2 shrink-0 rounded-full ${periodDotClass}`}
                      />
                      <span>{periodLabel}</span>
                    </dd>
                  </div>
                  <div className="flex items-start justify-between gap-3">
                    <dt className="text-muted-foreground">{t("home.till")}</dt>
                    <dd className="flex max-w-40 items-start gap-2 text-end font-medium">
                      <span
                        aria-hidden="true"
                        className={`mt-1 size-2 shrink-0 rounded-full ${tillDotClass}`}
                      />
                      <span>{tillLabel}</span>
                    </dd>
                  </div>
                </dl>
                {periods.isSuccess && !openPeriod && !books ? (
                  <p className="mt-3 text-sm text-muted-foreground md:hidden">
                    {t("home.status.askToOpenPeriod")}
                  </p>
                ) : null}
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-3 w-full justify-start"
                  onClick={() => {
                    setStatusOpen(false)
                    setDetailsOpen(true)
                  }}
                >
                  <HugeiconsIcon icon={Store01Icon} aria-hidden="true" />
                  {t("home.shopDetails")}
                </Button>
              </PopoverContent>
            </Popover>
            {periods.isPending ? (
              <Button
                size="header-action"
                aria-label={t("home.period.checking")}
                disabled
              >
                <HeaderActionContent
                  label={t("home.period.checking")}
                  shortLabel={t("home.action.wait")}
                  icon={Loading03Icon}
                />
              </Button>
            ) : periods.isError ? (
              <Button
                size="header-action"
                aria-label={t("home.action.retryPeriod")}
                disabled={periods.isFetching}
                onClick={() => void periods.refetch()}
              >
                <HeaderActionContent
                  label={t("home.action.retryPeriod")}
                  shortLabel={t("home.action.retry")}
                  icon={RefreshIcon}
                />
              </Button>
            ) : !openPeriod && books ? (
              <Button
                size="header-action"
                aria-label={t("home.action.openPeriod")}
                nativeButton={false}
                render={
                  <Link to="/accounting" search={{ task: "new-period" }} />
                }
              >
                <HeaderActionContent
                  label={t("home.action.openPeriod")}
                  shortLabel={t("home.action.openPeriodShort")}
                />
              </Button>
            ) : !openPeriod ? (
              <span className="hidden max-w-40 text-sm text-foreground/70 md:inline">
                {t("home.action.askOwner")}
              </span>
            ) : cash.isPending ? (
              <Button
                size="header-action"
                aria-label={t("home.till.checking")}
                disabled
              >
                <HeaderActionContent
                  label={t("home.till.checking")}
                  shortLabel={t("home.action.wait")}
                  icon={Loading03Icon}
                />
              </Button>
            ) : cash.isError ? (
              <Button
                size="header-action"
                aria-label={t("home.action.retryTill")}
                disabled={cash.isFetching}
                onClick={() => void cash.refetch()}
              >
                <HeaderActionContent
                  label={t("home.action.retryTill")}
                  shortLabel={t("home.action.retry")}
                  icon={RefreshIcon}
                />
              </Button>
            ) : openTill ? (
              <Button
                size="header-action"
                aria-label={t("shell.newSale")}
                onClick={() => openSale()}
              >
                <HeaderActionContent
                  label={t("shell.newSale")}
                  shortLabel={t("shell.newSale")}
                />
              </Button>
            ) : (
              <Button
                size="header-action"
                aria-label={t("home.action.openTill")}
                nativeButton={false}
                render={
                  <Link
                    to="/money"
                    search={{ task: "cash", party: undefined }}
                  />
                }
              >
                <HeaderActionContent
                  label={t("home.action.openTill")}
                  shortLabel={t("home.till")}
                />
              </Button>
            )}
          </div>
        }
      />

      <SetupChecklist />

      <section
        aria-label={t("home.overview.region")}
        className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:gap-6"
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
                    : formatQar(homeSummary.data.sales_total)}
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
          <RecordPanel
            render={
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => setAlertsOpen(true)}
              />
            }
            className="flex min-h-24 w-full items-center text-start transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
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
              title={t("home.sales.invoices")}
              description={t("home.sales.invoicesNote")}
              icon={Invoice01Icon}
              to="/invoices"
            />
            {canTakePayment ? (
              <TaskLink
                title={t("home.sales.receipt")}
                description={t("home.sales.receiptNote")}
                icon={Money01Icon}
                to="/money"
                search={{ task: "receipt", party: undefined }}
              />
            ) : null}
            <TaskLink
              title={
                partiesEmpty && canAddParty
                  ? t("home.sales.addCustomers")
                  : books
                    ? t("home.sales.customerBalances")
                    : t("nav.customers")
              }
              description={
                partiesEmpty && canAddParty
                  ? t("home.sales.addCustomersNote")
                  : books
                    ? t("home.sales.customerBalancesNote")
                    : t("home.sales.customersNote")
              }
              icon={UserGroupIcon}
              to="/customers"
            />
          </div>
        </section>
        <section aria-labelledby="home-stock-heading">
          <SectionTitle id="home-stock-heading" className="mb-2">
            {books
              ? t("home.stock.headingBooks")
              : t("home.stock.headingDevices")}
          </SectionTitle>
          <div className="grid grid-cols-2 gap-2 md:flex md:flex-col md:gap-1">
            {books ? (
              <>
                {canRecordPurchase ? (
                  <TaskLink
                    title={t("home.stock.purchase")}
                    description={t("home.stock.purchaseNote")}
                    icon={ShoppingBag01Icon}
                    to="/purchases"
                  />
                ) : null}
                <TaskLink
                  title={
                    catalogEmpty && canAddItems
                      ? t("home.stock.addItems")
                      : t("home.stock.browseCatalog")
                  }
                  description={
                    catalogEmpty && canAddItems
                      ? t("home.addFirstProduct")
                      : t("home.stock.catalogNote")
                  }
                  icon={Package01Icon}
                  to="/catalog"
                />
              </>
            ) : (
              <TaskLink
                title={t("home.stock.browseCatalog")}
                description={t("home.stock.catalogNote")}
                icon={Package01Icon}
                to="/catalog"
              />
            )}
            <TaskLink
              title={t("home.stock.devices")}
              description={t("home.stock.devicesNote")}
              icon={SmartPhone01Icon}
              to="/devices"
            />
            <TaskLink
              title={t("home.stock.findImei")}
              description={t("home.stock.findImeiNote")}
              icon={Search01Icon}
              to="/devices"
            />
          </div>
        </section>
      </div>

      <FormSheet
        open={alertsOpen}
        onOpenChange={setAlertsOpen}
        title={t("home.alerts.title")}
        description={t("home.alerts.description")}
        footer={null}
      >
        {operationalAlerts.isPending ? (
          <p className="text-sm text-muted-foreground">
            {t("home.alerts.checking")}
          </p>
        ) : operationalAlerts.isError ? (
          <div role="alert" className="flex flex-col gap-3 text-sm">
            <p>{t("home.alerts.loadFailed")}</p>
            <Button
              variant="outline"
              onClick={() => void operationalAlerts.refetch()}
            >
              {t("home.tryAgain")}
            </Button>
          </div>
        ) : operationalAlerts.data.length ? (
          <ul className="flex flex-col gap-4">
            {operationalAlerts.data.map((alert) => (
              <li key={alert.id} className="flex flex-col gap-2">
                <div className="flex items-start justify-between gap-3">
                  <SectionTitle level={3} size="sm">
                    {alert.title}
                  </SectionTitle>
                  <Badge variant="outline">{alert.count}</Badge>
                </div>
                <p className="text-sm text-muted-foreground">
                  {alert.description}
                </p>
                <a
                  href={alert.action_href}
                  className="inline-block text-sm font-medium underline underline-offset-4"
                >
                  {alert.action_label}
                </a>
              </li>
            ))}
          </ul>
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
        description={settings.data?.shop_name ?? "Khanect Kawave"}
        footer={null}
      >
        <dl className="flex flex-col gap-6 text-sm">
          <div>
            <dt className="text-foreground/70">{t("home.accountingPeriod")}</dt>
            <dd className="mt-2 font-medium">{periodLabel}</dd>
          </div>
          <div>
            <dt className="text-foreground/70">{t("home.till")}</dt>
            <dd className="mt-2 font-medium">{tillLabel}</dd>
            {openTill ? (
              <dd className="mt-1 text-foreground/70">
                {t("home.details.tillOpened", {
                  date: new Intl.DateTimeFormat("en-GB", {
                    dateStyle: "medium",
                    timeStyle: "short",
                    timeZone: "Asia/Qatar",
                  }).format(new Date(openTill.opened_at)),
                })}
              </dd>
            ) : null}
          </div>
          <div>
            <dt className="text-foreground/70">{t("home.details.currency")}</dt>
            <dd className="mt-2 font-medium">
              {settings.data?.base_currency ?? t("home.unavailable")}
            </dd>
          </div>
          <div>
            <dt className="text-foreground/70">{t("home.details.tax")}</dt>
            <dd className="mt-2">
              <Badge variant="outline">
                {settings.isPending
                  ? t("home.details.checkingStatus")
                  : (taxLabel ?? t("home.unavailable"))}
              </Badge>
            </dd>
          </div>
        </dl>
      </FormSheet>
    </div>
  )
}

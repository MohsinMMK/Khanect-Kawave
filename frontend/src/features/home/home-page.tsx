import { useNewSale } from "@/features/sell/use-new-sale"
import { RecordPanel } from "@/components/ui/record-panel"
import { CenteredWorkspaceHeader } from "@/components/workspace-heading"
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
import { keys } from "@/lib/query-keys"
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
    | "/parties"
    | "/purchases"
    | "/devices"
    | "/catalog"
  search?: { task: "receipt"; party: undefined }
}) {
  const className =
    "group flex min-h-20 flex-col items-center justify-center gap-2 rounded-xl bg-muted/40 px-2.5 py-3 text-center transition-colors outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none md:min-h-22 md:flex-row md:justify-start md:gap-6 md:rounded-md md:bg-transparent md:px-2 md:py-5 md:text-start"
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
        <span className="block text-sm leading-snug font-semibold md:text-base md:font-medium">
          {title}
        </span>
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
    <Link to={to} search={search} className={className}>
      {content}
    </Link>
  ) : (
    <button type="button" onClick={onAction} className={className}>
      {content}
    </button>
  )
}

export function HomePage() {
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
  const catalogEmpty = products.isSuccess && products.data.length === 0
  const partiesEmpty = parties.isSuccess && parties.data.length === 0
  const today = new Date()
  const dateLabel = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Qatar",
  }).format(today)

  const periodLabel = periods.isPending
    ? "Checking period"
    : periods.isError
      ? "Accounting period status unavailable"
      : openPeriod
        ? `Accounting period open · ${openPeriod.name}`
        : "Accounting period not open"
  const tillLabel = cash.isPending
    ? "Checking till"
    : cash.isError
      ? "Till status unavailable"
      : openTill
        ? "Till is open"
        : "Till is closed"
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
    ? "Checking period"
    : periods.isError
      ? "Period unavailable"
      : openPeriod
        ? "Period open"
        : "Period not open"
  const compactTillLabel = cash.isPending
    ? "Checking till"
    : cash.isError
      ? "Till unavailable"
      : openTill
        ? "Till is open"
        : "Till is closed"
  const statusDotClass =
    periods.isError || cash.isError
      ? "bg-destructive"
      : periods.isPending || cash.isPending
        ? "bg-muted-foreground"
        : openPeriod && openTill
          ? "bg-success"
          : "bg-warning"
  const taxLabel = settings.data?.tax_status?.replaceAll("_", " ")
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
      ? "Unavailable"
      : numberFormat.format(homeSummary.data.transactions)
  const devicesLabel = summaryPending
    ? "—"
    : summaryUnavailable
      ? "Unavailable"
      : numberFormat.format(homeSummary.data.available_devices)
  const alertsLabel = operationalAlerts.isPending
    ? "—"
    : operationalAlerts.isError
      ? "Unavailable"
      : numberFormat.format(alertCount ?? 0)

  return (
    <div className="flex min-w-0 flex-col gap-0">
      <CenteredWorkspaceHeader
        role="region"
        aria-label="Next action"
        title="Home"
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
            aria-label="Shop status and actions"
            className="relative z-10 ms-auto flex min-w-0 items-center justify-end gap-1 md:w-full md:flex-wrap md:justify-start md:gap-2 lg:w-auto lg:justify-end"
          >
            <Popover open={statusOpen} onOpenChange={setStatusOpen}>
              <PopoverTrigger
                render={
                  <Button
                    variant="outline"
                    size="header-status"
                    aria-label={`Shop status: ${periodLabel}; ${tillLabel}`}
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
                <PopoverTitle variant="compact">Shop status</PopoverTitle>
                <dl className="mt-3 flex flex-col gap-3 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <dt className="text-muted-foreground">Accounting period</dt>
                    <dd className="flex max-w-40 items-start gap-1.5 text-end font-medium">
                      <span
                        aria-hidden="true"
                        className={`mt-1 size-2 shrink-0 rounded-full ${periodDotClass}`}
                      />
                      <span>{periodLabel}</span>
                    </dd>
                  </div>
                  <div className="flex items-start justify-between gap-3">
                    <dt className="text-muted-foreground">Till</dt>
                    <dd className="flex max-w-40 items-start gap-1.5 text-end font-medium">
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
                    Ask an owner or accountant to open a period.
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
                  Shop details
                </Button>
              </PopoverContent>
            </Popover>
            {periods.isPending ? (
              <Button
                size="header-action"
                aria-label="Checking period"
                disabled
              >
                <HeaderActionContent
                  label="Checking period"
                  shortLabel="Wait"
                  icon={Loading03Icon}
                />
              </Button>
            ) : periods.isError ? (
              <Button
                size="header-action"
                aria-label="Retry period"
                disabled={periods.isFetching}
                onClick={() => void periods.refetch()}
              >
                <HeaderActionContent
                  label="Retry period"
                  shortLabel="Retry"
                  icon={RefreshIcon}
                />
              </Button>
            ) : !openPeriod && books ? (
              <Button
                size="header-action"
                aria-label="Open a period"
                nativeButton={false}
                render={
                  <Link to="/accounting" search={{ task: "new-period" }} />
                }
              >
                <HeaderActionContent
                  label="Open a period"
                  shortLabel="Period"
                />
              </Button>
            ) : !openPeriod ? (
              <span className="hidden max-w-40 text-sm text-foreground/70 md:inline">
                Ask an owner or accountant
              </span>
            ) : cash.isPending ? (
              <Button size="header-action" aria-label="Checking till" disabled>
                <HeaderActionContent
                  label="Checking till"
                  shortLabel="Wait"
                  icon={Loading03Icon}
                />
              </Button>
            ) : cash.isError ? (
              <Button
                size="header-action"
                aria-label="Retry till"
                disabled={cash.isFetching}
                onClick={() => void cash.refetch()}
              >
                <HeaderActionContent
                  label="Retry till"
                  shortLabel="Retry"
                  icon={RefreshIcon}
                />
              </Button>
            ) : openTill ? (
              <Button
                size="header-action"
                aria-label="New sale"
                onClick={() => openSale()}
              >
                <HeaderActionContent label="New sale" shortLabel="Sale" />
              </Button>
            ) : (
              <Button
                size="header-action"
                aria-label="Open till"
                nativeButton={false}
                render={
                  <Link
                    to="/money"
                    search={{ task: "cash", party: undefined }}
                  />
                }
              >
                <HeaderActionContent label="Open till" shortLabel="Till" />
              </Button>
            )}
          </div>
        }
      />

      <SetupChecklist />

      <section
        aria-label="Today's overview"
        className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:gap-5"
      >
        <div className="flex min-h-40 items-center justify-between gap-4 rounded-xl bg-primary/10 p-6 text-foreground md:min-h-72 md:flex-col md:items-stretch md:gap-0 md:p-8 lg:min-h-[23rem] dark:bg-primary/20">
          <HugeiconsIcon
            icon={Invoice01Icon}
            size={56}
            strokeWidth={1.5}
            className="shrink-0 text-primary"
            aria-hidden="true"
          />
          <div className="min-w-0 text-end md:text-start">
            <h2 className="font-heading text-xl font-semibold md:text-2xl">
              Sales today
            </h2>
            <p className="mt-1 font-heading text-2xl font-semibold tracking-tight break-words tabular-nums sm:text-3xl md:mt-2 md:text-4xl xl:text-5xl">
              {summaryPending
                ? "Checking…"
                : summaryUnavailable
                  ? "Unavailable"
                  : formatQar(homeSummary.data.sales_total)}
            </p>
            <p className="mt-3 hidden text-sm text-muted-foreground md:block">
              Sales before returns · Qatar time
            </p>
            {summaryUnavailable ? (
              <Button
                variant="link"
                size="text-link"
                className="mt-2"
                onClick={() => void homeSummary.refetch()}
              >
                Retry figures
              </Button>
            ) : null}
          </div>
        </div>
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
              <h3 className="font-heading text-base font-semibold">
                Number of sales
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Sales made today
              </p>
            </div>
            <strong className="max-w-36 text-end font-heading text-2xl font-semibold break-words tabular-nums sm:text-3xl">
              {transactionsLabel}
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
              <h3 className="font-heading text-base font-semibold">
                Devices in stock
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Available to sell
              </p>
            </div>
            <strong className="max-w-36 text-end font-heading text-2xl font-semibold break-words tabular-nums sm:text-3xl">
              {devicesLabel}
            </strong>
          </RecordPanel>
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setAlertsOpen(true)}
            className="flex min-h-24 w-full items-center gap-4 rounded-xl border bg-card p-5 text-start transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none sm:gap-6"
          >
            <HugeiconsIcon
              icon={Alert02Icon}
              size={28}
              strokeWidth={1.6}
              className="shrink-0 text-warning-foreground"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <h3 className="font-heading text-base font-semibold">
                Things to do
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Items needing attention
              </p>
            </div>
            <strong className="max-w-36 text-end font-heading text-2xl font-semibold break-words text-warning-foreground tabular-nums sm:text-3xl">
              {alertsLabel}
            </strong>
          </button>
        </div>
      </section>

      <div className="mt-8 grid gap-6 md:grid-cols-2 md:gap-12 lg:mt-12 lg:gap-16">
        <section aria-labelledby="home-sales-heading">
          <h2
            id="home-sales-heading"
            className="mb-2 font-heading text-xl font-semibold lg:text-2xl"
          >
            Sales &amp; customers
          </h2>
          <div className="grid grid-cols-2 gap-2 md:flex md:flex-col md:gap-1">
            <TaskLink
              title="New sale"
              description="Add items and take payment"
              icon={ShoppingCart01Icon}
              onAction={() => openSale()}
            />
            <TaskLink
              title="Invoices and returns"
              description="View, print or return a sale"
              icon={Invoice01Icon}
              to="/invoices"
            />
            <TaskLink
              title="Take customer payment"
              description="Take money for unpaid invoices"
              icon={Money01Icon}
              to="/money"
              search={{ task: "receipt", party: undefined }}
            />
            <TaskLink
              title={
                partiesEmpty
                  ? "Add customers & suppliers"
                  : books
                    ? "Customer balances"
                    : "Customers"
              }
              description={
                partiesEmpty
                  ? "Add a customer or supplier for sales and purchases"
                  : books
                    ? "See what customers still owe"
                    : "Find or update customer details"
              }
              icon={UserGroupIcon}
              to="/parties"
            />
          </div>
        </section>
        <section aria-labelledby="home-stock-heading">
          <h2
            id="home-stock-heading"
            className="mb-2 font-heading text-xl font-semibold lg:text-2xl"
          >
            {books ? "Stock & suppliers" : "Stock & devices"}
          </h2>
          <div className="grid grid-cols-2 gap-2 md:flex md:flex-col md:gap-1">
            {books ? (
              <>
                <TaskLink
                  title={catalogEmpty ? "Add items" : "Receive stock"}
                  description={
                    catalogEmpty
                      ? "Add your first product"
                      : "Add new stock to your inventory"
                  }
                  icon={ShoppingBag01Icon}
                  to={catalogEmpty ? "/catalog" : "/purchases"}
                />
                <TaskLink
                  title="Record stock from a supplier"
                  description="Record devices and accessories you bought, and what you paid"
                  icon={Package01Icon}
                  to="/purchases"
                />
              </>
            ) : (
              <TaskLink
                title="Browse catalog"
                description="Find products, accessories and services"
                icon={Package01Icon}
                to="/catalog"
              />
            )}
            <TaskLink
              title="View devices"
              description="Browse devices in stock"
              icon={SmartPhone01Icon}
              to="/devices"
            />
            <TaskLink
              title="Find an IMEI or serial number"
              description="Look up device information"
              icon={Search01Icon}
              to="/devices"
            />
          </div>
        </section>
      </div>

      <FormSheet
        open={alertsOpen}
        onOpenChange={setAlertsOpen}
        title="Things to do"
        description="What needs attention now"
        footer={null}
      >
        {operationalAlerts.isPending ? (
          <p className="text-sm text-muted-foreground">
            Checking what needs attention.
          </p>
        ) : operationalAlerts.isError ? (
          <div role="alert" className="flex flex-col gap-3 text-sm">
            <p>Could not load this list. Try again.</p>
            <Button
              variant="outline"
              onClick={() => void operationalAlerts.refetch()}
            >
              Try again
            </Button>
          </div>
        ) : operationalAlerts.data.length ? (
          <ul className="flex flex-col gap-5">
            {operationalAlerts.data.map((alert) => (
              <li key={alert.id} className="flex flex-col gap-2">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="font-heading font-semibold">{alert.title}</h3>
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
            No current actions need attention.
          </p>
        )}
      </FormSheet>

      <FormSheet
        open={detailsOpen}
        onOpenChange={setDetailsOpen}
        title="Shop details"
        description={settings.data?.shop_name ?? "Khanect Kawave"}
        footer={null}
      >
        <dl className="flex flex-col gap-6 text-sm">
          <div>
            <dt className="text-foreground/70">Accounting period</dt>
            <dd className="mt-2 font-medium">{periodLabel}</dd>
          </div>
          <div>
            <dt className="text-foreground/70">Till</dt>
            <dd className="mt-2 font-medium">{tillLabel}</dd>
            {openTill ? (
              <dd className="mt-1 text-foreground/70">
                Opened{" "}
                {new Intl.DateTimeFormat("en-GB", {
                  dateStyle: "medium",
                  timeStyle: "short",
                  timeZone: "Asia/Qatar",
                }).format(new Date(openTill.opened_at))}
              </dd>
            ) : null}
          </div>
          <div>
            <dt className="text-foreground/70">Currency</dt>
            <dd className="mt-2 font-medium">
              {settings.data?.base_currency ?? "Unavailable"}
            </dd>
          </div>
          <div>
            <dt className="text-foreground/70">Tax</dt>
            <dd className="mt-2">
              <Badge variant="outline">
                {settings.isPending
                  ? "Checking status"
                  : (taxLabel ?? "Unavailable")}
              </Badge>
            </dd>
          </div>
        </dl>
      </FormSheet>
    </div>
  )
}

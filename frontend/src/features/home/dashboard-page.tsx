import { useCallback, useMemo, useState } from "react"
import {
  ArrowDown01Icon,
  Copy01Icon,
  DashboardCircleIcon,
  Delete02Icon,
  InformationCircleIcon,
  PencilEdit02Icon,
  PlusSignIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { MenuNameField } from "@/components/database/database-column-menu"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { FieldDescription } from "@/components/ui/field"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { useAuth } from "@/lib/auth"
import { useT } from "@/lib/i18n/i18n"
import { isBooksRole } from "@/lib/roles"
import { toast } from "@/lib/toast"

import { AddCardSheet } from "./dashboard-add-card"
import { cardAllowed, type CardDefinition } from "./dashboard-catalogue"
import { DashboardGrid } from "./dashboard-grid"
import {
  DASHBOARD_MAX_CARDS,
  DASHBOARD_MAX_COUNT,
  DASHBOARD_NAME_MAX_CHARS,
  addCard,
  clipDashboardName,
  newId,
  type Dashboard,
  type DashboardCardKind,
} from "./dashboard-layout"
import { useDashboards } from "./use-dashboards"

/**
 * The Dashboard in Home (owner-approved design, 12 Dec 2026): tabs of
 * dashboards (Overview, Sales, Stock and Money to start), each a grid of
 * figure, chart and list cards the person arranges. Edit cards shows each
 * card's bar; Add card opens the card sheet. Layouts are the person's own
 * and are kept with their saved views. The open tab lives in the URL.
 */
export function DashboardPage({
  dashboardId,
  onDashboardChange,
}: {
  dashboardId: string | undefined
  onDashboardChange: (id: string | undefined) => void
}) {
  const t = useT()
  const { user } = useAuth()
  const books = user ? isBooksRole(user.role) : false
  const allowed = useCallback(
    (kind: DashboardCardKind) => cardAllowed(kind, books),
    [books]
  )
  const scope = `${user?.current_business?.business_id ?? ""}:${user?.id ?? ""}`
  const { dashboards, loading, loadFailed, readOnly, saveState, update } =
    useDashboards(scope, allowed)
  const [editing, setEditing] = useState(false)
  const [adding, setAdding] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [announcement, setAnnouncement] = useState("")

  const active =
    dashboards.find((dashboard) => dashboard.id === dashboardId) ??
    dashboards[0]
  const onPage = useMemo(
    () => new Set(active?.cards.map((card) => card.kind) ?? []),
    [active]
  )

  const open = (id: string) => {
    setMenuOpen(false)
    onDashboardChange(id === dashboards[0]?.id ? undefined : id)
  }

  const changeActive = (change: (dashboard: Dashboard) => Dashboard) => {
    if (!active) return
    update((all) =>
      all.map((dashboard) =>
        dashboard.id === active.id ? change(dashboard) : dashboard
      )
    )
  }

  const full = dashboards.length >= DASHBOARD_MAX_COUNT
  const addDashboard = () => {
    if (full) return
    const id = newId("dashboard")
    update((all) => [
      ...all,
      { id, name: t("dashboard.untitled"), layout: "dashboard", cards: [] },
    ])
    open(id)
    setEditing(true)
  }

  const duplicateDashboard = () => {
    if (!active || full) return
    const id = newId("dashboard")
    const copy: Dashboard = {
      ...active,
      id,
      name: clipDashboardName(t("dashboard.copyName", { name: active.name })),
      cards: active.cards.map((card) => ({ ...card, id: newId("card") })),
    }
    update((all) => {
      const index = all.findIndex((dashboard) => dashboard.id === active.id)
      const next = [...all]
      next.splice(index + 1, 0, copy)
      return next
    })
    open(id)
  }

  const deleteDashboard = () => {
    if (!active || dashboards.length < 2) return
    const removed = active
    const index = dashboards.indexOf(removed)
    const neighbour = dashboards[index + 1] ?? dashboards[index - 1]
    update((all) => all.filter((dashboard) => dashboard.id !== removed.id))
    if (neighbour) open(neighbour.id)
    toast(t("dashboard.deleted", { name: removed.name }), {
      action: {
        label: t("dashboard.undo"),
        onClick: () => {
          update((all) => {
            if (all.some((dashboard) => dashboard.id === removed.id)) return all
            const next = [...all]
            next.splice(Math.min(index, next.length), 0, removed)
            return next
          })
          open(removed.id)
        },
      },
    })
  }

  const rename = (name: string) => {
    const clipped = clipDashboardName(name)
    if (!clipped || !active || clipped === active.name) return
    changeActive((dashboard) => ({ ...dashboard, name: clipped }))
  }

  const addFromSheet = (definition: CardDefinition) => {
    changeActive((dashboard) =>
      addCard(dashboard, definition.kind, definition.size)
    )
    // The toast is seen above the open sheet and read out on its own, so
    // the page's announcer stays quiet (one signal).
    toast.success(t("dashboard.added", { title: t(definition.title) }))
  }

  const empty = Boolean(active && !active.cards.length)
  const cardsFull = (active?.cards.length ?? 0) >= DASHBOARD_MAX_CARDS

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <WorkspaceToolbar
        titleBand
        role="region"
        aria-label={t("dashboard.region")}
        title={t("nav.dashboard")}
        titleIcon={DashboardCircleIcon}
        actions={
          active && !empty && !readOnly ? (
            // On phones the word is spoken only, so the title keeps its room
            // beside Add and Ask.
            <Button
              variant="outline"
              size="header-action"
              aria-pressed={editing}
              onClick={() => setEditing((value) => !value)}
            >
              <HugeiconsIcon
                icon={editing ? Tick02Icon : PencilEdit02Icon}
                aria-hidden="true"
              />
              <span className="max-sm:sr-only">
                {editing ? t("dashboard.done") : t("dashboard.editCards")}
              </span>
            </Button>
          ) : null
        }
        // One primary per screen: an empty dashboard offers Add card in its
        // empty state instead.
        primaryAction={
          active && !empty && !readOnly
            ? {
                label: t("dashboard.addCard"),
                shortLabel: t("dashboard.addShort"),
                onClick: () => setAdding(true),
                disabled: cardsFull,
                describedBy: cardsFull ? "dashboard-cards-limit" : undefined,
              }
            : null
        }
      />

      <div className="flex min-w-0 items-center gap-1">
        <Tabs
          value={active?.id ?? null}
          onValueChange={(value: string) => open(value)}
          className="min-w-0"
        >
          <TabsList variant="scroll" aria-label={t("dashboard.tabs")}>
            {dashboards.map((dashboard) => (
              <TabsTab key={dashboard.id} value={dashboard.id}>
                <bdi className="max-w-40 truncate">{dashboard.name}</bdi>
              </TabsTab>
            ))}
          </TabsList>
        </Tabs>
        {active && !readOnly ? (
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("dashboard.tabMenu", { name: active.name })}
                />
              }
            >
              <HugeiconsIcon icon={ArrowDown01Icon} aria-hidden="true" />
            </DropdownMenuTrigger>
            {menuOpen ? (
              <DropdownMenuContent align="start" width="auto" className="w-60">
                <MenuNameField
                  key={active.id}
                  icon={DashboardCircleIcon}
                  defaultValue={active.name}
                  label={t("dashboard.nameLabel")}
                  maxLength={DASHBOARD_NAME_MAX_CHARS}
                  onSave={rename}
                  onDone={() => setMenuOpen(false)}
                />
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    disabled={full}
                    onClick={duplicateDashboard}
                  >
                    <HugeiconsIcon icon={Copy01Icon} aria-hidden="true" />
                    {t("dashboard.duplicate")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={dashboards.length < 2}
                    onClick={deleteDashboard}
                  >
                    <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
                    {dashboards.length < 2
                      ? t("dashboard.keepOne")
                      : t("dashboard.delete")}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            ) : null}
          </DropdownMenu>
        ) : null}
        {readOnly ? null : (
          <Button
            variant="ghost"
            size="sm"
            disabled={full}
            aria-describedby={full ? "dashboard-count-limit" : undefined}
            onClick={addDashboard}
          >
            <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
            {t("dashboard.addDashboard")}
          </Button>
        )}
      </div>
      {full ? (
        <FieldDescription id="dashboard-count-limit">
          {t("dashboard.limitDashboards", {
            count: String(DASHBOARD_MAX_COUNT),
          })}
        </FieldDescription>
      ) : null}
      {cardsFull ? (
        <FieldDescription id="dashboard-cards-limit">
          {t("dashboard.limitCards", { count: String(DASHBOARD_MAX_CARDS) })}
        </FieldDescription>
      ) : null}

      {editing && !empty && !readOnly ? (
        <Alert variant="info" role="note">
          <HugeiconsIcon icon={InformationCircleIcon} aria-hidden="true" />
          <AlertDescription>
            {t("dashboard.editHint")}{" "}
            <span className="sr-only">{t("dashboard.editHintKeys")}</span>
          </AlertDescription>
        </Alert>
      ) : null}

      {saveState === "unsaved" ? (
        <Alert variant="warning" role="status">
          <AlertDescription>{t("dashboard.notSaved")}</AlertDescription>
        </Alert>
      ) : null}
      {loadFailed ? (
        <Alert variant="warning" role="status">
          <AlertDescription>{t("dashboard.loadFailed")}</AlertDescription>
        </Alert>
      ) : null}

      {loading ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-busy="true">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-24" />
          ))}
          <Skeleton className="col-span-2 h-64 md:col-span-4" />
        </div>
      ) : active && empty ? (
        <Empty kind="nothing-yet">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={DashboardCircleIcon} aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t("dashboard.empty.title")}</EmptyTitle>
            <EmptyDescription>
              {t("dashboard.empty.description")}
            </EmptyDescription>
          </EmptyHeader>
          {readOnly ? null : (
            <EmptyContent>
              <Button onClick={() => setAdding(true)}>
                <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
                {t("dashboard.addCard")}
              </Button>
            </EmptyContent>
          )}
        </Empty>
      ) : active ? (
        <DashboardGrid
          dashboard={active}
          editing={editing && !readOnly}
          onChange={changeActive}
          onAnnounce={setAnnouncement}
        />
      ) : null}

      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>

      {active ? (
        <AddCardSheet
          open={adding}
          onOpenChange={setAdding}
          dashboardName={active.name}
          allowed={allowed}
          onPage={onPage}
          full={cardsFull}
          onAdd={addFromSheet}
        />
      ) : null}
    </div>
  )
}

import { useMemo, useState } from "react"
import { PlusSignIcon, Search01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { SectionTitle } from "@/components/workspace-heading"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { FieldDescription } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/ui/segmented-control"
import { useT, type MessageKey } from "@/lib/i18n/i18n"

import {
  CARD_CATALOGUE,
  type CardDefinition,
  type CardGroup,
} from "./dashboard-catalogue"
import {
  DASHBOARD_MAX_CARDS,
  sizeName,
  type DashboardCardKind,
} from "./dashboard-layout"

type Filter = "all" | CardGroup

const FILTERS: readonly { value: Filter; label: MessageKey }[] = [
  { value: "all", label: "dashboard.sheet.all" },
  { value: "figure", label: "dashboard.sheet.figures" },
  { value: "chart", label: "dashboard.sheet.charts" },
  { value: "list", label: "dashboard.sheet.lists" },
]

const GROUP_TITLE: Record<CardGroup, MessageKey> = {
  figure: "dashboard.sheet.figures",
  chart: "dashboard.sheet.charts",
  list: "dashboard.sheet.lists",
}

/**
 * The Add card side sheet (a drawer on phones): which dashboard it adds to,
 * a search, All / Figures / Charts / Lists, then each card the person may
 * see with its icon, name, one line about it, its size and +. A card
 * already on the page is marked On page; its + still adds another copy. The
 * sheet stays open, so several cards can be added.
 */
export function AddCardSheet({
  open,
  onOpenChange,
  dashboardName,
  allowed,
  onPage,
  full,
  onAdd,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  dashboardName: string
  allowed: (kind: DashboardCardKind) => boolean
  onPage: ReadonlySet<DashboardCardKind>
  /** The dashboard holds as many cards as it may. */
  full: boolean
  onAdd: (card: CardDefinition) => void
}) {
  const t = useT()
  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState<Filter>("all")
  const needle = search.trim().toLocaleLowerCase()
  const shown = useMemo(
    () =>
      CARD_CATALOGUE.filter(
        (card) =>
          allowed(card.kind) &&
          (filter === "all" || card.group === filter) &&
          (!needle ||
            `${t(card.title)} ${t(card.description)}`
              .toLocaleLowerCase()
              .includes(needle))
      ),
    [allowed, filter, needle, t]
  )
  const groups = (["figure", "chart", "list"] as const)
    .map((group) => ({
      group,
      cards: shown.filter((card) => card.group === group),
    }))
    .filter((entry) => entry.cards.length)

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={t("dashboard.addCard")}
      description={t("dashboard.sheet.adding", { name: dashboardName })}
      size="md"
      footer={null}
      bodyClassName="p-0"
    >
      <div className="flex flex-col gap-3 border-b px-4 pb-3">
        <InputGroup>
          <InputGroupAddon>
            <HugeiconsIcon icon={Search01Icon} aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            value={search}
            aria-label={t("dashboard.sheet.search")}
            placeholder={t("dashboard.sheet.search")}
            onChange={(event) => setSearch(event.target.value)}
          />
        </InputGroup>
        {full ? (
          <FieldDescription id="dashboard-sheet-cards-limit">
            {t("dashboard.limitCards", { count: String(DASHBOARD_MAX_CARDS) })}
          </FieldDescription>
        ) : null}
        <SegmentedControl role="group" aria-label={t("dashboard.sheet.groups")}>
          {FILTERS.map((option) => (
            <SegmentedControlItem
              key={option.value}
              aria-pressed={filter === option.value}
              data-pressed={filter === option.value ? "" : undefined}
              onClick={() => setFilter(option.value)}
            >
              {t(option.label)}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </div>
      {groups.length ? (
        groups.map(({ group, cards }) => (
          <section
            key={group}
            aria-label={t(GROUP_TITLE[group])}
            className="flex flex-col py-2"
          >
            <div className="px-4 py-2">
              <SectionTitle level={3} size="sm">
                {t(GROUP_TITLE[group])}
              </SectionTitle>
            </div>
            <ul className="flex flex-col">
              {cards.map((card) => {
                const title = t(card.title)
                const there = onPage.has(card.kind)
                return (
                  <li
                    key={card.kind}
                    className="flex min-h-14 items-center gap-3 px-4 py-2"
                  >
                    <IconTile size="drawer">
                      <HugeiconsIcon
                        icon={card.icon}
                        size={16}
                        aria-hidden="true"
                      />
                    </IconTile>
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-sm font-medium">
                          {title}
                        </span>
                        {there ? (
                          <Badge variant="info">
                            {t("dashboard.sheet.onPage")}
                          </Badge>
                        ) : null}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">
                        {t(card.description)}
                      </span>
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {t(sizeName(card.size))}
                    </span>
                    <Button
                      variant="outline"
                      size="icon-sm"
                      disabled={full}
                      aria-describedby={
                        full ? "dashboard-sheet-cards-limit" : undefined
                      }
                      aria-label={
                        there
                          ? t("dashboard.sheet.addAgain", { title })
                          : t("dashboard.sheet.add", { title })
                      }
                      onClick={() => onAdd(card)}
                    >
                      <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
                    </Button>
                  </li>
                )
              })}
            </ul>
          </section>
        ))
      ) : (
        <p className="px-4 py-6 text-center text-sm text-muted-foreground">
          {t("dashboard.sheet.none", { search: search.trim() })}
        </p>
      )}
    </FormSheet>
  )
}

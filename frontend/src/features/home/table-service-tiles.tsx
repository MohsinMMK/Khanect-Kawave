import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  ChartColumnIcon,
  Coins01Icon,
  Table01Icon,
} from "@hugeicons/core-free-icons"
import type { ReactNode } from "react"

import { AmountFigure } from "@/components/money-text"
import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle } from "@/components/workspace-heading"
import { useT } from "@/lib/i18n/i18n"
import { displayQuantity, formatMoney } from "@/lib/money"
import type { TableServiceSummary } from "@/lib/types"

const numberFormat = new Intl.NumberFormat("en-GB")

/**
 * Today's table-service figures on Home, for a shop that serves tables:
 * open tables, the average bill and the best sellers. Each is a summary
 * panel like the overview's.
 */
export function TableServiceTiles({
  summary,
}: {
  summary: TableServiceSummary
}) {
  const t = useT()
  return (
    <section
      aria-label={t("home.tables.region")}
      className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3"
    >
      <Tile
        icon={Table01Icon}
        title={t("home.tables.open")}
        note={t("home.tables.openNote")}
      >
        <AmountFigure>{numberFormat.format(summary.open_tables)}</AmountFigure>
      </Tile>
      <Tile
        icon={Coins01Icon}
        title={t("home.tables.averageBill")}
        note={t("home.tables.averageBillNote")}
      >
        <AmountFigure>
          {summary.average_bill ? formatMoney(summary.average_bill) : "—"}
        </AmountFigure>
      </Tile>
      <RecordPanel
        className="min-h-24 lg:col-span-2 xl:col-span-1"
        padding="roomy"
      >
        <div className="flex items-center gap-4 sm:gap-6">
          <TileIcon icon={ChartColumnIcon} />
          <SectionTitle level={3} size="sm">
            {t("home.tables.topItems")}
          </SectionTitle>
        </div>
        {summary.top_items.length ? (
          <ol
            aria-label={t("home.tables.topItems")}
            className="mt-2 flex flex-col gap-1 text-sm"
          >
            {summary.top_items.map((item) => (
              <li
                key={item.name}
                className="flex items-baseline justify-between gap-3"
              >
                <bdi className="min-w-0 truncate">{item.name}</bdi>
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  × {displayQuantity(item.quantity)}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">
            {t("home.tables.noItems")}
          </p>
        )}
      </RecordPanel>
    </section>
  )
}

function TileIcon({ icon }: { icon: IconSvgElement }) {
  return (
    <HugeiconsIcon
      icon={icon}
      size={28}
      strokeWidth={1.6}
      className="shrink-0"
      aria-hidden="true"
    />
  )
}

function Tile({
  icon,
  title,
  note,
  children,
}: {
  icon: IconSvgElement
  title: string
  note: string
  children: ReactNode
}) {
  return (
    <RecordPanel
      className="flex min-h-24 items-center"
      spacing="summary"
      padding="roomy"
    >
      <TileIcon icon={icon} />
      <div className="min-w-0 flex-1">
        <SectionTitle level={3} size="sm">
          {title}
        </SectionTitle>
        <p className="mt-1 text-sm text-muted-foreground">{note}</p>
      </div>
      <strong className="max-w-36 text-end font-medium">{children}</strong>
    </RecordPanel>
  )
}

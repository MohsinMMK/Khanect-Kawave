import { CheckmarkCircle02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { type ReactElement, useId } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import {
  Progress,
  ProgressIndicator,
  ProgressTrack,
} from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { fetchLocalReadiness } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { type MessageKey, useT } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import type { ReadinessStep } from "@/lib/types"

type RowLink = "catalog" | "purchase" | "opening" | "sale" | "team"

/** Each row opens the task itself, not only its page. */
const LINKS: Record<RowLink, ReactElement> = {
  catalog: <Link to="/catalog" search={{ create: true }} />,
  purchase: <Link to="/purchases" search={{ create: true }} />,
  // Starting stock is entered as opening balances.
  opening: <Link to="/accounting" search={{ view: "opening" }} />,
  sale: <Link to="/sell" search={{ replacementFor: undefined }} />,
  team: <Link to="/settings/$section" params={{ section: "team" }} />,
}

type Row = {
  key: string
  title: MessageKey
  text: MessageKey
  link: RowLink
  done: boolean
  optional?: boolean
}

function isObserved(step: ReadinessStep | undefined) {
  return step?.status === "observed"
}

function isReadiness(value: unknown): value is { steps: ReadinessStep[] } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  return Array.isArray((value as { steps?: unknown }).steps)
}

function stockRow(steps: ReadinessStep[]): Row {
  const openingDone = isObserved(
    steps.find((step) => step.id === "opening_stock")
  )
  const purchaseDone = isObserved(steps.find((step) => step.id === "purchase"))
  // Any recorded stock counts (the server cannot tell a purchase-free stock
  // change from starting stock), so the copy only says stock is in; without
  // stock the row starts a purchase.
  const opening = openingDone && !purchaseDone
  return {
    key: "stock",
    title: "home.setup.stock",
    text: opening ? "home.setup.stock.opening" : "home.setup.stock.purchase",
    link: opening ? "opening" : "purchase",
    done: openingDone || purchaseDone,
  }
}

/** The rows in the order to do them; a step the server does not list is left out. */
function setupRows(steps: ReadinessStep[]): Row[] {
  const byId = (id: string) => steps.find((step) => step.id === id)
  const sale = byId("sale")
  const team = byId("team")
  return [
    {
      key: "catalog",
      title: "home.addFirstProduct",
      text: "home.setup.product.text",
      link: "catalog",
      done: isObserved(byId("catalog")),
    },
    stockRow(steps),
    ...(sale
      ? [
          {
            key: "sale",
            title: "home.setup.sale",
            text: "home.setup.sale.text",
            link: "sale",
            done: isObserved(sale),
          } satisfies Row,
        ]
      : []),
    ...(team
      ? [
          {
            key: "team",
            title: "home.setup.team",
            text: "home.setup.team.text",
            link: "team",
            done: isObserved(team),
            optional: true,
          } satisfies Row,
        ]
      : []),
  ]
}

function SetupRow({ row, position }: { row: Row; position: number }) {
  const t = useT()
  return (
    <Item
      variant="outline"
      render={LINKS[row.link]}
      data-done={row.done || undefined}
    >
      <ItemMedia aria-hidden="true" variant="step">
        {row.done ? (
          <HugeiconsIcon
            className="size-5"
            icon={CheckmarkCircle02Icon}
            strokeWidth={2}
          />
        ) : (
          position
        )}
      </ItemMedia>
      <ItemContent>
        <ItemTitle>{t(row.title)}</ItemTitle>
        <ItemDescription>{t(row.text)}</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Badge variant={row.done ? "success" : "outline"}>
          {row.done ? t("home.setup.done") : t("home.setup.toDo")}
        </Badge>
      </ItemActions>
    </Item>
  )
}

/**
 * Home's Setup checklist for the owner: the few things to do before the shop
 * sells, in order, each opening its task. It ticks itself from what the shop
 * has recorded and goes away once the required rows are done; adding staff is
 * optional and never holds it open.
 */
export function SetupChecklist() {
  const t = useT()
  const { user } = useAuth()
  const isOwner = user?.role === "owner"
  const titleId = useId()
  const query = useQuery({
    queryKey: keys.readiness,
    queryFn: fetchLocalReadiness,
    enabled: isOwner,
    retry: false,
    refetchOnWindowFocus: false,
  })
  if (!isOwner) return null

  const ready = isReadiness(query.data) ? query.data : null
  const rows = setupRows(ready?.steps ?? [])
  const required = rows.filter((row) => !row.optional)
  const done = required.filter((row) => row.done).length
  // Setup opens this year's books, so the books are not a checklist step;
  // Home's status warns when no open books cover today.
  if (ready && done === required.length) return null

  const failed = query.isError || (query.isSuccess && !ready)

  return (
    <div className="mb-2" data-tour="setup">
      <Card
        role="region"
        aria-labelledby={titleId}
        aria-busy={query.isPending || undefined}
      >
        <CardHeader>
          <CardTitle>
            <h2 id={titleId}>{t("home.setup.title")}</h2>
          </CardTitle>
          {ready ? (
            <div className="flex items-center gap-3">
              <Progress
                aria-label={t("home.setup.progress", {
                  done,
                  total: required.length,
                })}
                className="max-w-48"
                max={required.length}
                value={done}
              >
                <ProgressTrack>
                  <ProgressIndicator />
                </ProgressTrack>
              </Progress>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {t("home.setup.progress", { done, total: required.length })}
              </span>
            </div>
          ) : null}
        </CardHeader>
        <CardContent>
          {query.isPending ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : failed ? (
            <p className="flex flex-wrap items-center gap-3 text-sm">
              <span>{t("home.setup.loadFailed")}</span>
              <Button
                type="button"
                variant="outline"
                onClick={() => void query.refetch()}
              >
                {t("home.setup.reload")}
              </Button>
            </p>
          ) : (
            <ItemGroup>
              {rows.map((row, index) => (
                <SetupRow key={row.key} position={index + 1} row={row} />
              ))}
            </ItemGroup>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

import { useId } from "react"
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
  ItemTitle,
} from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { fetchLocalReadiness } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { useT, type Translate } from "@/lib/i18n/i18n"
import { keys } from "@/lib/query-keys"
import type { ReadinessStep } from "@/lib/types"

type ReadinessDestination =
  | { to: "/catalog" }
  | { to: "/purchases" }
  | { to: "/accounting"; search?: { task: "new-period" } }

const CATALOG_HREF = "/catalog"
const PURCHASE_HREF = "/purchases"
const PERIOD_HREF = "/accounting?task=new-period"

function readinessDestination(href: string): ReadinessDestination | null {
  let url: URL
  try {
    url = new URL(href, "http://local")
  } catch {
    return null
  }
  if (url.origin !== "http://local") return null
  if (url.pathname === "/catalog") return { to: "/catalog" }
  if (url.pathname === "/purchases") return { to: "/purchases" }
  if (url.pathname === "/accounting") {
    return url.searchParams.get("task") === "new-period"
      ? { to: "/accounting", search: { task: "new-period" } }
      : { to: "/accounting" }
  }
  return null
}

function actionCopy(href: string, t: Translate) {
  const destination = readinessDestination(href)
  if (!destination) return t("home.setup.open")
  if (destination.to === "/catalog") return t("home.setup.openCatalog")
  if (destination.to === "/purchases") return t("home.setup.openPurchases")
  if (destination.search) return t("home.setup.openAccounting")
  return t("home.setup.reviewAccounting")
}

function isObserved(step: ReadinessStep | undefined) {
  return step?.status === "observed"
}

function isReadiness(value: unknown): value is { steps: ReadinessStep[] } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  return Array.isArray((value as { steps?: unknown }).steps)
}

function stockChoice(steps: ReadinessStep[]) {
  const opening = steps.find((step) => step.id === "opening_stock")
  const purchase = steps.find((step) => step.id === "purchase")
  const openingDone = isObserved(opening)
  const purchaseDone = isObserved(purchase)
  const source = openingDone && !purchaseDone ? opening : (purchase ?? opening)
  return {
    done: openingDone || purchaseDone,
    href: source?.action_href ?? PURCHASE_HREF,
  }
}

function SetupRow({
  title,
  done,
  href,
}: {
  title: string
  done: boolean
  href: string
}) {
  const t = useT()
  const destination = readinessDestination(href)
  const content = (
    <>
      <ItemContent>
        <ItemTitle>{title}</ItemTitle>
        <ItemDescription>{actionCopy(href, t)}</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Badge variant={done ? "success" : "outline"}>
          {done ? t("home.setup.done") : t("home.setup.toDo")}
        </Badge>
      </ItemActions>
    </>
  )
  if (!destination) return <Item variant="outline">{content}</Item>
  if (destination.to === "/catalog")
    return (
      <Item variant="outline" render={<Link to="/catalog" />}>
        {content}
      </Item>
    )
  if (destination.to === "/purchases")
    return (
      <Item variant="outline" render={<Link to="/purchases" />}>
        {content}
      </Item>
    )
  if (destination.search)
    return (
      <Item
        variant="outline"
        render={<Link to="/accounting" search={destination.search} />}
      >
        {content}
      </Item>
    )
  return (
    <Item
      variant="outline"
      render={<Link to="/accounting" search={{ task: undefined }} />}
    >
      {content}
    </Item>
  )
}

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
  const steps = ready?.steps ?? []
  const catalog = steps.find((step) => step.id === "catalog")
  const period = steps.find((step) => step.id === "period")
  const stock = stockChoice(steps)
  const complete =
    Boolean(ready) && isObserved(catalog) && isObserved(period) && stock.done
  if (complete) return null

  const failed = query.isError || (query.isSuccess && !ready)

  return (
    <div className="mt-6">
      <Card
        role="region"
        aria-labelledby={titleId}
        aria-busy={query.isPending || undefined}
      >
        <CardHeader>
          <CardTitle>
            <h2 id={titleId}>{t("home.setup.title")}</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {query.isPending ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-14 w-full" />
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
                {t("home.tryAgain")}
              </Button>
            </p>
          ) : (
            <ItemGroup>
              <SetupRow
                title={t("home.addFirstProduct")}
                done={isObserved(catalog)}
                href={catalog?.action_href ?? CATALOG_HREF}
              />
              <SetupRow
                title={t("home.setup.period")}
                done={isObserved(period)}
                href={period?.action_href ?? PERIOD_HREF}
              />
              <SetupRow
                title={t("home.setup.stock")}
                done={stock.done}
                href={stock.href}
              />
            </ItemGroup>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

import { useEffect, useState } from "react"
import { UserIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { useNavigate, useRouter } from "@tanstack/react-router"

import {
  canAccessDestination,
  NAV_PANELS,
  panelDestinations,
  type NavDestination,
} from "@/components/shell-nav"
import { fetchCustomerRegister } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { useShop } from "@/lib/business-type"
import type {
  ComposerItemValue,
  ComposerQuery,
  ComposerTrigger,
} from "@/lib/composer-editor"
import { useT } from "@/lib/i18n/i18n"
import { jobOf } from "@/lib/jobs"
import { keys } from "@/lib/query-keys"

import { PART_ICONS } from "./agent-part-icons"
import { questionsFor } from "./agent-suggestions"
import type { Agent } from "./agents-api"
import { useAgentMove } from "./use-agent-move"

/** The pages "/" offers, when the person may open them. */
const SLASH_PAGES: readonly NavDestination["to"][] = [
  "/invoices",
  "/customers",
  "/catalog",
  "/purchases",
  "/reports",
]

const MENTION_LIMIT = 8
const SEARCH_DELAY = 200

/**
 * What "@" and "/" list in a real chat. "@" finds the shop's customers, for
 * people who may see them; "/" lists the example questions, which fill the
 * box, and a few pages. A page opens at once, and once it has, `onOpenPage`
 * lets a full-screen chat get out of its way.
 */
export function useAgentComposerTriggers({
  agent,
  onOpenPage,
}: {
  /** Questions it can answer are offered. */
  agent: Agent
  onOpenPage?: () => void
}) {
  const t = useT()
  const navigate = useNavigate()
  const router = useRouter()
  const startMove = useAgentMove(onOpenPage)
  const { user } = useAuth()
  const { features } = useShop()
  const job = user ? jobOf(user) : null
  const destinations = NAV_PANELS.flatMap(panelDestinations).filter(
    (destination) =>
      job !== null && canAccessDestination(destination, job, features)
  )
  const seesCustomers = destinations.some(({ to }) => to === "/customers")

  const [query, setQuery] = useState<ComposerQuery | null>(null)
  const mention = query?.character === "@" ? query.text : null
  const [search, setSearch] = useState<string | null>(null)
  useEffect(() => {
    const timer = setTimeout(
      () => setSearch(mention),
      // The first list opens at once; only typing waits.
      mention ? SEARCH_DELAY : 0
    )
    return () => clearTimeout(timer)
  }, [mention])
  // Once nobody matches, more letters never will: the rest is just a message.
  const [unmatched, setUnmatched] = useState<string | null>(null)
  const hopeless =
    Boolean(unmatched) && mention !== null && mention.startsWith(unmatched!)
  const customers = useQuery({
    queryKey: keys.customerRegister(
      JSON.stringify({ mention: search ?? "", limit: MENTION_LIMIT })
    ),
    queryFn: ({ signal }) =>
      fetchCustomerRegister(
        { status: "active", search: search ?? "", limit: MENTION_LIMIT },
        signal
      ),
    enabled: seesCustomers && search !== null && !hopeless,
    staleTime: 60_000,
  })
  const nobody = search && customers.data?.rows.length === 0 ? search : null
  if (mention === null) {
    if (unmatched !== null) setUnmatched(null)
  } else if (nobody !== null && !hopeless && mention.startsWith(nobody)) {
    setUnmatched(nobody)
  }

  const triggers: ComposerTrigger[] = []
  if (seesCustomers) {
    const settled = hopeless || search === mention
    triggers.push({
      character: "@",
      items: hopeless
        ? []
        : (customers.data?.rows ?? []).map((row): ComposerItemValue => ({
            id: row.id,
            label: row.display_name,
            kind: "customer",
            icon: <HugeiconsIcon icon={UserIcon} size={16} />,
          })),
      // The shop's search already matched names, numbers and emails.
      filter: null,
      status: hopeless
        ? "ready"
        : !settled || customers.isPending
          ? "loading"
          : customers.isError
            ? "error"
            : "ready",
    })
  }
  triggers.push({
    character: "/",
    items: [
      ...questionsFor(agent, job).map(({ text, icon }): ComposerItemValue => ({
        id: text,
        label: t(text),
        type: "text",
        text: t(text),
        kind: "ask",
        icon: <HugeiconsIcon icon={PART_ICONS[icon]} size={16} />,
      })),
      ...SLASH_PAGES.flatMap((path): ComposerItemValue[] => {
        const page = destinations.find(({ to }) => to === path)
        return page
          ? [
              {
                id: path,
                label: t(page.label),
                type: "action",
                kind: "open",
                icon: <HugeiconsIcon icon={page.icon} size={16} />,
              },
            ]
          : []
      }),
    ],
  })

  return {
    triggers,
    onQueryChange: setQuery,
    onAction: (item: ComposerItemValue) => {
      const page = SLASH_PAGES.find((path) => path === item.id)
      if (!page) return
      // Going to the page that is open would drop what its address holds, and
      // with it an open sheet.
      if (router.state.location.pathname === page) onOpenPage?.()
      else if (startMove(page)) void navigate({ to: page })
    },
  }
}

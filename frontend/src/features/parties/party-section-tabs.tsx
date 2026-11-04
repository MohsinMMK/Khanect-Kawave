import { createContext, useContext, useState, type ReactNode } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Book02Icon,
  Note01Icon,
  UserCircleIcon,
} from "@hugeicons/core-free-icons"

import { RecordPageTabs } from "@/components/record-page"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { shopToday } from "@/lib/qatar"
import type { Party } from "@/lib/types"

import { followUpState, openFollowUps, usePartyNotes } from "./party-notes"
import { PartyAccount } from "./party-statement"

/**
 * A customer's or supplier's section tabs. The sheet starts on Details; the
 * full page keeps details in its left column, so its tabs start at Notes and
 * sit in a band level with the Back band. `tabs` are the triggers after
 * Details; `panels` are their `PartySectionPanel`s.
 */
export function PartySectionTabs({
  layout,
  label,
  details,
  tabs,
  panels,
}: {
  layout: "sheet" | "page"
  /** Accessible name of the tab list, for example "Customer sections". */
  label: string
  details: ReactNode
  tabs: ReactNode
  panels: ReactNode
}) {
  const fullPage = layout === "page"
  const [section, setSection] = useState("details")
  const shownSection = fullPage && section === "details" ? "notes" : section
  const list = (
    <TabsList variant="scroll" aria-label={label}>
      {fullPage ? null : (
        <TabsTrigger value="details">
          <HugeiconsIcon icon={UserCircleIcon} aria-hidden="true" />
          Details
        </TabsTrigger>
      )}
      {tabs}
    </TabsList>
  )
  return (
    <Tabs value={shownSection} onValueChange={setSection} className="min-w-0">
      <RecordPageTabs layout={layout} list={list}>
        {fullPage ? null : (
          <TabsContent value="details" className="mt-2">
            {details}
          </TabsContent>
        )}
        <FullPageContext value={fullPage}>{panels}</FullPageContext>
      </RecordPageTabs>
    </Tabs>
  )
}

const FullPageContext = createContext(false)

/** A section's panel; on the full page it sits flush under the tab band. */
export function PartySectionPanel({
  value,
  children,
}: {
  value: string
  children: ReactNode
}) {
  const fullPage = useContext(FullPageContext)
  return (
    <TabsContent value={value} className={fullPage ? "mt-0" : "mt-2"}>
      {children}
    </TabsContent>
  )
}

/** The Notes tab, with a red dot while a follow-up is due or overdue. */
export function PartyNotesTabTrigger({ partyId }: { partyId: string }) {
  const notes = usePartyNotes(partyId)
  const today = shopToday()
  const due = openFollowUps(notes.data?.rows ?? []).filter((note) => {
    const state = followUpState(note, today)
    return state === "overdue" || state === "today"
  })
  return (
    <TabsTrigger value="notes">
      <HugeiconsIcon icon={Note01Icon} aria-hidden="true" />
      <span className="relative">
        Notes
        {/* A due or overdue follow-up: a red dot, read out with the tab. */}
        {due.length ? (
          <>
            <Badge variant="dot" className="absolute -end-2 top-0" />
            <span className="sr-only">, {due.length} due</span>
          </>
        ) : null}
      </span>
    </TabsTrigger>
  )
}

/** The Account tab: its trigger. */
export function PartyAccountTabTrigger() {
  return (
    <TabsTrigger value="account">
      <HugeiconsIcon icon={Book02Icon} aria-hidden="true" />
      Account
    </TabsTrigger>
  )
}

/**
 * The Account tab's panel: the party's ledger for the owner and accountant,
 * a short note for everyone else.
 */
export function PartyAccountTab({
  party,
  books,
}: {
  party: Party
  books: boolean
}) {
  return (
    <PartySectionPanel value="account">
      {books ? (
        <PartyAccount party={party} />
      ) : (
        <Alert>
          <AlertTitle>Account activity</AlertTitle>
          <AlertDescription>
            Account documents are for the owner and accountant.
          </AlertDescription>
        </Alert>
      )}
    </PartySectionPanel>
  )
}

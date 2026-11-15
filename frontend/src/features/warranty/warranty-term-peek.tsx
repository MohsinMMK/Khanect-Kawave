import { useMemo, useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Agreement01Icon } from "@hugeicons/core-free-icons"

import {
  DatabasePageTitle,
  DatabasePeek,
  DatabaseProperties,
} from "@/components/database/database-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { useDatabaseViews } from "@/components/database/use-database-views"
import { CompactEmpty } from "@/components/compact-empty"
import { IconTile } from "@/components/icon-tile"
import { QueryGate } from "@/components/query-state"

import {
  DEFAULT_TERM_VIEWS,
  WARRANTY_TERMS_VIEWS_STORAGE_KEY,
  termColumns,
  type TermRow,
} from "./warranty-database"

/**
 * Warranty terms in the side peek (`term=<id>`): their name and the
 * register's columns as properties. Terms are added in Settings and never
 * change here, so the page only shows; it has no full page.
 */
export function WarrantyTermPeek({
  termId,
  term,
  loading,
  ids,
  onSwitch,
  onClose,
}: {
  /** The open terms (the URL's `term`). */
  termId: string | undefined
  /** The loaded terms with that id, if any. */
  term: TermRow | undefined
  /** The terms are still loading, or failed: shows their state. */
  loading: {
    isPending: boolean
    error: unknown
    isFetching: boolean
    refetch: () => unknown
  }
  /** The rows the register's view shows, for previous and next. */
  ids?: readonly string[]
  onSwitch?: (termId: string) => void
  onClose: () => void
}) {
  const exit = useDatabasePeekExit(Boolean(termId))
  // A closing peek keeps what it showed until it has slid away.
  const [held, setHeld] = useState(term)
  if (term && term !== held) setHeld(term)
  const shown = term ?? (termId ? undefined : held)
  const shownId = termId ?? held?.id

  if (!exit.shown || !shownId) return null
  return (
    <DatabasePeek
      label={`${shown?.name ?? "Warranty terms"}, warranty terms page`}
      noun="warranty terms"
      ids={ids}
      currentId={shownId}
      onSwitch={onSwitch}
      onClose={onClose}
      closing={exit.closing}
    >
      {shown ? (
        <TermPeekPage key={shown.id} term={shown} />
      ) : loading.isPending || loading.error ? (
        <QueryGate
          isPending={loading.isPending}
          error={loading.error}
          onRetry={() => void loading.refetch()}
          isRetrying={loading.isFetching}
          errorTitle="Could not load warranty terms"
          recovery="Warranty terms could not be loaded. Try again."
        >
          {null}
        </QueryGate>
      ) : (
        <CompactEmpty>
          These warranty terms could not be found. Choose them again in Warranty
          terms.
        </CompactEmpty>
      )}
    </DatabasePeek>
  )
}

/** The terms' icon and name, then the register's columns as properties. */
function TermPeekPage({ term }: { term: TermRow }) {
  const views = useDatabaseViews(
    WARRANTY_TERMS_VIEWS_STORAGE_KEY,
    DEFAULT_TERM_VIEWS,
    "status"
  )
  const columns = useMemo(() => termColumns(), [])
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {/* Terms change only in Settings, so the name only shows. */}
      <DatabasePageTitle
        leading={
          <IconTile size="hero">
            <HugeiconsIcon icon={Agreement01Icon} aria-hidden="true" />
          </IconTile>
        }
        value={term.name}
        label="Warranty terms name"
      />
      <DatabaseProperties
        row={term}
        columns={columns}
        views={views}
        label="Warranty terms properties"
        idPrefix={`warranty-terms-${term.id}`}
      />
    </div>
  )
}

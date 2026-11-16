/**
 * The shop's own properties on a register page: `DatabaseRegisterPage`
 * reads `definition.customProperties` and does what each page used to
 * wire by hand.
 *
 * - `useCustomProperties` for the kind: the built-in columns get the
 *   shop's names and Edit property, and the shop's own, link and stamp
 *   columns follow them; their groups follow the page's groups; New
 *   property goes in the table header's "+".
 * - each view's columns carry `serverFilter` on those whose rules the
 *   server applies (`serverRuleColumns` with `serves`), kept per set of
 *   served columns so they stay stable (`servedColumnsByView`). A source
 *   that is a function of `columnsOf`, `empty.words` (`columns`) and
 *   `rowInView` (`columns`, the unserved ones) read them.
 * - the board's lanes for the shop's select properties (`lanes`:
 *   `customLanes` or `customQueryLanes`) go before the page's own lanes,
 *   so a page lane of the same id wins.
 * - only the values of the records the register's rows need (its loaded
 *   rows and open record, `onValueRecords`), or every record's where rows
 *   load elsewhere too (a client list, a board, rows that unfold).
 *
 * A register whose views switch between two column sets of one kind
 * (Invoices and Returns) names the second set in `alternate`; its views
 * get that set's columns and groups.
 */
import { useMemo, useState, type ReactNode } from "react"

import type { CustomRecordKind } from "@/lib/custom-properties"

import { useCustomProperties } from "./database-custom-properties"
import {
  servedColumnsByView,
  type DatabaseServedRule,
} from "./database-served-columns"
import type {
  DatabaseAddAction,
  DatabaseColumn,
  DatabaseGroup,
  DatabaseOption,
  DatabaseView,
} from "./database-model"
import type {
  DatabaseColumnsOf,
  DatabaseRegisterDefinition,
  DatabaseRegisterSource,
} from "./use-database-register-page"

type Lanes<Q> = Partial<
  Record<string, (query: Q, option: DatabaseOption) => Q | null>
>

export type DatabaseRegisterProperties<R, Q> = {
  kind: CustomRecordKind
  /** The viewer may change this kind of record (`schema_manage` adds). */
  canWrite: boolean
  /** Whether a row's values may change now, such as not when archived. */
  editable?: (row: R) => boolean
  /** False holds the read (a register that is not shown). */
  enabled?: boolean
  /** New property's words; "New property" by default. */
  addLabel?: string
  /** The id the values are kept under; the definition's `rowId` by default. */
  rowId?: (row: R) => string
  /**
   * Which rules on built-in columns the server applies (keep it stable, a
   * module-level function). Without it the built-in columns keep their
   * own `serverFilter`.
   */
  serves?: DatabaseServedRule<R>
  /** False: the shop's columns do not sort (the server cannot). */
  sortable?: false
  /** Board lanes for the shop's select properties (`customLanes`). */
  lanes?: (groups: readonly DatabaseGroup<R>[]) => Lanes<Q>
  /** A second column set of the same kind, for the views `when` picks. */
  alternate?: {
    columns: readonly DatabaseColumn<R>[]
    when: (view: DatabaseView) => boolean
  }
}

type Properties<R> = {
  columns: readonly DatabaseColumn<R>[]
  groups: readonly DatabaseGroup<R>[]
  addNew?: DatabaseAddAction
}

function unsortable<R>(
  columns: readonly DatabaseColumn<R>[]
): readonly DatabaseColumn<R>[] {
  return columns.map((column) =>
    column.sortable ? { ...column, sortable: false } : column
  )
}

type Groups<R> =
  | readonly DatabaseGroup<R>[]
  | ((view: DatabaseView) => readonly DatabaseGroup<R>[])

function groupsIn<R>(groups: Groups<R> | undefined, view: DatabaseView) {
  return (typeof groups === "function" ? groups(view) : groups) ?? []
}

/** The page's groups, then the shop's (the view's set's, with `alternate`). */
function withGroups<R>(
  own: Groups<R> | undefined,
  shop: Groups<R>
): Groups<R> | undefined {
  if (typeof own !== "function" && typeof shop !== "function")
    return shop.length ? [...(own ?? []), ...shop] : own
  return (view) => [...groupsIn(own, view), ...groupsIn(shop, view)]
}

function withLanes<R, Q>(
  source: DatabaseRegisterSource<R, Q>,
  lanes: Lanes<Q> | null
): DatabaseRegisterSource<R, Q> {
  if (!lanes || source.kind === "client") return source
  return { ...source, lanes: { ...lanes, ...source.lanes } }
}

/**
 * The definition with the shop's properties in it, for the register's
 * core (`useDatabaseRegisterPage`), which knows nothing of them.
 */
function useRegisterProperties<R, Q>(
  definition: DatabaseRegisterDefinition<R, Q>,
  config: DatabaseRegisterProperties<R, Q>,
  main: Properties<R>,
  second: Properties<R> | null
): DatabaseRegisterDefinition<R, Q> {
  const { serves, sortable, alternate } = config
  const when = alternate?.when
  const mainColumns = useMemo(
    () => (sortable === false ? unsortable(main.columns) : main.columns),
    [main.columns, sortable]
  )
  const secondSet = second?.columns
  const secondColumns = useMemo(
    () => (secondSet && sortable === false ? unsortable(secondSet) : secondSet),
    [secondSet, sortable]
  )
  const columnsOf = useMemo(() => {
    const mainOf = servedColumnsByView(mainColumns, serves)
    const secondOf = secondColumns
      ? servedColumnsByView(secondColumns, serves)
      : null
    return (view: DatabaseView) =>
      secondOf && when?.(view) ? secondOf(view) : mainOf(view)
  }, [mainColumns, secondColumns, serves, when])

  const mainGroups = main.groups
  const secondGroups = second?.groups
  const shopGroups: Groups<R> =
    secondGroups && when
      ? (view) => (when(view) ? secondGroups : mainGroups)
      : mainGroups
  const lanes = config.lanes ? config.lanes(mainGroups) : null

  const { source, byView, groups, addProperty } = definition
  return {
    ...definition,
    columns: mainColumns,
    byView: (view) => ({ ...byView?.(view), columns: columnsOf(view) }),
    groups: withGroups(groups, shopGroups),
    addProperty: addProperty ?? main.addNew,
    source:
      typeof source === "function"
        ? (of: DatabaseColumnsOf<R>) => withLanes(source(of), lanes)
        : withLanes(source, lanes),
  }
}

/**
 * Told which records' values the register's rows need (`onValueRecords`
 * of `useDatabaseRegisterPage`); null for every record.
 */
type ValueRecords = (ids: readonly string[] | null) => void

type RegisterProps<R, Q> = {
  definition: DatabaseRegisterDefinition<R, Q>
  config: DatabaseRegisterProperties<R, Q>
  render: (
    definition: DatabaseRegisterDefinition<R, Q>,
    onValueRecords?: ValueRecords
  ) => ReactNode
}

const NO_RECORDS: readonly string[] = []

/**
 * The records whose values to read: none until the register tells (the
 * properties alone, while its rows load), then its rows' or every one.
 */
function useValueRecords() {
  const [told, setTold] = useState<readonly string[] | null>()
  const recordIds: readonly string[] | undefined =
    told === undefined ? NO_RECORDS : (told ?? undefined)
  const onValueRecords: ValueRecords = setTold
  return { recordIds, onValueRecords }
}

function propertyOptions<R, Q>(
  definition: DatabaseRegisterDefinition<R, Q>,
  config: DatabaseRegisterProperties<R, Q>,
  columns: readonly DatabaseColumn<R>[],
  recordIds: readonly string[] | undefined
) {
  return {
    kind: config.kind,
    columns,
    rowId: config.rowId ?? definition.rowId,
    canWrite: config.canWrite,
    editable: config.editable,
    enabled: config.enabled,
    addLabel: config.addLabel,
    recordIds,
  }
}

function OneSet<R, Q>({ definition, config, render }: RegisterProps<R, Q>) {
  const { recordIds, onValueRecords } = useValueRecords()
  const main = useCustomProperties(
    propertyOptions(definition, config, definition.columns, recordIds)
  )
  return render(
    useRegisterProperties(definition, config, main, null),
    onValueRecords
  )
}

function TwoSets<R, Q>({
  definition,
  config,
  render,
  alternate,
}: RegisterProps<R, Q> & { alternate: readonly DatabaseColumn<R>[] }) {
  const { recordIds, onValueRecords } = useValueRecords()
  const main = useCustomProperties(
    propertyOptions(definition, config, definition.columns, recordIds)
  )
  const second = useCustomProperties(
    propertyOptions(definition, config, alternate, recordIds)
  )
  return render(
    useRegisterProperties(definition, config, main, second),
    onValueRecords
  )
}

/**
 * Renders `render` with the definition the shop's properties complete;
 * a definition without `customProperties` passes through untouched.
 */
export function WithRegisterProperties<R, Q>({
  definition,
  render,
}: {
  definition: DatabaseRegisterDefinition<R, Q>
  /** `onValueRecords` goes to the register, for the rows' values. */
  render: (
    definition: DatabaseRegisterDefinition<R, Q>,
    onValueRecords?: ValueRecords
  ) => ReactNode
}) {
  const config = definition.customProperties
  if (!config) return render(definition)
  return config.alternate ? (
    <TwoSets
      definition={definition}
      config={config}
      render={render}
      alternate={config.alternate.columns}
    />
  ) : (
    <OneSet definition={definition} config={config} render={render} />
  )
}

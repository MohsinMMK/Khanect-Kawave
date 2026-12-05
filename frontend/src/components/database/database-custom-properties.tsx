import {
  hashKey,
  type QueryClient,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { useCallback, useMemo, useRef } from "react"

import { errorMessage } from "@/components/form-utils"
import {
  CUSTOM_PROPERTY_FILTERS_MAX,
  CUSTOM_VALUES_MAX_RECORDS,
  PROPERTY_TYPE_GROUPS,
  RETYPE_TYPES,
  changeCustomProperty,
  checkBuiltInField,
  checkCustomTypeChange,
  BUILT_IN_TYPES,
  builtInType,
  fetchCustomProperties,
  fetchCustomPropertiesFor,
  isComputedType,
  searchCustomPeople,
  searchCustomRecords,
  setBuiltInLabel,
  setCustomValue,
  type CustomBackLinks,
  type CustomProperty,
  type CustomPropertyFilter,
  type CustomPropertyQuery,
  type CustomPropertySet,
  type CustomPropertyType,
  type CustomPropertySort,
  type CustomPropertyValue,
  type CustomRecordKind,
  type CustomSystemLinks,
  type RecordStamp,
  SYSTEM_LINKS_SHOWN,
  accessFor,
} from "@/lib/custom-properties"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { phoneProblem } from "@/lib/phone-number"
import { formatShop } from "@/lib/shop-time"
import { keys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"

import { activeRule } from "./database-engine"
import { serverRules } from "./database-server-rules"
import { RECORD_KINDS } from "./database-kinds"
import type { RecordLink } from "./database-links-model"
import {
  STAMP_COLUMN_PREFIX,
  SYSTEM_LINK_COLUMN_PREFIX,
  columnType,
  viewSorts,
  type DatabaseColumn,
  type DatabaseEdit,
  type DatabaseEditStart,
  type DatabaseGroup,
  type DatabaseOption,
  type DatabasePanelAction,
  type DatabaseRetype,
  type DatabaseRule,
  type DatabaseView,
} from "./database-model"
import { BuiltInPropertyPanel } from "./database-built-in-property"
import { CustomPropertyEditor } from "./database-custom-property-editor"
import { propertyWrite, retypePatch } from "./database-custom-property-write"
import { PROPERTY_TYPES, propertyColumn } from "./database-property"

/*
 * Properties a shop adds itself (DESIGN.md "Database views"): one hook
 * gives a register and its record page the shop's own columns after the
 * built-in ones, "New property" for their add menus, and the form that
 * adds, renames or removes a property. Each is built from its shared
 * property type, so it shows, edits and checks like every other column.
 * A linked record property also shows on the records it links to, as a
 * column that only reads: the link changes from the side it was added on.
 * A person property names the shop's staff; an ID numbers every record by
 * itself and only shows. Choices carry their colour (a status choice also
 * its group); a custom column sorts, filters and (a select or status)
 * groups a board like a built-in one, and a server-paged register
 * sends what the server can apply (`customRulesToQuery`, `customSortOf`).
 */

const CUSTOM_PREFIX = "custom-"

/*
 * Value writes still under way in one query cache, and whether a settled
 * one asked for the server's copy again. The read (of every kind, since
 * lookups and rollups read through others) waits for the last of them: a
 * read made while another write is still saving, on this page, a second
 * set on it (invoices and returns) or an open peek, would answer without
 * it and put that cell's old value back in view.
 */
/**
 * The records a read names, once each and sorted, so one set of rows shares
 * a cache entry; undefined reads every record's values (none named, or
 * more than one read may name).
 */
function valueScope(
  recordIds: readonly string[] | undefined
): string[] | undefined {
  if (recordIds === undefined) return undefined
  const ids = [...new Set(recordIds)].sort()
  return ids.length > CUSTOM_VALUES_MAX_RECORDS ? undefined : ids
}

type WritesUnderWay = { underWay: number; readAfter: boolean }
const WRITES_BY_CACHE = new WeakMap<QueryClient, WritesUnderWay>()

function writesIn(queryClient: QueryClient): WritesUnderWay {
  let writes = WRITES_BY_CACHE.get(queryClient)
  if (!writes) {
    writes = { underWay: 0, readAfter: false }
    WRITES_BY_CACHE.set(queryClient, writes)
  }
  return writes
}

/** A custom column's id, kept apart from the built-in columns' ids. */
export function customColumnId(propertyId: string) {
  return `${CUSTOM_PREFIX}${propertyId}`
}

/** Where a download keeps the values of rows beyond the screen's. */
const EXPORT_KEY_END = "export"
function customExportKey(kind: CustomRecordKind) {
  return [...keys.customProperties(kind), EXPORT_KEY_END] as const
}

/**
 * Reads the values of `recordIds` (any number, such as every row a
 * download collected) so the kind's columns show them for rows the
 * screen has not loaded. Call it before reading those rows' columns.
 */
export async function loadCustomExportValues(
  queryClient: QueryClient,
  kind: CustomRecordKind,
  recordIds: readonly string[]
): Promise<void> {
  await queryClient.fetchQuery({
    queryKey: customExportKey(kind),
    queryFn: () => fetchCustomPropertiesFor(kind, recordIds),
    staleTime: 0,
    gcTime: 60_000,
  })
}

/** The property a custom column shows, or null for any other column. */
export function customPropertyIdOf(columnId: string): string | null {
  return columnId.startsWith(CUSTOM_PREFIX)
    ? columnId.slice(CUSTOM_PREFIX.length)
    : null
}

/** A back-link column's id: the property seen from the linked side. */
export function backLinkColumnId(propertyId: string) {
  return `backlink-${propertyId}`
}

/** What each kind of record is called, plural. */
const KIND_NOUNS: Record<CustomRecordKind, string> = {
  customer: "customers",
  supplier: "suppliers",
  catalog_item: "catalog items",
  catalog_product: "catalog models",
  catalog_brand: "brands",
  catalog_category: "categories",
  catalog_service: "services",
  device: "devices",
  sale: "invoices",
  purchase: "bills",
  quote: "quotes",
  purchase_order: "purchase orders",
}

/** The types whose values are choices the shop names. */
const CHOICE_TYPES: ReadonlySet<CustomPropertyType> = new Set([
  "select",
  "multi_select",
  "status",
])

/**
 * Change type's list: every type a shop's property may change to, by
 * group; never a lookup or rollup, which keep the type they were made with.
 */
const RETYPE_OPTIONS: DatabaseRetype["options"] = PROPERTY_TYPE_GROUPS.flatMap(
  (group) =>
    group.types
      .filter((value) => RETYPE_TYPES.includes(value))
      .map((value) => ({
        value,
        label: PROPERTY_TYPES[value].label,
        icon: PROPERTY_TYPES[value].icon,
        group: group.label,
      }))
)

/** Why a lookup's or rollup's type stays (owner decision 4). */
export const COMPUTED_TYPE_LOCK =
  "A lookup or rollup keeps its type. Add a new property for another type."

const BUILT_IN_RETYPE_OPTIONS = RETYPE_OPTIONS.filter((option) =>
  BUILT_IN_TYPES.some((type) => type === option.value)
)

/**
 * The shop's own properties for one kind of record. `columns` is the
 * built-in columns with the shop's after them; `groups` is a board
 * grouping per select property, for a page that offers them; `addNew` is
 * New property's panel, there when the viewer may add one. Editing a
 * property is a panel in its column's menu (`edit`), never a dialog.
 */
export function useCustomProperties<R>({
  kind,
  columns: base,
  rowId,
  canWrite,
  editable,
  enabled = true,
  addLabel = "New property",
  recordIds,
}: {
  kind: CustomRecordKind
  columns: readonly DatabaseColumn<R>[]
  /** The record's id the values are kept under. */
  rowId: (row: R) => string
  /** The viewer may change this kind of record. */
  canWrite: boolean
  /** Whether this row's values may change now, such as not when archived. */
  editable?: (row: R) => boolean
  /** False holds the read (a register that is not shown); true by default. */
  enabled?: boolean
  /**
   * The add action's words: "New brand property" where one register shows
   * two kinds of record; "New property" by default.
   */
  addLabel?: string
  /**
   * The records whose values to read (the rows on screen); every record's
   * when left out. An empty list reads the properties alone.
   */
  recordIds?: readonly string[]
}): {
  columns: readonly DatabaseColumn<R>[]
  groups: readonly DatabaseGroup<R>[]
  addNew?: DatabasePanelAction
} {
  // What a record is, plural, for the form's words: "customers".
  const { noun } = RECORD_KINDS[kind]
  const queryClient = useQueryClient()
  // Every read of this kind sits under `kindKey`; a read of some records'
  // values adds their ids, so a save or a change refreshes them all.
  const kindKey = keys.customProperties(kind)
  const scope = useMemo(() => valueScope(recordIds), [recordIds])
  const queryKey =
    scope === undefined ? kindKey : [...kindKey, "records", scope.join(",")]
  const inScope = useMemo(() => scope && new Set(scope), [scope])
  const { data } = useQuery({
    queryKey,
    queryFn: () => fetchCustomProperties(kind, scope),
    enabled,
    // Other rows' values of this kind stay on screen until these rows'
    // arrive; another kind's properties never stand in.
    placeholderData: (previous, previousQuery) =>
      previousQuery &&
      hashKey(previousQuery.queryKey.slice(0, kindKey.length)) ===
        hashKey(kindKey)
        ? previous
        : undefined,
  })
  // Adding, changing and removing a property needs `schema_manage` (the
  // owner, and an accountant unless turned off) on a page where they may
  // change the records; setting values follows `canWrite`.
  const { user } = useAuth()
  const canDefine = canWrite && can(user, "schema_manage")
  const role = user?.role

  /** The newest write started for each cell, so an older answer yields. */
  const latestWrite = useRef(new Map<string, number>())
  /** The last write sent for each cell; the next one waits for it. */
  const writeQueue = useRef(new Map<string, Promise<void>>())
  /* Value writes under way in this cache, shared by every page and peek. */
  const writes = writesIn(queryClient)

  /*
   * One record's value, shown at once and then saved. Writes to one cell
   * run one at a time, in the order they were made (a per-cell queue);
   * a write's answer only lands in the cache while no later write to that
   * cell has started, so a slow earlier answer never puts back a stale
   * value. A refused write puts back what was there before it, unless a
   * later write has replaced it, and reads the server's copy again.
   */
  const writeValue = useCallback(
    async (
      propertyId: string,
      recordId: string,
      value: CustomPropertyValue | null,
      /** The linked records' names, so their chips show at once. */
      names?: Record<string, string>
    ) => {
      const cell = `${propertyId}:${recordId}`
      const seq = (latestWrite.current.get(cell) ?? 0) + 1
      latestWrite.current.set(cell, seq)
      const isLatest = () => latestWrite.current.get(cell) === seq
      // Every read of this kind: the register's rows and any open record.
      const key = keys.customProperties(kind)
      const update = (change: (set: CustomPropertySet) => CustomPropertySet) =>
        queryClient.setQueriesData<CustomPropertySet>(
          { queryKey: key },
          (set) => (set ? change(set) : set)
        )
      // Each write to this cell waits for the one before it to settle.
      const before = writeQueue.current.get(cell) ?? Promise.resolve()
      const request = before
        .catch(() => undefined)
        .then(() => setCustomValue(propertyId, recordId, value))
      const settled = request.then(
        () => undefined,
        () => undefined
      )
      writeQueue.current.set(cell, settled)
      void settled.then(() => {
        if (writeQueue.current.get(cell) === settled)
          writeQueue.current.delete(cell)
      })
      writes.underWay += 1
      /** Settles this write; the last one under way reads the server's copy. */
      const settle = (read: boolean) => {
        writes.underWay -= 1
        if (read) writes.readAfter = true
        if (writes.underWay > 0 || !writes.readAfter) return
        writes.readAfter = false
        // Lookups, rollups and edited stamps are worked out by the server,
        // here and in kinds that read through this one.
        void queryClient.invalidateQueries({
          queryKey: keys.allCustomProperties,
        })
      }
      let previous: CustomPropertyValue | null | undefined
      try {
        // Shown at once; an older read in flight must not put it back.
        // A download's read is left running, or it would lose its rows.
        await queryClient.cancelQueries({
          queryKey: key,
          predicate: (query) => query.queryKey.at(-1) !== EXPORT_KEY_END,
        })
        previous = queryClient
          .getQueriesData<CustomPropertySet>({ queryKey: key })
          .map(([, set]) => set?.values[recordId])
          .find((values) => values !== undefined)?.[propertyId]
        update((set) => ({
          ...withValue(set, propertyId, recordId, value),
          records: names ? { ...set.records, ...names } : set.records,
        }))
      } catch {
        // The early copy is only for show; the save below still settles
        // this write, so the count of writes under way stays true.
      }
      try {
        const saved = await request
        const latest = isLatest()
        if (latest)
          update((set) => withValue(set, propertyId, recordId, saved.value))
        settle(latest)
        void queryClient.invalidateQueries({
          queryKey: keys.recordActivity(kind, recordId),
        })
        return saved
      } catch (error) {
        const latest = isLatest()
        if (latest)
          update((set) =>
            withValue(set, propertyId, recordId, previous ?? null)
          )
        settle(latest)
        throw error
      }
    },
    [kind, queryClient, writes]
  )

  const save = useCallback(
    async (propertyId: string, recordId: string, next: CustomPropertyValue) => {
      await writeValue(propertyId, recordId, next)
    },
    [writeValue]
  )

  const savePeople = useCallback(
    async (
      property: CustomProperty,
      recordId: string,
      next: { id: string; label: string }[]
    ) => {
      await writeValue(
        property.id,
        recordId,
        next.map((person) => person.id),
        Object.fromEntries(next.map((person) => [person.id, person.label]))
      )
    },
    [writeValue]
  )

  const saveLinks = useCallback(
    async (property: CustomProperty, recordId: string, next: RecordLink[]) => {
      await writeValue(
        property.id,
        recordId,
        next.map((link) => link.id),
        Object.fromEntries(next.map((link) => [link.id, link.label]))
      )
      // The linked records show the link back: read their side again.
      if (property.target_kind)
        void queryClient.invalidateQueries({
          queryKey: keys.customProperties(property.target_kind),
        })
    },
    [queryClient, writeValue]
  )

  /*
   * Change type from a column's menu, like Notion's. A change that keeps
   * every value happens at once; one that would clear values, or needs
   * more (a linked record's kind, a choice list to fill), answers with
   * where Edit property should open, which the menu opens in its place.
   */
  const retype = useCallback(
    async (
      property: CustomProperty,
      type: CustomPropertyType
    ): Promise<DatabaseEditStart | void> => {
      if (type === "relation") return { type }
      try {
        const check = await checkCustomTypeChange(property.id, {
          property_type: type,
        })
        if (check.unfit > 0) return { type, check }
        const changed = await changeCustomProperty(property.id, {
          ...propertyWrite(property),
          ...retypePatch(property, type),
        })
        await queryClient.invalidateQueries({ queryKey: kindKey })
        toast.success(`${property.name} is now ${PROPERTY_TYPES[type].label}.`)
        // Nothing to choose from yet: open it to add the choices.
        if (CHOICE_TYPES.has(type) && !changed.options.length) return {}
      } catch (error) {
        toast.error(errorMessage(error))
        void queryClient.invalidateQueries({ queryKey: kindKey })
      }
    },
    [queryClient, kindKey]
  )

  /*
   * Renames a built-in column for the whole shop, in every view (owner
   * decision 2). Its own name again, or none, puts the column's name back.
   * Shown at once; a refused name reads the server's again.
   */
  const renameBuiltIn = useCallback(
    async (field: string, own: string, name: string) => {
      const label = name.trim() && name.trim() !== own ? name.trim() : null
      queryClient.setQueriesData<CustomPropertySet>(
        { queryKey: kindKey },
        (set) => {
          if (!set) return set
          const labels = { ...set.labels }
          if (label) labels[field] = label
          else delete labels[field]
          return { ...set, labels }
        }
      )
      try {
        const labels = await setBuiltInLabel({
          record_kind: kind,
          field,
          label,
        })
        queryClient.setQueriesData<CustomPropertySet>(
          { queryKey: kindKey },
          (set) => (set ? { ...set, labels } : set)
        )
      } catch (error) {
        toast.error(errorMessage(error))
        void queryClient.invalidateQueries({ queryKey: kindKey })
      }
    },
    [kind, queryClient, kindKey]
  )

  /** Renames the property itself, for every record, from a menu's name. */
  const rename = useCallback(
    async (property: CustomProperty, name: string) => {
      try {
        await changeCustomProperty(property.id, {
          ...propertyWrite(property),
          name,
        })
      } catch (error) {
        toast.error(errorMessage(error))
      } finally {
        void queryClient.invalidateQueries({ queryKey: kindKey })
      }
    },
    [queryClient, kindKey]
  )

  /*
   * A built-in column of this kind (`copy`) offers Edit property and
   * Change type too. Its field feeds documents and the books, so a new
   * type makes a property of the shop's own from its values, which takes
   * the column's place (database-built-in-property.tsx).
   */
  const builtInColumn = useCallback(
    (column: DatabaseColumn<R>, ids: () => readonly string[]) => {
      const copy = column.copy
      if (!copy || copy.kind !== kind || column.retype || column.edit)
        return column
      const current = builtInType(column.propertyType)
      const key = keys.customProperties(kind)
      const edit: DatabaseEdit = {
        label: "Edit property",
        panel: ({ start, onClose, onBack, onReplace }) => (
          <BuiltInPropertyPanel
            kind={kind}
            field={copy.field}
            name={column.label}
            current={current}
            noun={noun}
            start={start}
            onClose={onClose}
            onBack={onBack}
            onCreated={async (propertyId) => {
              await queryClient.invalidateQueries({ queryKey: key })
              onReplace?.(column.id, customColumnId(propertyId), [
                ...ids(),
                customColumnId(propertyId),
              ])
            }}
          />
        ),
      }
      const retype: DatabaseRetype = {
        current: current ?? "",
        options: BUILT_IN_RETYPE_OPTIONS,
        // Always asks first: the column becomes the shop's own property.
        onSelect: async (value) => {
          const type = builtInType(value)
          if (!type || type === current) return
          try {
            const check = await checkBuiltInField({
              record_kind: kind,
              field: copy.field,
              property_type: type,
            })
            return { type, check }
          } catch (error) {
            toast.error(errorMessage(error))
          }
        },
      }
      return { ...column, edit, retype }
    },
    [kind, noun, queryClient]
  )

  const properties = data?.properties ?? NO_PROPERTIES
  const systemLinks = data?.system_links ?? NO_SYSTEM_LINKS
  const panelOf = useCallback(
    (propertyId: string | null) =>
      ({
        start,
        onClose,
        onBack,
      }: {
        start?: DatabaseEditStart
        onClose: () => void
        onBack?: () => void
      }) => (
        <CustomPropertyEditor
          kind={kind}
          noun={noun}
          propertyId={propertyId}
          properties={properties}
          systemLinks={systemLinks}
          start={start}
          onClose={onClose}
          onBack={onBack}
          onChanged={() =>
            // A linked record property shows on its target kind's side too.
            queryClient.invalidateQueries({
              queryKey: keys.allCustomProperties,
            })
          }
        />
      ),
    [kind, noun, properties, systemLinks, queryClient]
  )

  const columns = useMemo(() => {
    // A row's values: those read for the screen's rows, or for a row
    // beyond them (a download of the whole view) the set read for it.
    const setOf = (row: R): CustomPropertySet => {
      if (!data || !inScope || inScope.has(rowId(row))) return data!
      return (
        queryClient.getQueryData<CustomPropertySet>(customExportKey(kind)) ??
        data
      )
    }
    // Every column on the page, in order, once worked out below: where a
    // built-in column's new property takes its place in the views.
    let ids: readonly string[] = []
    // The shop's names for its built-in columns, and (for people who may
    // change the setup) renaming one for everyone. Accounting figures
    // (`locked`) keep their own names.
    const labels = data?.labels ?? NO_LABELS
    const named = base.map((column) => {
      if (column.locked || column.rename) return column
      const label = labels[column.id] ?? column.label
      const rename = canDefine
        ? (name: string) => {
            if (name.trim() !== label)
              void renameBuiltIn(column.id, column.label, name)
          }
        : undefined
      return label === column.label && !rename
        ? column
        : { ...column, label, ...(rename ? { rename } : {}) }
    })
    // Only people who may change properties see why a type stays.
    const builtIns = canDefine
      ? named.map((column) => builtInColumn(column, () => ids))
      : named.map((column) =>
          column.typeLock ? { ...column, typeLock: undefined } : column
        )
    const stamps = data ? stampColumns<R>(setOf, rowId) : NO_STAMPS
    const systemLinks = data
      ? data.system_links.map((system) =>
          systemLinkColumn<R>(system, rowId, setOf)
        )
      : NO_STAMPS
    if (!data?.properties.length && !data?.back_links.length) {
      const all = [
        ...builtIns,
        ...(systemLinks as DatabaseColumn<R>[]),
        ...(stamps as DatabaseColumn<R>[]),
      ]
      ids = all.map((column) => column.id)
      return all
    }
    const valueOf = (row: R, property: CustomProperty) =>
      setOf(row).values[rowId(row)]?.[property.id]
    // A property the owner made view only for this role: its values only
    // show, and it is not theirs to rename, retype or edit.
    const opened = (property: CustomProperty) =>
      accessFor(property, role) === "edit"
    const writes = (property: CustomProperty) => canWrite && opened(property)
    const defines = (property: CustomProperty) => canDefine && opened(property)
    const valueLockOf = (property: CustomProperty) =>
      opened(property) ? undefined : VIEW_ONLY
    const editOf = (property: CustomProperty): DatabaseEdit | undefined =>
      defines(property)
        ? { label: "Edit property", panel: panelOf(property.id) }
        : undefined
    const renameOf = (property: CustomProperty) =>
      defines(property)
        ? (name: string) => {
            if (name !== property.name) void rename(property, name)
          }
        : undefined
    const retypeOf = (property: CustomProperty): DatabaseRetype | undefined =>
      defines(property) && !isComputedType(property.property_type)
        ? {
            current: property.property_type,
            options: RETYPE_OPTIONS,
            onSelect: (value) => {
              const type = RETYPE_TYPES.find((known) => known === value)
              return type ? retype(property, type) : undefined
            },
          }
        : undefined
    const custom = data.properties.map((property) => {
      const target = property.target_kind
      if (property.property_type === "relation" && target)
        return propertyColumn<R>({
          type: "relation",
          id: customColumnId(property.id),
          label: property.name,
          editable,
          edit: editOf(property),
          rename: renameOf(property),
          retype: retypeOf(property),
          valueLock: valueLockOf(property),
          read: (row) =>
            linksOf(valueOf(row, property), target, setOf(row).records),
          search: writes(property)
            ? async (text) =>
                (await searchCustomRecords(target, text)).map((record) => ({
                  kind: target,
                  ...record,
                }))
            : undefined,
          save: writes(property)
            ? (row, next) => saveLinks(property, rowId(row), next)
            : undefined,
        })
      if (property.property_type === "person")
        return propertyColumn<R>({
          type: "person",
          id: customColumnId(property.id),
          label: property.name,
          editable,
          edit: editOf(property),
          rename: renameOf(property),
          retype: retypeOf(property),
          valueLock: valueLockOf(property),
          read: (row) => peopleOf(valueOf(row, property), setOf(row).records),
          search: writes(property) ? searchCustomPeople : undefined,
          save: writes(property)
            ? (row, next) => savePeople(property, rowId(row), next)
            : undefined,
        })
      return customColumn<R>({
        property,
        read: (row) => valueOf(row, property),
        typeLock:
          defines(property) && isComputedType(property.property_type)
            ? COMPUTED_TYPE_LOCK
            : undefined,
        save: writes(property)
          ? (row, next) => save(property.id, rowId(row), next)
          : undefined,
        valueLock: valueLockOf(property),
        editable,
        edit: editOf(property),
        rename: renameOf(property),
        retype: retypeOf(property),
      })
    })
    const backLinks = data.back_links.map((back) =>
      backLinkColumn<R>(back, rowId, setOf)
    )
    const all = [
      ...builtIns,
      ...custom,
      ...backLinks,
      ...systemLinks,
      ...stamps,
    ]
    ids = all.map((column) => column.id)
    return all
  }, [
    base,
    builtInColumn,
    data,
    rowId,
    canWrite,
    canDefine,
    editable,
    save,
    saveLinks,
    savePeople,
    retype,
    rename,
    renameBuiltIn,
    panelOf,
    role,
    inScope,
    queryClient,
    kind,
  ])

  // A select or status property groups a board; moving a card sets its
  // choice.
  const groups = useMemo<DatabaseGroup<R>[]>(() => {
    if (!data?.properties.length) return NO_GROUPS
    return data.properties
      .filter(
        (property) =>
          property.property_type === "select" ||
          property.property_type === "status"
      )
      .map((property) => ({
        id: customColumnId(property.id),
        label: property.name,
        icon: PROPERTY_TYPES[property.property_type].icon,
        options: [
          ...toned(property),
          { value: "", label: `No ${property.name.toLowerCase()}` },
        ],
        of: (row: R) => {
          const value = data.values[rowId(row)]?.[property.id]
          return typeof value === "string" &&
            property.options.some((option) => option.id === value)
            ? value
            : ""
        },
        move:
          canWrite && accessFor(property, role) === "edit"
            ? (row: R, to: string) => {
                if (editable && !editable(row))
                  return Promise.reject(
                    new Error(
                      `This record's ${property.name} cannot change now.`
                    )
                  )
                return save(property.id, rowId(row), to)
              }
            : undefined,
        locked:
          accessFor(property, role) === "edit"
            ? `Only people who may change ${noun} can move them`
            : VIEW_ONLY,
      }))
  }, [data, rowId, canWrite, editable, save, noun, role])

  const addNew = useMemo<DatabasePanelAction | undefined>(
    () => (canDefine ? { label: addLabel, panel: panelOf(null) } : undefined),
    [canDefine, addLabel, panelOf]
  )

  return { columns, groups, addNew }
}

const NO_GROUPS: never[] = []
/** Why a property's values only show for this person. */
const VIEW_ONLY = "Only the owner can change this"
const NO_PROPERTIES: never[] = []
const NO_STAMPS: never[] = []
const NO_LABELS: Record<string, string> = {}
const NO_VALUES: readonly string[] = []
const NO_SYSTEM_LINKS: CustomSystemLinks[] = []

/** A stamp column's id: `created_at`, `created_by`, `edited_at`, `edited_by`. */
export function stampColumnId(field: keyof RecordStamp) {
  return `${STAMP_COLUMN_PREFIX}${field}`
}

/*
 * Who made each record and who changed it last, and when (owner
 * decisions 6 and 7): four columns every record table has, read only,
 * which start hidden until a view shows them. A record from before the
 * stamps were kept names nobody rather than a guessed person.
 */
function stampColumns<R>(
  setOf: (row: R) => CustomPropertySet,
  rowId: (row: R) => string
): DatabaseColumn<R>[] {
  const stampOf = (row: R) => setOf(row).stamps[rowId(row)]
  const person = (row: R, id: string | null | undefined) =>
    id ? [{ id, label: setOf(row).records[id] ?? "Former staff" }] : []
  return [
    propertyColumn<R>({
      type: "date",
      id: stampColumnId("created_at"),
      // Short labels fit the 120px phone label column (DESIGN.md).
      label: "Created",
      width: 180,
      sortable: true,
      read: (row) => stampOf(row)?.created_at,
      format: (value) => formatShop(value),
    }),
    propertyColumn<R>({
      type: "person",
      id: stampColumnId("created_by"),
      label: "Created by",
      read: (row) => person(row, stampOf(row)?.created_by),
    }),
    propertyColumn<R>({
      type: "date",
      id: stampColumnId("edited_at"),
      label: "Edited",
      width: 180,
      sortable: true,
      read: (row) => stampOf(row)?.edited_at,
      format: (value) => formatShop(value),
    }),
    propertyColumn<R>({
      type: "person",
      id: stampColumnId("edited_by"),
      label: "Edited by",
      read: (row) => person(row, stampOf(row)?.edited_by),
    }),
  ]
}

/** A property's choices as database options, each in its colour. */
function toned(property: CustomProperty): DatabaseOption[] {
  return property.options.map((option) => ({
    value: option.id,
    label: option.label,
    // The server sends every choice with its colour (secondary for those
    // saved before colours existed).
    tone: option.color,
  }))
}

/*
 * What a server-paged register sends for the shop's own columns. The
 * server takes `cp_filter` (every filter must hold, at most ten) and one
 * `cp_sort` ahead of the list's own order (docs/api.md "Custom
 * properties"). A rule it cannot apply stays on the loaded rows, which
 * the toolbar says.
 */

const FIGURE = /^-?\d+(\.\d+)?$/
const DAY = /^\d{4}-\d{2}-\d{2}$/

function ruleList(value: DatabaseRule["value"]): string[] {
  if (Array.isArray(value)) return value.map(String)
  return value === null || value === undefined || value === ""
    ? []
    : [String(value)]
}

/**
 * The server filters for one working rule on a custom column, or null when
 * the server cannot apply it (an Or rule, a "not" rule, several choices of
 * a select, a relation, which rules read by name, not by id, a lookup or a
 * rollup).
 */
export function customRuleFilters<R>(
  rule: DatabaseRule,
  column: DatabaseColumn<R>
): CustomPropertyFilter[] | null {
  const propertyId = customPropertyIdOf(column.id)
  // A lookup's or rollup's values are worked out on every read, so the
  // server neither filters nor sorts by them; the rule stays on the
  // loaded rows.
  if (!propertyId || rule.or || isComputedType(column.propertyType)) return null
  const op = rule.op
  if (op === "empty" || op === "not_empty") return [{ propertyId, op }]
  const values = ruleList(rule.value)
  const one = values.length === 1 ? values[0] : null
  switch (columnType(column)) {
    case "text":
    case "phone":
    case "email":
    case "url":
      return (op === "contains" || op === "is") && one !== null
        ? [{ propertyId, op, value: one }]
        : null
    case "number":
    case "money":
      return (op === "eq" ||
        op === "lt" ||
        op === "lte" ||
        op === "gt" ||
        op === "gte") &&
        one !== null &&
        FIGURE.test(one.trim())
        ? [{ propertyId, op, value: one.trim() }]
        : null
    case "date":
      if (one === null || !DAY.test(one)) return null
      if (op === "is") return [{ propertyId, op: "eq", value: one }]
      return op === "before" ||
        op === "after" ||
        op === "on_or_before" ||
        op === "on_or_after"
        ? [{ propertyId, op, value: one }]
        : null
    case "select":
    case "tags": {
      // A choice deleted since the view was saved is dropped: the server
      // refuses a filter naming it, which would fail the whole list.
      const known = column.options
        ? values.filter((value) =>
            column.options?.some((option) => option.value === value)
          )
        : values
      if (values.length && !known.length) return []
      const only = known.length === 1 ? known[0] : null
      if (columnType(column) === "select")
        return op === "any_of" && only !== null
          ? [{ propertyId, op: "is", value: only }]
          : null
      if (op === "contains_any" && only !== null)
        return [{ propertyId, op: "has", value: only }]
      return op === "contains_all" && known.length
        ? known.map((value) => ({ propertyId, op: "has" as const, value }))
        : null
    }
    case "checkbox":
      if (op === "checked") return [{ propertyId, op: "is", value: true }]
      if (op === "unchecked") return [{ propertyId, op: "is", value: false }]
      return null
    default:
      return null
  }
}

/**
 * The `cp_filter` list for a view's rules on custom columns, and the
 * custom rules the server cannot apply (they stay on the loaded rows).
 * Rules on other columns are the page's own to send.
 */
export function customRulesToQuery<R>(
  rules: readonly DatabaseRule[],
  columns: readonly DatabaseColumn<R>[]
): { filters: CustomPropertyFilter[]; unsupported: DatabaseRule[] } {
  const filters: CustomPropertyFilter[] = []
  const unsupported: DatabaseRule[] = []
  for (const rule of rules) {
    const found = activeRule(rule, columns)
    if (!found || !customPropertyIdOf(found.column.id)) continue
    const sent = customRuleFilters(rule, found.column)
    if (sent && filters.length + sent.length <= CUSTOM_PROPERTY_FILTERS_MAX)
      filters.push(...sent)
    else unsupported.push(rule)
  }
  return { filters, unsupported }
}

/**
 * The `cp_sort` for a view whose first sort key is a sortable custom
 * column; null otherwise (the list's own sort then leads).
 */
export function customSortOf<R>(
  view: DatabaseView,
  columns: readonly DatabaseColumn<R>[]
): CustomPropertySort | null {
  const first = viewSorts(view)[0]
  if (!first) return null
  const propertyId = customPropertyIdOf(first.column)
  const column = columns.find((item) => item.id === first.column)
  if (!propertyId || !column?.sortable) return null
  return { propertyId, direction: first.dir }
}

/**
 * The `cp_filters` and `cp_sort` a view asks of a register whose query
 * goes to the API as is, each left out when the view has none so the
 * query reads as before. `columns` are the view's (`serverRuleColumns`).
 */
export function customPropertyQueryOf<R>(
  view: DatabaseView,
  columns: readonly DatabaseColumn<R>[]
): CustomPropertyQuery {
  const filters = customRulesToQuery(
    serverRules(view, columns),
    columns
  ).filters
  const sort = customSortOf(view, columns)
  return {
    ...(filters.length ? { cp_filters: filters } : {}),
    ...(sort ? { cp_sort: sort } : {}),
  }
}

/**
 * The columns for one view of a server-paged register, with
 * `serverFilter` on each column whose every working rule the server can
 * apply (`serves`; `customRuleFilters` for the shop's own columns), so
 * `splitRules` sends those and leaves the rest on the loaded rows. A
 * column that is a later sort key stays in the browser, since the server
 * sorts by one key only and `clientSortKeys` skips served columns, and
 * the custom filters stop at the server's ten. Without `serves`, the
 * built-in columns keep the `serverFilter` the register gave them. Returns
 * `columns` itself when nothing changes.
 */
export function serverRuleColumns<R>(
  columns: readonly DatabaseColumn<R>[],
  view: DatabaseView,
  serves?: (rule: DatabaseRule, column: DatabaseColumn<R>) => boolean
): readonly DatabaseColumn<R>[] {
  const byColumn = new Map<string, DatabaseRule[]>()
  for (const rule of view.rules ?? []) {
    if (!activeRule(rule, columns)) continue
    byColumn.set(rule.column, [...(byColumn.get(rule.column) ?? []), rule])
  }
  const laterSorts = new Set(
    viewSorts(view)
      .slice(1)
      .map((sort) => sort.column)
  )
  let customFilters = 0
  let changed = false
  const next = columns.map((column) => {
    if (!serves && !customPropertyIdOf(column.id)) return column
    const rules = byColumn.get(column.id)
    let server = false
    if (rules?.length) {
      if (customPropertyIdOf(column.id)) {
        const sent = rules.map((rule) => customRuleFilters(rule, column))
        const count = sent.reduce((sum, list) => sum + (list?.length ?? 0), 0)
        server =
          !laterSorts.has(column.id) &&
          sent.every((list) => list !== null) &&
          customFilters + count <= CUSTOM_PROPERTY_FILTERS_MAX
        if (server) customFilters += count
      } else {
        server =
          !laterSorts.has(column.id) &&
          rules.every((rule) => !rule.or && Boolean(serves?.(rule, column)))
      }
    }
    if (Boolean(column.serverFilter) === server) return column
    changed = true
    return { ...column, serverFilter: server }
  })
  return changed ? next : columns
}

/**
 * Board lanes for the shop's select properties on a server-paged
 * register: each lane asks the server for its choice (`is`) or for no
 * choice (`empty`), beside the view's own filters, so each counts all its
 * records. A view already at the server's ten filters has no room for
 * a lane's, so its lanes are left out.
 */
export function customLanes<
  R,
  Q extends { cpFilters: readonly CustomPropertyFilter[] },
>(
  groups: readonly DatabaseGroup<R>[]
): Record<string, (query: Q, option: DatabaseOption) => Q | null> {
  const lanes: Record<string, (query: Q, option: DatabaseOption) => Q | null> =
    {}
  for (const group of groups) {
    const propertyId = customPropertyIdOf(group.id)
    if (!propertyId) continue
    lanes[group.id] = (query, option) => {
      if (query.cpFilters.length >= CUSTOM_PROPERTY_FILTERS_MAX) return null
      const filter: CustomPropertyFilter = option.value
        ? { propertyId, op: "is", value: option.value }
        : { propertyId, op: "empty" }
      return { ...query, cpFilters: [...query.cpFilters, filter] }
    }
  }
  return lanes
}

/**
 * `customLanes` for a register whose query goes to the API as is and so
 * carries `cp_filters` itself (`customPropertyQueryOf`).
 */
export function customQueryLanes<R, Q extends CustomPropertyQuery>(
  groups: readonly DatabaseGroup<R>[]
): Record<string, (query: Q, option: DatabaseOption) => Q | null> {
  const lanes: Record<string, (query: Q, option: DatabaseOption) => Q | null> =
    {}
  for (const [id, lane] of Object.entries(
    customLanes<R, { cpFilters: readonly CustomPropertyFilter[] }>(groups)
  )) {
    lanes[id] = (query, option) => {
      const next = lane({ cpFilters: query.cp_filters ?? [] }, option)
      return next && { ...query, cp_filters: next.cpFilters }
    }
  }
  return lanes
}

/** The set with one record's value replaced, or dropped when cleared. */
function withValue(
  set: CustomPropertySet,
  propertyId: string,
  recordId: string,
  value: CustomPropertyValue | null
): CustomPropertySet {
  const { [propertyId]: _old, ...rest } = set.values[recordId] ?? {}
  return {
    ...set,
    values: {
      ...set.values,
      [recordId]: value === null ? rest : { ...rest, [propertyId]: value },
    },
  }
}

/** The records a linked record value names; one since removed is left out. */
function linksOf(
  value: CustomPropertyValue | readonly string[] | undefined,
  kind: CustomRecordKind,
  records: Record<string, string>
): RecordLink[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((id) => {
    const label = records[id]
    return label === undefined ? [] : [{ kind, id, label }]
  })
}

/** The people a person value names; one no longer known is left out. */
function peopleOf(
  value: CustomPropertyValue | undefined,
  records: Record<string, string>
): { id: string; label: string }[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((id) => {
    const label = records[id]
    return label === undefined ? [] : [{ id, label }]
  })
}

/** The most decimals a custom money value keeps, as the server allows. */
const MONEY_DECIMALS = 3

/** What the server refuses in a custom amount beyond its shape. */
function moneyProblem(next: string): string | null {
  if (!next) return null
  const decimals = next.split(".")[1]?.length ?? 0
  return next.startsWith("-") || decimals > MONEY_DECIMALS
    ? "Enter an amount, such as 25.50."
    : null
}

/**
 * A linked record property seen from the records it links to: the records
 * that link here, as chips that open them. It only reads.
 */
function backLinkColumn<R>(
  back: CustomBackLinks,
  rowId: (row: R) => string,
  setOf: (row: R) => CustomPropertySet
): DatabaseColumn<R> {
  const from = back.property.record_kind
  return propertyColumn<R>({
    type: "relation",
    id: backLinkColumnId(back.property.id),
    label: `${back.property.name} (${KIND_NOUNS[from]})`,
    hint: `Shows the ${KIND_NOUNS[from]} that link here. Change the link on the ${KIND_NOUNS[from]}.`,
    read: (row) => {
      const set = setOf(row)
      const links = set.back_links.find(
        (other) => other.property.id === back.property.id
      )?.links
      return linksOf(links?.[rowId(row)], from, set.records)
    },
  })
}

/** A built-in link column's id, which starts hidden (`startsHidden`). */
export function systemLinkColumnId(key: string) {
  return `${SYSTEM_LINK_COLUMN_PREFIX}${key}`
}

/*
 * A link the record's own data keeps (a customer's invoices, a model's
 * items): a linked record column that only reads, starting hidden. The
 * link changes in the record's own flow, never in the cell.
 */
function systemLinkColumn<R>(
  system: CustomSystemLinks,
  rowId: (row: R) => string,
  setOf: (row: R) => CustomPropertySet
): DatabaseColumn<R> {
  const noun = KIND_NOUNS[system.target_kind]
  return propertyColumn<R>({
    type: "relation",
    id: systemLinkColumnId(system.key),
    label: system.label,
    hint: `Shows the newest ${SYSTEM_LINKS_SHOWN} ${noun}. These links come from the records themselves.`,
    read: (row) => {
      const set = setOf(row)
      const links = set.system_links.find(
        (other) => other.key === system.key
      )?.links
      return linksOf(links?.[rowId(row)], system.target_kind, set.records)
    },
  })
}

/** A new record's custom values, by property id, before it is saved. */
export type CustomDraft = Readonly<Record<string, CustomPropertyValue>>

/**
 * The types a new record's page can fill in before the record exists. An
 * ID and a lookup or rollup are worked out once it is saved, and people
 * and linked records need the saved page's search, so those wait for it.
 */
const DRAFT_TYPES: ReadonlySet<CustomPropertyType> = new Set([
  "text",
  "number",
  "money",
  "select",
  "multi_select",
  "status",
  "date",
  "checkbox",
  "phone",
  "email",
  "url",
])

/** Whether a new record's page offers this property (`customDraftColumn`). */
export function draftableProperty(property: CustomProperty) {
  return DRAFT_TYPES.has(property.property_type)
}

/**
 * One of the shop's own properties as a field of a new record's page (Add
 * item): the shared cell of its type, keeping what is typed in the draft.
 * The caller writes the draft with `setCustomValue` once the record exists.
 */
export function customDraftColumn({
  property,
  onChange,
}: {
  property: CustomProperty
  onChange: (propertyId: string, next: CustomPropertyValue) => void
}): DatabaseColumn<CustomDraft> {
  return customColumn<CustomDraft>({
    property,
    read: (draft) => draft[property.id],
    save: async (_draft, next) => onChange(property.id, next),
  })
}

/** One custom property as a column of its shared type. */
function customColumn<R>({
  property,
  read,
  save,
  valueLock,
  editable,
  edit,
  rename,
  retype,
  typeLock,
}: {
  property: CustomProperty
  read: (row: R) => CustomPropertyValue | undefined
  save?: (row: R, next: CustomPropertyValue) => Promise<unknown>
  valueLock?: string
  editable?: (row: R) => boolean
  edit?: DatabaseEdit
  rename?: (name: string) => void
  retype?: DatabaseRetype
  /** Why Change type shows disabled (a lookup or rollup). */
  typeLock?: string
}): DatabaseColumn<R> {
  const common = {
    id: customColumnId(property.id),
    label: property.name,
    ...(valueLock ? { valueLock } : {}),
    editable,
    edit,
    rename,
    retype,
    // The server sorts every type but several choices and links.
    sortable: true,
  }
  const text = (row: R) => {
    const value = read(row)
    return typeof value === "string" ? value : ""
  }
  const options = toned(property)
  switch (property.property_type) {
    case "select":
    case "status":
      return {
        ...propertyColumn<R>({
          ...common,
          type: "select",
          // A status is a choice in a group, with its own icon.
          icon: PROPERTY_TYPES[property.property_type].icon,
          read: text,
          // The cell offers None to clear the choice.
          options: [{ value: "", label: "None" }, ...options],
          save,
        }),
        // Rules, sort and grouping read the real choices only.
        options,
      }
    case "multi_select":
      return propertyColumn<R>({
        ...common,
        sortable: false,
        type: "multi_select",
        read: (row) => {
          const value = read(row)
          return Array.isArray(value) ? value : []
        },
        options,
        save,
      })
    case "checkbox":
      return propertyColumn<R>({
        ...common,
        type: "checkbox",
        read: (row) => read(row) === true,
        save,
      })
    case "date":
      return propertyColumn<R>({ ...common, type: "date", read: text, save })
    case "number":
      return propertyColumn<R>({ ...common, type: "number", read: text, save })
    case "money":
      return propertyColumn<R>({
        ...common,
        type: "money",
        read: text,
        check: (_row, next) => moneyProblem(next),
        save,
      })
    case "phone":
      return propertyColumn<R>({
        ...common,
        type: "phone",
        read: text,
        check: (_row, next) => phoneProblem(next) ?? null,
        save,
      })
    case "unique_id":
      return propertyColumn<R>({
        ...common,
        type: "unique_id",
        read: text,
        prefix: property.id_prefix,
      })
    // Worked out from linked records on every read: they only show, and
    // the server neither sorts nor filters by them.
    case "lookup":
      return {
        ...propertyColumn<R>({
          ...common,
          sortable: false,
          type: "lookup",
          read: (row) => {
            const value = read(row)
            return Array.isArray(value) ? value : NO_VALUES
          },
          money: property.source?.money === true,
        }),
        ...(typeLock ? { typeLock } : {}),
      }
    case "rollup":
      return {
        ...propertyColumn<R>({
          ...common,
          sortable: false,
          type: "rollup",
          read: text,
          money: property.source?.money === true,
        }),
        ...(typeLock ? { typeLock } : {}),
      }
    // People and linked records are built by the hook, which knows the
    // names; this plain column only stands in.
    case "person":
    case "relation":
      return propertyColumn<R>({
        ...common,
        sortable: false,
        type: "text",
        read: text,
      })
    default:
      return propertyColumn<R>({
        ...common,
        type: property.property_type,
        read: text,
        save,
      })
  }
}

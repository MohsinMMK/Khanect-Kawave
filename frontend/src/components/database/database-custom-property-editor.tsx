import {
  ArrowDown01Icon,
  ArrowUp01Icon,
  Delete02Icon,
  MoreHorizontalIcon,
  PlusSignIcon,
  Tick02Icon,
  UserLock01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react"

import { errorMessage } from "@/components/form-utils"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import {
  accessFor,
  CUSTOM_OPTION_COLORS,
  CUSTOM_PROPERTY_TYPES,
  CUSTOM_STATUS_GROUPS,
  RETYPE_TYPES,
  changeCustomProperty,
  checkCustomTypeChange,
  createCustomProperty,
  isComputedType,
  removeCustomProperty,
  reorderCustomProperties,
  setCustomPropertyAccess,
  type CustomOptionColor,
  type CustomProperty,
  type CustomPropertyOption,
  type CustomPropertyOptionWrite,
  type CustomPropertyAccess,
  type CustomPropertyType,
  type CustomRecordKind,
  type FieldAccess,
  type CustomStatusGroup,
  type CustomTypeCheck,
  type PropertySourceWrite,
} from "@/lib/custom-properties"
import { useAuth } from "@/lib/auth"
import { ApiRequestError } from "@/lib/http"
import { useIdempotencyKey } from "@/lib/idempotency"
import { toast } from "@/lib/toast"

import type { DatabaseEditStart } from "./database-model"
import {
  HAS_OPTIONS,
  optionWrites,
  propertyWrite,
  retypePatch,
} from "./database-custom-property-write"
import { PROPERTY_TYPES } from "./database-property"
import { PropertySourcePanel } from "./database-property-source"
import {
  useSourceLabels,
  type SourceLink,
} from "./database-property-source-model"
import {
  PanelChoiceButton,
  PanelHeader,
  PanelLabel,
  PanelProblem,
  PanelRow,
  PanelSeparator,
} from "./database-property-panel"
import { PropertyTypePicker } from "./database-type-picker"

const MAX_OPTIONS = 50
/** A status group in the shop's words. */
const GROUP_NAMES: Record<CustomStatusGroup, string> = {
  todo: "To do",
  in_progress: "In progress",
  done: "Done",
}

/** An ID prefix: letters and figures, at most ten, as the server allows. */
const PREFIX_PATTERN = /^[A-Za-z0-9]{0,10}$/

/** What a linked record property may link to, in the shop's words. */
const TARGETS: { value: CustomRecordKind; label: string }[] = [
  { value: "customer", label: "Customers" },
  { value: "supplier", label: "Suppliers" },
  { value: "catalog_item", label: "Catalog items" },
  { value: "catalog_product", label: "Catalog models" },
  { value: "catalog_brand", label: "Brands" },
  { value: "catalog_category", label: "Categories" },
  { value: "catalog_service", label: "Services" },
  { value: "device", label: "Devices" },
  { value: "sale", label: "Invoices" },
  { value: "quote", label: "Quotes" },
  { value: "purchase", label: "Bills" },
  { value: "purchase_order", label: "Purchase orders" },
]

/** A choice's colour in the shop's words; each is a named Badge colour. */
const COLOR_NAMES: Record<CustomOptionColor, string> = {
  secondary: "Grey",
  outline: "Plain",
  info: "Blue",
  success: "Green",
  warning: "Amber",
  destructive: "Red",
}

/** The steps of the panel, like Notion's: each takes the panel's place. */
type Step =
  | { step: "new" }
  | { step: "main" }
  | { step: "type" }
  /** Choosing what a linked record property links to. */
  | { step: "target" }
  /** A type change that would clear values, waiting for a yes. */
  | {
      step: "confirm"
      type: CustomPropertyType
      target?: CustomRecordKind
      check: CustomTypeCheck
    }
  | { step: "remove" }
  /** Who may see and change it: the owner's choice. */
  | { step: "access" }
  /** Where a lookup or rollup reads from, from its first page or a later one. */
  | {
      step: "source"
      type: "lookup" | "rollup"
      startAt?: "via" | "aggregate" | "field"
    }

/** What a role may do with a property, in the shop's words. */
const ACCESS_CHOICES: { value: FieldAccess; label: string }[] = [
  { value: "edit", label: "Can edit" },
  { value: "read", label: "Can view" },
  { value: "hidden", label: "Hidden" },
]

const ACCESS_ROLES: { role: keyof CustomPropertyAccess; label: string }[] = [
  { role: "accountant", label: "Accountant" },
  { role: "cashier", label: "Cashier" },
]

/** Who may change a property, short: the main step's value. */
function accessSummary(access: CustomPropertyAccess) {
  if (access.accountant === "edit" && access.cashier === "edit")
    return "Everyone"
  if (access.accountant === access.cashier)
    return access.cashier === "read" ? "View only" : "Owner only"
  return "Limited"
}

/** A kind's properties in their column order. */
function inOrder(properties: readonly CustomProperty[]) {
  return [...properties].sort((a, b) => a.position - b.position)
}

/**
 * Where each property this person may edit sits in `order`. Move up and
 * Move down step among these only: a property they may only read keeps
 * its place, and moving one never changes it.
 */
function movablePlaces(
  order: readonly CustomProperty[],
  role: string | undefined
) {
  return order.flatMap((item, index) =>
    accessFor(item, role) === "edit" ? [{ id: item.id, index }] : []
  )
}

/** The choices as the server takes them back, each kept by its id. */
/** The type's own name, or that name with a number when it is taken. */
function freeName(base: string, properties: readonly CustomProperty[]) {
  const taken = new Set(properties.map((item) => item.name.toLowerCase()))
  if (!taken.has(base.toLowerCase())) return base
  for (let next = 2; ; next += 1) {
    const name = `${base} ${next}`
    if (!taken.has(name.toLowerCase())) return name
  }
}

/** The step a panel opens on, from Change type's answer. */
function firstStep(
  property: CustomProperty | null,
  start: DatabaseEditStart | undefined
): Step {
  if (!property) return { step: "new" }
  const type = CUSTOM_PROPERTY_TYPES.find((known) => known === start?.type)
  if (type === "relation") return { step: "target" }
  if (type && start?.check && start.check.unfit > 0)
    return {
      step: "confirm",
      type,
      check: { ...start.check, examples: [...start.check.examples] },
    }
  return { step: "main" }
}

/**
 * Edit property, like Notion's: a panel where the column's menu was. The
 * name, type, choices, ID prefix and what a link points to each save as
 * they change, for every record of the kind. A type change that would
 * clear values says how many first and waits for Change and clear;
 * removing asks once more. With no property it is New property: a name
 * and the type list, and choosing a type adds it and goes on to its edit.
 */
export function CustomPropertyEditor({
  kind,
  noun,
  propertyId,
  properties,
  start,
  onChanged,
  onClose,
  onBack,
  systemLinks = NO_LINKS,
}: {
  kind: CustomRecordKind
  /** What a record is, plural, for the warnings: "customers". */
  noun: string
  /** The kind's built-in links, which a lookup or rollup may read through. */
  systemLinks?: readonly SourceLink[]
  /** The property to edit, or null to add one. */
  propertyId: string | null
  /** Every property of the kind, as last read. */
  properties: readonly CustomProperty[]
  start?: DatabaseEditStart
  /** Reads the properties again; the panel waits for it. */
  onChanged: () => Promise<unknown>
  onClose: () => void
  /** Back to the menu the panel opened from. */
  onBack?: () => void
}) {
  const [id, setId] = useState(propertyId)
  // The server's answer to the last change, until the list read again
  // catches up with it.
  const [latest, setLatest] = useState<CustomProperty | null>(null)
  const listed = properties.find((item) => item.id === id) ?? null
  const property =
    latest && latest.id === id && (!listed || latest.version > listed.version)
      ? latest
      : listed
  const [step, setStep] = useState<Step>(() => firstStep(property, start))
  const [newName, setNewName] = useState("")
  const [saving, setSaving] = useState(0)
  const pending = saving > 0
  // Refused saves so far: a field shows the saved value again after one.
  const [refusals, setRefusals] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  // What the queued changes build on: the server's last answer here for
  // each property and the last list read, whichever is newer.
  const newest = useRef(new Map<string, CustomProperty>())
  const listRef = useRef(properties)
  useEffect(() => {
    listRef.current = properties
  }, [properties])
  const createKey = useIdempotencyKey("custom-property")
  const { user } = useAuth()
  // Only the owner says who may see and change a property.
  const isOwner = user?.role === "owner"

  /**
   * The server's answer for a property, newer than any list read yet: the
   * next queued change builds on it, and the panel shows it when it is the
   * property open here (`shown`).
   */
  function remember(changed: CustomProperty, shown = true) {
    newest.current.set(changed.id, changed)
    if (shown) setLatest(changed)
  }

  function freshest(propertyId: string) {
    const read = listRef.current.find((item) => item.id === propertyId)
    const saved = newest.current.get(propertyId) ?? null
    if (!read) return saved
    return saved && saved.version > read.version ? saved : read
  }

  /**
   * Runs changes one after another, in the order they were made, so a
   * click that lands while a field's save is under way still counts. A
   * failure is said in the panel.
   */
  function run(task: () => Promise<void>) {
    setSaving((count) => count + 1)
    setProblem(null)
    const next = queue.current.then(async () => {
      try {
        await task()
      } catch (error) {
        setProblem(errorMessage(error))
        setRefusals((count) => count + 1)
        // Someone else changed the property: read it again.
        if (error instanceof ApiRequestError && error.status === 409)
          await onChanged().catch(() => undefined)
      } finally {
        setSaving((count) => count - 1)
      }
    })
    queue.current = next
    return next
  }

  type Patch = Partial<Parameters<typeof changeCustomProperty>[1]>

  async function send(current: CustomProperty, patch: Patch) {
    const changed = await changeCustomProperty(current.id, {
      ...propertyWrite(current),
      ...patch,
    })
    remember(changed)
    await onChanged()
  }

  /** One role's access, from the property as it is when its turn comes. */
  function setAccess(role: keyof CustomPropertyAccess, access: FieldAccess) {
    const propertyId = property?.id
    if (!propertyId) return Promise.resolve()
    return run(async () => {
      const current = freshest(propertyId)
      if (!current || current.access[role] === access) return
      const changed = await setCustomPropertyAccess(current.id, {
        access: { ...current.access, [role]: access },
        expected_version: current.version,
      })
      remember(changed)
      await onChanged()
    })
  }

  /** A change, made from the property as it is when its turn comes. */
  function change(patch: Patch | ((current: CustomProperty) => Patch)) {
    const propertyId = property?.id
    if (!propertyId) return Promise.resolve()
    return run(async () => {
      const current = freshest(propertyId)
      if (!current) return
      await send(current, typeof patch === "function" ? patch(current) : patch)
    })
  }

  /** Moves the property one place among the kind's own. */
  function move(step: -1 | 1) {
    const propertyId = property?.id
    if (!propertyId) return
    void run(async () => {
      const order = inOrder(
        listRef.current.map((item) => freshest(item.id) ?? item)
      )
      const movable = movablePlaces(order, user?.role)
      const place = movable.findIndex((item) => item.id === propertyId)
      const to = place + step
      if (place < 0 || to < 0 || to >= movable.length) return
      const from = movable[place].index
      const into = movable[to].index
      ;[order[from], order[into]] = [order[into], order[from]]
      // Every property moved has a new version: the next change here
      // builds on the answer, not on a list read that may not be in yet.
      const placed = await reorderCustomProperties(
        kind,
        order.map((item) => ({ id: item.id, expected_version: item.version }))
      )
      for (const item of placed) remember(item, item.id === propertyId)
      await onChanged()
    })
  }

  /** Changes the type, saying first what it would clear. */
  function retype(type: CustomPropertyType, target?: CustomRecordKind) {
    const propertyId = property?.id
    if (!propertyId) return
    void run(async () => {
      const current = freshest(propertyId)
      if (!current) return
      const check = await checkCustomTypeChange(current.id, {
        property_type: type,
        target_kind: target,
      })
      if (check.unfit > 0) {
        setStep({ step: "confirm", type, target, check })
        return
      }
      await send(current, retypePatch(current, type, target))
      setStep({ step: "main" })
    })
  }

  function create(
    type: CustomPropertyType,
    target?: CustomRecordKind,
    source?: PropertySourceWrite
  ) {
    void run(async () => {
      const created = await createCustomProperty({
        record_kind: kind,
        name:
          newName.trim() || freeName(PROPERTY_TYPES[type].label, properties),
        property_type: type,
        target_kind: target,
        source,
        idempotency_key: createKey.key,
      })
      // The next property added here is a new request.
      createKey.rotate()
      remember(created)
      setId(created.id)
      setStep({ step: "main" })
      await onChanged()
    })
  }

  const busy = pending ? (
    <Spinner className="size-3.5" aria-label="Saving" />
  ) : null

  if (step.step === "target" && !property)
    return (
      <div className="flex flex-col">
        <PanelHeader
          title="Links to"
          onBack={() => setStep({ step: "new" })}
          onClose={onClose}
        />
        {TARGETS.map((target) => (
          <PanelRow
            key={target.value}
            disabled={pending}
            onClick={() => create("relation", target.value)}
          >
            {target.label}
          </PanelRow>
        ))}
        {problem ? <PanelProblem>{problem}</PanelProblem> : null}
      </div>
    )

  if (step.step === "source" && !property)
    return (
      <PropertySourcePanel
        type={step.type}
        properties={properties}
        links={systemLinks}
        disabled={pending}
        busy={busy}
        problem={problem}
        onChoose={(source) => create(step.type, undefined, source)}
        onBack={() => setStep({ step: "new" })}
        onClose={onClose}
      />
    )

  if (step.step === "new" || !property) {
    return (
      <div className="flex flex-col">
        <PanelHeader title="New property" onBack={onBack} onClose={onClose} />
        <div className="p-1">
          <Input
            size="sm"
            dir="auto"
            autoFocus
            autoComplete="off"
            maxLength={60}
            placeholder="Property name"
            aria-label="Property name"
            value={newName}
            disabled={pending}
            onChange={(event) => setNewName(event.target.value)}
          />
        </div>
        <PanelLabel action={busy}>Type</PanelLabel>
        <PropertyTypePicker
          disabled={pending}
          onChoose={(type) =>
            type === "relation"
              ? setStep({ step: "target" })
              : type === "lookup" || type === "rollup"
                ? setStep({ step: "source", type })
                : create(type)
          }
        />
        {problem ? <PanelProblem>{problem}</PanelProblem> : null}
      </div>
    )
  }

  if (step.step === "type")
    return (
      <div className="flex flex-col">
        <PanelHeader
          title="Type"
          onBack={() => setStep({ step: "main" })}
          onClose={onClose}
        />
        <PropertyTypePicker
          current={property.property_type}
          // A lookup or rollup keeps its type, and nothing becomes one.
          types={RETYPE_TYPES}
          disabled={pending}
          onChoose={(type) => {
            if (type === "relation") setStep({ step: "target" })
            else if (type === property.property_type) setStep({ step: "main" })
            else retype(type)
          }}
        />
        {problem ? <PanelProblem>{problem}</PanelProblem> : null}
      </div>
    )

  if (step.step === "source")
    return (
      <PropertySourcePanel
        type={step.type}
        properties={properties}
        links={systemLinks}
        current={property.source}
        startAt={step.startAt}
        disabled={pending}
        busy={busy}
        problem={problem}
        onChoose={(source) =>
          void change({ source }).then(() => setStep({ step: "main" }))
        }
        onBack={() => setStep({ step: "main" })}
        onClose={onClose}
      />
    )

  const linked = property.property_type === "relation"
  if (step.step === "target")
    return (
      <div className="flex flex-col">
        <PanelHeader
          title="Links to"
          onBack={() => setStep({ step: "main" })}
          onClose={onClose}
        />
        {linked ? (
          <p className="px-2 pb-1 text-xs text-muted-foreground">
            To link another kind, change the type first.
          </p>
        ) : null}
        {TARGETS.map((target) => {
          const current = linked && property.target_kind === target.value
          return (
            <PanelRow
              key={target.value}
              selected={current}
              // The server keeps a link's kind; another kind is a new type.
              disabled={pending || (linked && !current)}
              value={
                current ? (
                  <HugeiconsIcon icon={Tick02Icon} aria-hidden="true" />
                ) : undefined
              }
              onClick={() =>
                current
                  ? setStep({ step: "main" })
                  : retype("relation", target.value)
              }
            >
              {target.label}
            </PanelRow>
          )
        })}
        {problem ? <PanelProblem>{problem}</PanelProblem> : null}
      </div>
    )

  if (step.step === "confirm")
    return (
      <div className="flex flex-col">
        <PanelHeader
          title={`Change to ${PROPERTY_TYPES[step.type].label}`}
          onBack={() => setStep({ step: "main" })}
          onClose={onClose}
        />
        <div role="alert" className="grid gap-1 px-2 pb-2 text-sm">
          <p className="font-medium text-destructive-foreground">
            {step.check.unfit} of {step.check.values}{" "}
            {step.check.values === 1 ? "value doesn't" : "values don't"} fit{" "}
            {PROPERTY_TYPES[step.type].label} and will be cleared.
          </p>
          {step.check.examples.length ? (
            <p className="text-muted-foreground">
              Such as{" "}
              {step.check.examples.map((example, index) => (
                <span key={index}>
                  {index ? ", " : ""}
                  <bdi>{example}</bdi>
                </span>
              ))}
              .
            </p>
          ) : null}
        </div>
        <div className="flex justify-end gap-2 px-1 pb-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => setStep({ step: "main" })}
          >
            Keep {PROPERTY_TYPES[property.property_type].label}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={pending}
            onClick={() => {
              const chosen = step
              void change((current) =>
                retypePatch(current, chosen.type, chosen.target)
              ).then(() => setStep({ step: "main" }))
            }}
          >
            {pending ? <Spinner data-icon="inline-start" /> : null}
            Change and clear
          </Button>
        </div>
        {problem ? <PanelProblem>{problem}</PanelProblem> : null}
      </div>
    )

  if (step.step === "remove")
    return (
      <div className="flex flex-col">
        <PanelHeader
          title="Remove property"
          onBack={() => setStep({ step: "main" })}
          onClose={onClose}
        />
        <p
          role="alert"
          className="px-2 pb-2 text-sm text-destructive-foreground"
        >
          Removing <bdi>{property.name}</bdi> also removes what your {noun} hold
          for it. This cannot be undone.
        </p>
        <div className="flex justify-end gap-2 px-1 pb-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => setStep({ step: "main" })}
          >
            Keep it
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={pending}
            onClick={() =>
              void run(async () => {
                await removeCustomProperty(property.id, property.version)
                toast.success(`${property.name} removed.`)
                onClose()
                await onChanged()
              })
            }
          >
            {pending ? <Spinner data-icon="inline-start" /> : null}
            Remove for good
          </Button>
        </div>
        {problem ? <PanelProblem>{problem}</PanelProblem> : null}
      </div>
    )

  if (step.step === "access")
    return (
      <div className="flex flex-col">
        <PanelHeader
          title="Who can edit"
          onBack={() => setStep({ step: "main" })}
          onClose={onClose}
        />
        {ACCESS_ROLES.map(({ role, label }, index) => (
          <div key={role} role="group" aria-label={label}>
            {index ? <PanelSeparator /> : null}
            <PanelLabel action={index ? undefined : busy}>{label}</PanelLabel>
            {ACCESS_CHOICES.map((choice) => {
              const current = property.access[role] === choice.value
              return (
                <PanelRow
                  key={choice.value}
                  selected={current}
                  disabled={pending}
                  value={
                    current ? (
                      <HugeiconsIcon icon={Tick02Icon} aria-hidden="true" />
                    ) : undefined
                  }
                  onClick={() => void setAccess(role, choice.value)}
                >
                  {choice.label}
                </PanelRow>
              )
            })}
          </div>
        ))}
        {problem ? <PanelProblem>{problem}</PanelProblem> : null}
      </div>
    )

  const type = PROPERTY_TYPES[property.property_type]
  const computed = isComputedType(property.property_type)
  const target = TARGETS.find((item) => item.value === property.target_kind)
  return (
    <div className="flex flex-col">
      <PanelHeader title="Edit property" onBack={onBack} onClose={onClose} />
      <NameField
        // A fresh field when the name changes elsewhere.
        key={`${property.name}:${refusals}`}
        icon={type.icon}
        value={property.name}
        onSave={(name) => void change({ name })}
      />
      <PanelRow
        icon={type.icon}
        step={!computed}
        // A lookup or rollup keeps its type (owner decision 4).
        disabled={computed}
        value={type.label}
        onClick={() => setStep({ step: "type" })}
      >
        Type
      </PanelRow>
      {property.property_type === "lookup" ||
      property.property_type === "rollup" ? (
        <SourceRows
          type={property.property_type}
          property={property}
          properties={properties}
          links={systemLinks}
          onOpen={(startAt) =>
            setStep({
              step: "source",
              type: property.property_type as "lookup" | "rollup",
              startAt,
            })
          }
        />
      ) : null}
      {property.property_type === "relation" ? (
        <PanelRow
          icon={PROPERTY_TYPES.relation.icon}
          step
          value={target?.label}
          onClick={() => setStep({ step: "target" })}
        >
          Links to
        </PanelRow>
      ) : null}
      {property.property_type === "unique_id" ? (
        <PrefixField
          key={`${property.id_prefix ?? ""}:${refusals}`}
          value={property.id_prefix ?? ""}
          onSave={(id_prefix) => void change({ id_prefix })}
        />
      ) : null}
      {HAS_OPTIONS.has(property.property_type) ? (
        <>
          <PanelSeparator />
          <Choices
            property={property}
            noun={noun}
            busy={busy}
            onSave={(update) =>
              change((current) => ({
                options: update(optionWrites(current.options)),
              }))
            }
          />
        </>
      ) : null}
      <PanelSeparator />
      {isOwner ? (
        <PanelRow
          icon={UserLock01Icon}
          step
          value={accessSummary(property.access)}
          onClick={() => setStep({ step: "access" })}
        >
          Who can edit
        </PanelRow>
      ) : null}
      <Order
        property={property}
        properties={properties}
        role={user?.role}
        onMove={move}
      />
      <PanelRow
        icon={Delete02Icon}
        destructive
        onClick={() => setStep({ step: "remove" })}
      >
        Remove property
      </PanelRow>
      {problem ? <PanelProblem>{problem}</PanelProblem> : null}
    </div>
  )
}

const NO_LINKS: readonly SourceLink[] = []

/**
 * Where a lookup or rollup reads from, as Edit property's rows: its links,
 * then what it shows or how it calculates. Each opens the source panel on
 * its own page.
 */
function SourceRows({
  type,
  property,
  properties,
  links,
  onOpen,
}: {
  type: "lookup" | "rollup"
  property: CustomProperty
  properties: readonly CustomProperty[]
  links: readonly SourceLink[]
  onOpen: (startAt: "via" | "aggregate" | "field") => void
}) {
  const labels = useSourceLabels(type, property.source, properties, links)
  return (
    <>
      <PanelRow
        icon={PROPERTY_TYPES.relation.icon}
        step
        value={labels.via ? <bdi>{labels.via}</bdi> : undefined}
        onClick={() => onOpen("via")}
      >
        Linked records
      </PanelRow>
      {type === "lookup" ? (
        <PanelRow
          icon={PROPERTY_TYPES.lookup.icon}
          step
          value={labels.field ? <bdi>{labels.field}</bdi> : undefined}
          onClick={() => onOpen("field")}
        >
          Property
        </PanelRow>
      ) : (
        <PanelRow
          icon={PROPERTY_TYPES.rollup.icon}
          step
          value={labels.calculate ? <bdi>{labels.calculate}</bdi> : undefined}
          onClick={() => onOpen("aggregate")}
        >
          Calculate
        </PanelRow>
      )}
    </>
  )
}

/**
 * A field that saves on Enter or on leaving it, as the menu's name does;
 * Escape puts the old value back.
 */
function useSavingField(value: string, onSave: (next: string) => void) {
  const settled = useRef(false)
  return {
    onChange: () => {
      settled.current = false
    },
    onBlur: (event: { currentTarget: HTMLInputElement }) => {
      if (settled.current) return
      settled.current = true
      const next = event.currentTarget.value.trim()
      if (next && next !== value) onSave(next)
      else event.currentTarget.value = value
    },
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Escape") {
        settled.current = true
        event.currentTarget.value = value
        return
      }
      if (event.key !== "Enter") return
      event.preventDefault()
      event.currentTarget.blur()
    },
  }
}

/** The property's name, the type's icon before it. */
function NameField({
  icon,
  value,
  onSave,
}: {
  icon: (typeof PROPERTY_TYPES)[CustomPropertyType]["icon"]
  value: string
  onSave: (name: string) => void
}) {
  const field = useSavingField(value, onSave)
  return (
    <div className="flex items-center gap-1.5 p-1">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md border text-muted-foreground md:size-7">
        <HugeiconsIcon icon={icon} className="size-4" aria-hidden="true" />
      </span>
      <Input
        size="sm"
        dir="auto"
        autoComplete="off"
        maxLength={60}
        aria-label="Property name"
        defaultValue={value}
        {...field}
      />
    </div>
  )
}

/** An ID property's prefix: letters and figures, saved on leaving it. */
function PrefixField({
  value,
  onSave,
}: {
  value: string
  onSave: (prefix: string) => void
}) {
  const fieldId = useId()
  const [draft, setDraft] = useState(value)
  const settled = useRef(false)
  function save() {
    if (settled.current) return
    settled.current = true
    if (draft !== value) onSave(draft)
  }
  return (
    <div className="flex items-center gap-2 px-2 py-1">
      <label htmlFor={fieldId} className="flex-1 text-sm">
        Prefix
      </label>
      <Input
        id={fieldId}
        size="sm"
        dir="ltr"
        autoComplete="off"
        maxLength={10}
        placeholder="JOB"
        className="w-28"
        value={draft}
        onChange={(event) => {
          const next = event.target.value.toUpperCase()
          settled.current = false
          if (PREFIX_PATTERN.test(next)) setDraft(next)
        }}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            settled.current = true
            setDraft(value)
            return
          }
          if (event.key !== "Enter") return
          event.preventDefault()
          save()
        }}
      />
    </div>
  )
}

/**
 * The choices, as Notion lists them: each a coloured chip that opens its
 * own name, colour, group and Remove; "+" types a new one in place, and
 * Enter saves it and starts the next. A status lists its choices under To
 * do, In progress and Done, each with its own "+".
 */
function Choices({
  property,
  noun,
  busy,
  onSave,
}: {
  property: CustomProperty
  noun: string
  busy: ReactNode
  /** Saves the choices as `update` leaves them when its turn comes. */
  onSave: (
    update: (
      options: CustomPropertyOptionWrite[]
    ) => CustomPropertyOptionWrite[]
  ) => Promise<void>
}) {
  const status = property.property_type === "status"
  // Where a new choice is being typed: its group, or "all" for a list
  // without groups.
  const [adding, setAdding] = useState<CustomStatusGroup | "all" | null>(null)
  const full = property.options.length >= MAX_OPTIONS
  // A status keeps at least one choice, as the server does.
  const removable = !status || property.options.length > 1

  function replace(id: string, next: Partial<CustomPropertyOptionWrite>) {
    return onSave((writes) =>
      writes.map((option) =>
        option.id === id ? { ...option, ...next } : option
      )
    )
  }

  function addButton(group: CustomStatusGroup | "all", label: string) {
    return full ? undefined : (
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={label}
        onClick={() => setAdding(group)}
      >
        <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
      </Button>
    )
  }

  function list(
    options: readonly CustomPropertyOption[],
    group: CustomStatusGroup | "all"
  ) {
    return (
      <>
        {options.map((option) => (
          <ChoiceRow
            key={option.id}
            option={option}
            status={status}
            noun={noun}
            removable={removable}
            onRename={(label) => void replace(option.id, { label })}
            onColor={(color) => void replace(option.id, { color })}
            onGroup={(next) => void replace(option.id, { group: next })}
            onRemove={() =>
              void onSave((writes) =>
                writes.filter((item) => item.id !== option.id)
              )
            }
          />
        ))}
        {adding === group ? (
          <NewChoice
            onAdd={async (label) => {
              await onSave((writes) => [
                ...writes,
                {
                  label,
                  color: "secondary",
                  ...(group === "all" ? {} : { group }),
                },
              ])
              if (property.options.length + 1 >= MAX_OPTIONS) setAdding(null)
            }}
            onDone={() => setAdding(null)}
          />
        ) : null}
      </>
    )
  }

  if (status)
    return (
      <div role="group" aria-label="Options" className="flex flex-col">
        {CUSTOM_STATUS_GROUPS.map((group, index) => (
          <div key={group} className="flex flex-col">
            <PanelLabel
              action={
                <>
                  {index === 0 ? busy : null}
                  {addButton(group, `Add an option to ${GROUP_NAMES[group]}`)}
                </>
              }
            >
              {GROUP_NAMES[group]}
            </PanelLabel>
            {list(
              property.options.filter(
                (option) => (option.group ?? "todo") === group
              ),
              group
            )}
          </div>
        ))}
      </div>
    )

  return (
    <div role="group" aria-label="Options" className="flex flex-col">
      <PanelLabel
        action={
          <>
            {busy}
            {addButton("all", "Add an option")}
          </>
        }
      >
        Options
      </PanelLabel>
      {list(property.options, "all")}
      {!property.options.length && adding === null ? (
        <PanelRow
          icon={PlusSignIcon}
          className="text-muted-foreground"
          onClick={() => setAdding("all")}
        >
          Add an option
        </PanelRow>
      ) : null}
    </div>
  )
}

/** A new choice's name: Enter saves it and starts the next one. */
function NewChoice({
  onAdd,
  onDone,
}: {
  onAdd: (label: string) => Promise<void>
  onDone: () => void
}) {
  const [label, setLabel] = useState("")
  const ref = useRef<HTMLInputElement>(null)
  return (
    <div className="px-1 py-0.5">
      <Input
        ref={ref}
        size="sm"
        dir="auto"
        autoFocus
        autoComplete="off"
        maxLength={60}
        placeholder="Type an option"
        aria-label="New option"
        value={label}
        onChange={(event) => setLabel(event.target.value)}
        onBlur={() => {
          // Leaving a typed name saves it; leaving it blank gives up.
          const typed = label.trim()
          if (typed) void onAdd(typed)
          onDone()
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            // Gives up on this choice; the panel stays open.
            event.stopPropagation()
            setLabel("")
            onDone()
            return
          }
          if (event.key !== "Enter") return
          event.preventDefault()
          const typed = label.trim()
          if (!typed) {
            onDone()
            return
          }
          setLabel("")
          void onAdd(typed).then(() => ref.current?.focus())
        }}
      />
    </div>
  )
}

/**
 * One choice: its chip, and on pressing it a small panel beside with its
 * name, a status's group, Remove and the colours, the chosen one ticked.
 */
function ChoiceRow({
  option,
  status,
  noun,
  removable,
  onRename,
  onColor,
  onGroup,
  onRemove,
}: {
  option: CustomPropertyOption
  status: boolean
  noun: string
  /** False for a status's last choice, which the server keeps. */
  removable: boolean
  onRename: (label: string) => void
  onColor: (color: CustomOptionColor) => void
  onGroup: (group: CustomStatusGroup) => void
  onRemove: () => void
}) {
  const [open, setOpen] = useState(false)
  const field = useSavingField(option.label, onRename)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <PanelChoiceButton aria-label={`Edit option ${option.label}`} />
        }
      >
        <Badge variant={option.color} className="max-w-full min-w-0">
          <bdi className="truncate">{option.label}</bdi>
        </Badge>
        <HugeiconsIcon
          icon={MoreHorizontalIcon}
          aria-hidden="true"
          className="ms-auto size-4 shrink-0 text-muted-foreground opacity-0 group-hover/choice:opacity-100 group-focus-visible/choice:opacity-100 group-data-popup-open/choice:opacity-100 max-md:opacity-100"
        />
      </PopoverTrigger>
      <PopoverPopup
        side="inline-end"
        align="start"
        variant="compact-menu"
        className="w-56"
        aria-label={`Option ${option.label}`}
      >
        <div className="p-1">
          <Input
            size="sm"
            dir="auto"
            autoComplete="off"
            maxLength={60}
            aria-label="Option name"
            defaultValue={option.label}
            {...field}
            onKeyDown={(event) => {
              field.onKeyDown(event)
              if (event.key === "Enter") setOpen(false)
            }}
          />
        </div>
        <PanelRow
          icon={Delete02Icon}
          destructive
          disabled={!removable}
          onClick={() => {
            setOpen(false)
            onRemove()
          }}
        >
          Remove option
        </PanelRow>
        <p className="px-2 pb-1 text-xs text-muted-foreground">
          Cleared from the {noun} that have it.
        </p>
        {status ? (
          <>
            <PanelSeparator />
            <PanelLabel>Group</PanelLabel>
            {CUSTOM_STATUS_GROUPS.map((group) => {
              const chosen = (option.group ?? "todo") === group
              return (
                <PanelRow
                  key={group}
                  selected={chosen}
                  value={
                    chosen ? (
                      <HugeiconsIcon icon={Tick02Icon} aria-hidden="true" />
                    ) : undefined
                  }
                  onClick={() => {
                    if (!chosen) onGroup(group)
                  }}
                >
                  {GROUP_NAMES[group]}
                </PanelRow>
              )
            })}
          </>
        ) : null}
        <PanelSeparator />
        <PanelLabel>Colour</PanelLabel>
        {CUSTOM_OPTION_COLORS.map((color) => {
          const chosen = option.color === color
          return (
            <PanelRow
              key={color}
              selected={chosen}
              value={
                chosen ? (
                  <HugeiconsIcon icon={Tick02Icon} aria-hidden="true" />
                ) : undefined
              }
              onClick={() => {
                if (!chosen) onColor(color)
              }}
            >
              <span className="flex items-center gap-2">
                <Badge variant={color} size="swatch" aria-hidden="true" />
                {COLOR_NAMES[color]}
              </span>
            </PanelRow>
          )
        })}
      </PopoverPopup>
    </Popover>
  )
}

/**
 * Moves the property one place among the kind's, which sets its column's
 * place and its row on a record. A stale order (someone else changed the
 * properties) says why and reads them again.
 */
function Order({
  property,
  properties,
  role,
  onMove,
}: {
  property: CustomProperty
  properties: readonly CustomProperty[]
  /** The viewer's role: a property they may only read never moves. */
  role: string | undefined
  onMove: (step: -1 | 1) => void
}) {
  const order = movablePlaces(inOrder(properties), role)
  const place = order.findIndex((item) => item.id === property.id)
  if (place < 0 || order.length < 2) return null

  return (
    <>
      <PanelRow
        icon={ArrowUp01Icon}
        disabled={place === 0}
        value={`${place + 1} of ${order.length}`}
        onClick={() => onMove(-1)}
      >
        Move up
      </PanelRow>
      <PanelRow
        icon={ArrowDown01Icon}
        disabled={place === order.length - 1}
        onClick={() => onMove(1)}
      >
        Move down
      </PanelRow>
    </>
  )
}

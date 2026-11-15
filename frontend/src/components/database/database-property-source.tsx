import { Tick02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useState, type ReactNode } from "react"

import type {
  CustomProperty,
  PropertyAggregate,
  PropertySource,
  PropertySourceWrite,
} from "@/lib/custom-properties"

import { PROPERTY_TYPES } from "./database-property"
import {
  PanelHeader,
  PanelLabel,
  PanelProblem,
  PanelRow,
  PanelSeparator,
} from "./database-property-panel"
import {
  AGGREGATES,
  fieldChoices,
  sameField,
  sameVia,
  useTargetProperties,
  viaChoices,
  type ComputedType,
  type SourceLink,
  type ViaChoice,
} from "./database-property-source-model"

type Page = "via" | "aggregate" | "field"

/**
 * The source panel: links first, then (a rollup) how to calculate, then
 * the property, unless a rollup counts. `startAt` opens a later page with
 * the current source's links kept, as Edit property's rows do. Choosing
 * the last part hands the whole source back.
 */
export function PropertySourcePanel({
  type,
  properties,
  links,
  current,
  startAt = "via",
  disabled,
  busy,
  problem,
  onChoose,
  onBack,
  onClose,
}: {
  type: ComputedType
  /** The kind's own properties: its linked record ones lead elsewhere. */
  properties: readonly CustomProperty[]
  /** The kind's built-in links. */
  links: readonly SourceLink[]
  current?: PropertySource | null
  startAt?: Page
  disabled: boolean
  busy?: ReactNode
  problem?: string | null
  onChoose: (source: PropertySourceWrite) => void
  onBack: () => void
  onClose: () => void
}) {
  const { own, builtIn } = viaChoices(properties, links)
  const [page, setPage] = useState<Page>(current?.via ? startAt : "via")
  const [via, setVia] = useState<ViaChoice | undefined>(() =>
    [...own, ...builtIn].find((choice) => sameVia(choice.via, current?.via))
  )
  const [aggregate, setAggregate] = useState<PropertyAggregate | undefined>(
    current?.aggregate
  )
  const targetProperties = useTargetProperties(via?.target)
  const footer = problem ? <PanelProblem>{problem}</PanelProblem> : null

  function chooseVia(choice: ViaChoice) {
    setVia(choice)
    setPage(type === "rollup" ? "aggregate" : "field")
  }

  function chooseAggregate(value: PropertyAggregate) {
    setAggregate(value)
    if (value === "count" && via) onChoose({ via: via.via, aggregate: "count" })
    else setPage("field")
  }

  if (page === "via" || !via) {
    const row = (choice: ViaChoice) => {
      const chosen = sameVia(choice.via, current?.via)
      return (
        <PanelRow
          key={
            "property" in choice.via ? choice.via.property : choice.via.system
          }
          icon={PROPERTY_TYPES.relation.icon}
          selected={chosen}
          disabled={disabled}
          value={chosen ? <Tick /> : undefined}
          onClick={() => chooseVia(choice)}
        >
          <bdi className="truncate">{choice.label}</bdi>
        </PanelRow>
      )
    }
    return (
      <div className="flex flex-col">
        <PanelHeader title="Linked records" onBack={onBack} onClose={onClose} />
        {own.length ? (
          <>
            <PanelLabel action={busy}>Your links</PanelLabel>
            {own.map(row)}
          </>
        ) : null}
        {own.length && builtIn.length ? <PanelSeparator /> : null}
        {builtIn.length ? (
          <>
            <PanelLabel action={own.length ? undefined : busy}>
              Built in
            </PanelLabel>
            {builtIn.map(row)}
          </>
        ) : null}
        {!own.length && !builtIn.length ? (
          <p className="px-2 pb-1 text-sm text-muted-foreground">
            Add a linked record property first.
          </p>
        ) : null}
        {footer}
      </div>
    )
  }

  if (page === "aggregate")
    return (
      <div className="flex flex-col">
        <PanelHeader
          title="Calculate"
          onBack={() => setPage("via")}
          onClose={onClose}
        />
        {AGGREGATES.map((choice) => {
          const chosen = choice.value === aggregate
          return (
            <PanelRow
              key={choice.value}
              selected={chosen}
              disabled={disabled}
              value={chosen ? <Tick /> : undefined}
              onClick={() => chooseAggregate(choice.value)}
            >
              {choice.label}
            </PanelRow>
          )
        })}
        {footer}
      </div>
    )

  const fields = fieldChoices(type, via.target, targetProperties)
  const kept = sameVia(via.via, current?.via) ? current?.field : undefined
  return (
    <div className="flex flex-col">
      <PanelHeader
        title="Property"
        onBack={() => setPage(type === "rollup" ? "aggregate" : "via")}
        onClose={onClose}
      />
      {fields.map((choice) => {
        const chosen = sameField(choice.field, kept)
        return (
          <PanelRow
            key={
              "property" in choice.field
                ? choice.field.property
                : choice.field.built_in
            }
            selected={chosen}
            disabled={disabled}
            value={chosen ? <Tick /> : undefined}
            onClick={() =>
              onChoose({
                via: via.via,
                field: choice.field,
                ...(type === "rollup" && aggregate ? { aggregate } : {}),
              })
            }
          >
            <bdi className="truncate">{choice.label}</bdi>
          </PanelRow>
        )
      })}
      {!fields.length ? (
        <p className="px-2 pb-1 text-sm text-muted-foreground">
          No number or amount to calculate with.
        </p>
      ) : null}
      {footer}
    </div>
  )
}

function Tick() {
  return <HugeiconsIcon icon={Tick02Icon} aria-hidden="true" />
}

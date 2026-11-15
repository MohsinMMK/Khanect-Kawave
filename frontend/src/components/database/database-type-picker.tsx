import { Tick02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Fragment, useMemo } from "react"

import {
  CUSTOM_PROPERTY_TYPES,
  propertyTypeGroups,
  type CustomPropertyType,
} from "@/lib/custom-properties"

import { PROPERTY_TYPES } from "./database-property"
import {
  PanelChoiceButton,
  PanelLabel,
  PanelSeparator,
} from "./database-property-panel"

/*
 * The property type list: New property, and the Type page of Edit property
 * and of a built-in column. The types sit under their group labels (Basic,
 * Choice, Contact, Advanced), as the column menu's Change type page shows
 * them; one press chooses. `types` narrows it, as a built-in column's are.
 */
export function PropertyTypePicker({
  current,
  disabled,
  onChoose,
  types = CUSTOM_PROPERTY_TYPES,
}: {
  current?: CustomPropertyType
  disabled: boolean
  onChoose: (type: CustomPropertyType) => void
  types?: readonly CustomPropertyType[]
}) {
  const groups = useMemo(() => propertyTypeGroups(types), [types])
  return (
    <div role="group" aria-label="Types" className="flex flex-col">
      {groups.map((group, index) => (
        <Fragment key={group.id}>
          {index ? <PanelSeparator /> : null}
          <PanelLabel>{group.label}</PanelLabel>
          {group.types.map((type) => (
            <PanelChoiceButton
              key={type}
              disabled={disabled}
              aria-pressed={type === current}
              onClick={() => onChoose(type)}
            >
              <HugeiconsIcon
                icon={PROPERTY_TYPES[type].icon}
                aria-hidden="true"
                className="size-4 shrink-0 opacity-80"
              />
              <span className="flex-1 truncate text-sm">
                {PROPERTY_TYPES[type].label}
              </span>
              {type === current ? (
                <HugeiconsIcon
                  icon={Tick02Icon}
                  strokeWidth={2}
                  aria-hidden="true"
                  className="size-4 shrink-0"
                />
              ) : null}
            </PanelChoiceButton>
          ))}
        </Fragment>
      ))}
    </div>
  )
}

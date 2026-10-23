import {
  Clock01Icon,
  Key01Icon,
  PackageIcon,
  ShoppingCart01Icon,
  UserAdd01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import { Badge } from "@/components/ui/badge"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"

type DoneStep = {
  icon: IconSvgElement
  title: string
  description: string
  /** The step the shop is on now. */
  now?: boolean
}

/**
 * How a shop started by signup opens once setup is saved
 * (`docs/specs/platform.md`, Shop access): Khanect checks the shop, then the
 * access code or the approval opens it. The next page rechecks on its own.
 */
const ACCESS_STEPS: readonly DoneStep[] = [
  {
    icon: Clock01Icon,
    title: "Khanect checks your shop",
    description: "Every new shop is checked before it opens.",
    now: true,
  },
  {
    icon: Key01Icon,
    title: "Your shop opens",
    description:
      "Enter the access code you were given, or wait. The page opens Home by itself once your shop is approved.",
  },
]

/** The first jobs in an open shop; Home lists anything still missing. */
const NEXT_STEPS: readonly DoneStep[] = [
  {
    icon: PackageIcon,
    title: "Add your products",
    description: "Names, prices and stock for what you sell.",
  },
  {
    icon: UserAdd01Icon,
    title: "Invite your staff",
    description: "Each person gets their own sign-in.",
  },
  {
    icon: ShoppingCart01Icon,
    title: "Make your first sale",
    description: "Home shows anything still needed before you can sell.",
  },
]

export function SetupAccessSteps() {
  return <DoneSteps label="How your shop opens" steps={ACCESS_STEPS} />
}

export function SetupNextSteps() {
  return <DoneSteps label="Next steps" steps={NEXT_STEPS} />
}

function DoneSteps({
  label,
  steps,
}: {
  label: string
  steps: readonly DoneStep[]
}) {
  return (
    <section className="flex flex-col gap-2" aria-label={label}>
      <h3 className="text-sm font-medium">{label}</h3>
      <ItemGroup>
        {steps.map((step) => (
          <Item
            key={step.title}
            role="listitem"
            size="xs"
            aria-current={step.now ? "step" : undefined}
          >
            <ItemMedia variant="action-icon">
              <HugeiconsIcon icon={step.icon} aria-hidden="true" />
            </ItemMedia>
            <ItemContent>
              <ItemTitle>{step.title}</ItemTitle>
              <ItemDescription variant="multiline">
                {step.description}
              </ItemDescription>
            </ItemContent>
            {step.now ? (
              <ItemActions>
                <Badge variant="outline">Now</Badge>
              </ItemActions>
            ) : null}
          </Item>
        ))}
      </ItemGroup>
    </section>
  )
}

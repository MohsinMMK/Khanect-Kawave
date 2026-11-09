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
import { type MessageKey, useT } from "@/lib/i18n/i18n"

type DoneStep = {
  icon: IconSvgElement
  title: MessageKey
  description: MessageKey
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
    title: "onboarding.done.check.title",
    description: "onboarding.done.check.text",
    now: true,
  },
  {
    icon: Key01Icon,
    title: "onboarding.done.open.title",
    description: "onboarding.done.open.text",
  },
]

/** The first jobs in an open shop; Home lists anything still missing. */
const NEXT_STEPS: readonly DoneStep[] = [
  {
    icon: PackageIcon,
    title: "onboarding.done.products.title",
    description: "onboarding.done.products.text",
  },
  {
    icon: UserAdd01Icon,
    title: "onboarding.done.staff.title",
    description: "onboarding.done.staff.text",
  },
  {
    icon: ShoppingCart01Icon,
    title: "onboarding.done.sale.title",
    description: "onboarding.done.sale.text",
  },
]

export function SetupAccessSteps() {
  return <DoneSteps label="onboarding.done.access" steps={ACCESS_STEPS} />
}

export function SetupNextSteps() {
  return <DoneSteps label="onboarding.done.next" steps={NEXT_STEPS} />
}

function DoneSteps({
  label,
  steps,
}: {
  label: MessageKey
  steps: readonly DoneStep[]
}) {
  const t = useT()
  return (
    <section className="flex flex-col gap-2" aria-label={t(label)}>
      <h3 className="text-sm font-medium">{t(label)}</h3>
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
              <ItemTitle>{t(step.title)}</ItemTitle>
              <ItemDescription variant="multiline">
                {t(step.description)}
              </ItemDescription>
            </ItemContent>
            {step.now ? (
              <ItemActions>
                <Badge variant="outline">{t("onboarding.done.now")}</Badge>
              </ItemActions>
            ) : null}
          </Item>
        ))}
      </ItemGroup>
    </section>
  )
}

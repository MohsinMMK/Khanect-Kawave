import { BulbIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import {
  type OnboardingMark,
  useOnboarding,
} from "@/components/onboarding/use-onboarding"
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { type MessageKey, useT } from "@/lib/i18n/i18n"
import { cn } from "@/lib/utils"

/**
 * A one-time tip where a task starts (DESIGN.md, Onboarding): how this task
 * goes and what to watch for, shown the first time a person opens it. Got it
 * hides it on every device; Settings › About & checks › Show tips again
 * brings the tips back.
 */
export function OnboardingTip({
  mark: name,
  title,
  text,
  className,
}: {
  mark: OnboardingMark
  title: MessageKey
  text: MessageKey
  className?: string
}) {
  const t = useT()
  const { ready, seen, mark } = useOnboarding()
  if (!ready || seen(name)) return null
  return (
    <div
      className={cn(
        "animate-in duration-(--duration-moderate) ease-(--ease-enter) fade-in-0 slide-in-from-top-1 motion-reduce:animate-none",
        className
      )}
      data-onboarding-tip={name}
    >
      <Alert role="note" variant="info">
        <HugeiconsIcon aria-hidden="true" icon={BulbIcon} strokeWidth={2} />
        <AlertTitle>{t(title)}</AlertTitle>
        <AlertDescription>{t(text)}</AlertDescription>
        <AlertAction>
          <Button onClick={() => mark(name)} size="sm" variant="outline">
            {t("onboarding.gotIt")}
          </Button>
        </AlertAction>
      </Alert>
    </div>
  )
}

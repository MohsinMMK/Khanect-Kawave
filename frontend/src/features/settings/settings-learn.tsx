import { useState } from "react"

import { requestGettingStarted } from "@/components/getting-started-bus"
import { requestOnboarding } from "@/components/onboarding/onboarding-bus"
import { useOnboarding } from "@/components/onboarding/use-onboarding"
import { SettingsGroup, SettingsRow } from "@/components/settings-rows"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useT } from "@/lib/i18n/i18n"
import { toast } from "@/lib/toast"

/**
 * Settings › Help › Learn Kawave: everyone can open the guide again, replay
 * the welcome and the screen tour, or bring back the one-time tips.
 */
export function LearnGroup() {
  const t = useT()
  const { reset } = useOnboarding()
  const [resetting, setResetting] = useState(false)

  const showTips = async () => {
    if (resetting) return
    setResetting(true)
    try {
      await reset()
      toast.success(t("onboarding.help.tipsShown"))
    } catch {
      toast.error(t("onboarding.help.tipsFailed"))
    } finally {
      setResetting(false)
    }
  }

  return (
    <SettingsGroup title={t("onboarding.help.title")}>
      <SettingsRow label={t("onboarding.help.guide")} control="compact">
        <div>
          <Button
            onClick={requestGettingStarted}
            type="button"
            variant="outline"
          >
            {t("onboarding.help.openGuide")}
          </Button>
        </div>
      </SettingsRow>
      <SettingsRow label={t("onboarding.help.tour")} control="compact">
        <div>
          <Button
            onClick={() => requestOnboarding("tour")}
            type="button"
            variant="outline"
          >
            {t("onboarding.help.startTour")}
          </Button>
        </div>
      </SettingsRow>
      <SettingsRow label={t("onboarding.help.welcome")} control="compact">
        <div>
          <Button
            onClick={() => requestOnboarding("welcome")}
            type="button"
            variant="outline"
          >
            {t("onboarding.help.showWelcome")}
          </Button>
        </div>
      </SettingsRow>
      <SettingsRow label={t("onboarding.help.tips")} control="compact">
        <div>
          <Button
            disabled={resetting}
            onClick={() => void showTips()}
            type="button"
            variant="outline"
          >
            {resetting ? (
              <Spinner aria-hidden="true" data-icon="inline-start" />
            ) : null}
            {t("onboarding.help.showTips")}
          </Button>
        </div>
      </SettingsRow>
    </SettingsGroup>
  )
}

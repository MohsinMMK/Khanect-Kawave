import { settingsDeviceAr } from "./settings-device-ar"
import { settingsDocumentsAr } from "./settings-documents-ar"
import { settingsHelpAr } from "./settings-help-ar"
import { settingsProfileAr } from "./settings-profile-ar"
import { settingsShopAr } from "./settings-shop-ar"
import { settingsTeamAr } from "./settings-team-ar"

/** Settings section text in Arabic; loads with the Settings route. */
export const settingsPagesAr = {
  ...settingsDeviceAr,
  ...settingsShopAr,
  ...settingsDocumentsAr,
  ...settingsTeamAr,
  ...settingsProfileAr,
  ...settingsHelpAr,
}

import { permissionsAr } from "./permissions-ar"
import { settingsDeviceAr } from "./settings-device-ar"
import { settingsDocumentsAr } from "./settings-documents-ar"
import { settingsHelpAr } from "./settings-help-ar"
import { settingsMoreAr } from "./settings-more-ar"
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
  ...settingsMoreAr,
  // The Console, which loads these pages too, also names permissions.
  ...permissionsAr,
}

import { permissionsEn } from "./permissions"
import { settingsDeviceEn } from "./settings-device"
import { settingsDocumentsEn } from "./settings-documents"
import { settingsHelpEn } from "./settings-help"
import { settingsMoreEn } from "./settings-more"
import { settingsProfileEn } from "./settings-profile"
import { settingsShopEn } from "./settings-shop"
import { settingsTeamEn } from "./settings-team"

/** Settings section text in English; loads with the Settings route. */
export const settingsPagesEn = {
  ...settingsDeviceEn,
  ...settingsShopEn,
  ...settingsDocumentsEn,
  ...settingsTeamEn,
  ...settingsProfileEn,
  ...settingsHelpEn,
  ...settingsMoreEn,
  // The Console, which loads these pages too, also names permissions.
  ...permissionsEn,
}

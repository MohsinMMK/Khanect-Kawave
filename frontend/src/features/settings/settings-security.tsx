import { useQuery } from "@tanstack/react-query"

import { SettingsGroup } from "@/components/settings-rows"
import { useAuth } from "@/lib/auth"
import { useT } from "@/lib/i18n/i18n"
import { fetchMyBusinesses, profileQueryKeys } from "@/lib/profile-api"

import { ProfileGoogleGroup } from "./profile-google"
import { ProfilePasswordForm } from "./profile-password-form"
import { ProfileSessions } from "./profile-sessions"
import { ProfileTwoFactor } from "./profile-two-factor"
import { SectionHeader } from "./settings-chrome"

/**
 * Settings › Security: the password (changed in place), Google sign-in,
 * two-factor sign-in and the active sessions (each device and browser),
 * with Sign out all other devices. Every signed-in person has a password:
 * the shell stays closed until the first one is set.
 */
export function SecuritySection() {
  const t = useT()
  const { user } = useAuth()
  const managed = user?.identity?.kind === "managed"
  const businesses = useQuery({
    queryKey: profileQueryKeys.businesses(),
    queryFn: ({ signal }) => fetchMyBusinesses(signal),
    enabled: managed,
  })
  if (!user) return null

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <SectionHeader
        section="security"
        title={t("settings.section.security")}
      />

      <SettingsGroup title={t("settings.profile.password")}>
        <ProfilePasswordForm />
      </SettingsGroup>

      {managed ? <ProfileGoogleGroup user={user} /> : null}

      <ProfileTwoFactor />

      <ProfileSessions businesses={businesses.data?.businesses} />
    </div>
  )
}

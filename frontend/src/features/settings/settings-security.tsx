import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { SettingsGroup } from "@/components/settings-rows"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/lib/auth"
import { useT } from "@/lib/i18n/i18n"
import { fetchMyBusinesses, profileQueryKeys } from "@/lib/profile-api"

import { ProfileGoogleGroup } from "./profile-google"
import { ProfilePasswordForm } from "./profile-password-form"
import { ProfileSessions } from "./profile-sessions"
import { ProfileTwoFactor } from "./profile-two-factor"
import { SectionHeader } from "./settings-chrome"
import { confirmsWithGoogle } from "./step-up"

/**
 * Settings › Security: the password (changed in place), Google sign-in,
 * two-factor sign-in and the active sessions (each device and browser),
 * with Sign out all other devices. Two-factor sign-in guards the password,
 * so an account that signs in only with Google does not see it.
 */
export function SecuritySection() {
  const t = useT()
  const { user } = useAuth()
  const managed = user?.identity?.kind === "managed"
  const businesses = useQuery({
    queryKey: profileQueryKeys.businesses(),
    queryFn: ({ signal }) => fetchMyBusinesses(signal),
    enabled: managed,
    retry: false,
  })
  if (!user) return null
  const googleOnly = confirmsWithGoogle(user)

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <SectionHeader
        section="security"
        title={t("settings.section.security")}
      />

      <SettingsGroup
        title={t("settings.profile.password")}
        description={
          googleOnly ? t("settings.profile.passwordNoneHelp") : undefined
        }
      >
        {googleOnly ? (
          <div>
            <Button
              role="link"
              nativeButton={false}
              variant="outline"
              render={<Link to="/create-password" />}
            >
              {t("settings.profile.setPassword")}
            </Button>
          </div>
        ) : (
          <ProfilePasswordForm />
        )}
      </SettingsGroup>

      {managed ? <ProfileGoogleGroup user={user} /> : null}

      {googleOnly ? null : <ProfileTwoFactor />}

      <ProfileSessions businesses={businesses.data?.businesses} />
    </div>
  )
}

import { shopHome } from "@/features/auth/shop-choices"
import { createFileRoute, Link, redirect } from "@tanstack/react-router"

import { AccountPage } from "@/components/account-page"
import { Button } from "@/components/ui/button"
import { LoginForm } from "@/features/auth/login-form"
import {
  parseLoginNotice,
  type LoginNotice,
} from "@/features/auth/login-notice"
import { googleSearch, type GoogleResultCode } from "@/lib/google-sign-in"
import { readCurrentSession } from "@/lib/session-api"
import { keys } from "@/lib/query-keys"
import { STALE } from "@/lib/query-policy"

/**
 * `google` is the callback's result; `notice` says why the person was sent
 * here (a changed password signs every session out). Both are optional.
 */
function loginSearch(search: Record<string, unknown>): {
  google?: GoogleResultCode
  notice?: LoginNotice
} {
  const notice = parseLoginNotice(search.notice)
  return { ...googleSearch(search), ...(notice ? { notice } : {}) }
}

export const Route = createFileRoute("/login")({
  validateSearch: loginSearch,
  staleTime: STALE.session,
  beforeLoad: async ({ context }) => {
    const user = await (
      context.authQueryClient ?? context.queryClient
    ).fetchQuery({
      queryKey: keys.me,
      queryFn: readCurrentSession,
      staleTime: 0,
    })
    if (user) {
      throw redirect(shopHome(user))
    }
  },
  component: LoginPage,
})

function LoginPage() {
  const { google, notice } = Route.useSearch()
  return (
    <AccountPage
      title="Sign in to Kawave"
      headerAction={
        <Button
          role="link"
          nativeButton={false}
          variant="ghost"
          render={<Link to="/signup" />}
        >
          Sign up
        </Button>
      }
    >
      <LoginForm googleResult={google} notice={notice} />
    </AccountPage>
  )
}

import { createContext, useContext, useMemo, type ReactNode } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { fetchMeOrNull, login, logout } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { STALE } from "@/lib/query-policy"
import type { AuthUser } from "@/lib/types"

type AuthState = {
  user: AuthUser | null
  isLoading: boolean
  isError: boolean
  login: (username: string, password: string) => Promise<AuthUser>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthState | undefined>(undefined)

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const me = useQuery({
    queryKey: keys.me,
    queryFn: fetchMeOrNull,
    staleTime: STALE.session,
    retry: false,
  })

  const loginMutation = useMutation({
    mutationFn: ({
      username,
      password,
    }: {
      username: string
      password: string
    }) => login(username, password),
    onSuccess: (user) => {
      queryClient.setQueryData(keys.me, user)
    },
  })

  const logoutMutation = useMutation({
    mutationFn: logout,
    onSuccess: async () => {
      queryClient.setQueryData(keys.me, null)
      queryClient.clear()
    },
  })

  const value = useMemo<AuthState>(
    () => ({
      user: me.data ?? null,
      isLoading: me.isPending,
      isError: me.isError,
      login: (username, password) =>
        loginMutation.mutateAsync({ username, password }),
      logout: () => logoutMutation.mutateAsync(),
    }),
    [me.data, me.isPending, me.isError, loginMutation, logoutMutation]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error("useAuth must be used within AuthProvider")
  }
  return context
}

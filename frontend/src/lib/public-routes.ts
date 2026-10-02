export function isPublicEntry(pathname: string) {
  return (
    [
      "/login",
      "/signup",
      "/setup",
      "/invite",
      "/reset",
      "/forgot-password",
    ].includes(pathname) || pathname.startsWith("/quotes/")
  )
}

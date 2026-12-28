import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  RouterProvider,
} from "@tanstack/react-router"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { expect, it } from "vite-plus/test"

import { AppearanceProvider } from "@/lib/appearance-context"

import { ShownOnceGuard } from "./shown-once-guard"

it("asks before a move takes a secret away", async () => {
  const root = createRootRoute()
  const page = (path: string, component: () => React.ReactNode) =>
    createRoute({ getParentRoute: () => root, path, component })
  const history = createMemoryHistory({ initialEntries: ["/secret"] })
  const router = createRouter({
    routeTree: root.addChildren([
      page("/home", () => <p>Home</p>),
      page("/secret", () => (
        <>
          <p>The secret</p>
          <Link to={"/home" as never}>Go home</Link>
          <ShownOnceGuard />
        </>
      )),
    ]),
    history,
  })
  render(
    <AppearanceProvider>
      <RouterProvider router={router} />
    </AppearanceProvider>
  )
  const user = userEvent.setup()
  await screen.findByText("The secret")
  const question = { name: "Leave before you copy this?" }

  await user.click(screen.getByRole("link", { name: "Go home" }))
  await screen.findByRole("alertdialog", question)
  await user.click(screen.getByRole("button", { name: "Stay" }))
  await waitFor(() =>
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
  )
  expect(screen.getByText("The secret")).toBeVisible()

  await user.click(screen.getByRole("link", { name: "Go home" }))
  await screen.findByRole("alertdialog", question)
  await user.click(screen.getByRole("button", { name: "Leave" }))
  expect(await screen.findByText("Home")).toBeVisible()
})

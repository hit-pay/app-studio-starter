import type { QueryClient } from '@tanstack/react-query'
import { Link, Outlet, createRootRouteWithContext } from '@tanstack/react-router'

import { AppLayout } from '@/components/layout/app-layout'
import { ConfirmationModalProvider } from '@/components/overlays/confirmation-modal'
import { useCurrentUser } from '@/lib/current-user'
import { manifest, pagesOf } from '@/lib/manifest'
import { framed } from '@/lib/studio'
import { Providers } from '@/providers'
import { Toaster } from '@ui/toast'

function Message({ children }: { children: string }) {
  return (
    <main className="flex h-full min-h-0 w-full flex-1 items-center justify-center px-6">
      <p className="text-sm text-oc-muted-foreground">{children}</p>
    </main>
  )
}

/** The navigation comes from `pages` in studio.json. Inside Studio, Studio shows it. */
function AppShell() {
  const { data: user, error } = useCurrentUser()
  if (error) return <Message>{error.message}</Message>
  if (!user) return null

  const pages = pagesOf(user)

  return (
    <Toaster>
      <ConfirmationModalProvider>
        <Providers>
          <AppLayout
            className="h-full min-h-0"
            variant="tabs"
            appName={framed ? undefined : <Link to="/" className="min-w-0 truncate outline-none hover:opacity-80">{manifest.name}</Link>}
            navigationItems={framed || pages.length < 2 ? undefined : pages.map((page) => ({ id: page.path, label: page.title, to: page.path }))}
          >
            <Outlet />
          </AppLayout>
        </Providers>
      </ConfirmationModalProvider>
    </Toaster>
  )
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: AppShell,
  notFoundComponent: () => <Message>That page does not exist.</Message>,
})

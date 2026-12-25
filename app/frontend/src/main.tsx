import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createRouter } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { call } from '@/lib/api'
import { actionsOf, manifest, pagesOf } from '@/lib/manifest'
import { connect, tellPath } from '@/lib/studio'

import { routeTree } from './routeTree.gen'
import './styles.css'

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1 } } })
const router = createRouter({ routeTree, context: { queryClient }, defaultPreload: 'intent', scrollRestoration: true })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

document.title = manifest.name
router.subscribe('onResolved', tellPath)

void queryClient.fetchQuery({ queryKey: ['me'], queryFn: () => call('GET', '/api/me') }).then(
  (me) => connect({ origin: me.studio, draft: me.draft, manifest: { ...manifest, pages: pagesOf(me), actions: actionsOf(me) }, open: (path) => router.history.push(path) }),
  // The page says what is wrong.
  () => undefined,
)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)

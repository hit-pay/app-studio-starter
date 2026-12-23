import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'

import { DataTable, useDataTable } from '@/components/displaying-data/data-table'
import { FormLayout } from '@/components/layout/form-layout'
import { PageLayout } from '@/components/layout/page-layout'
import { useConfirmationModal } from '@/components/overlays/confirmation-modal'
import { ErrorBanner, LoadingRows, WaitingForAccess } from '@/components/inbox/states'
import { call } from '@/lib/api'
import { formatDateTime, plural } from '@/lib/inbox'
import { Badge } from '@ui/badge'
import { Banner, BannerDescription } from '@ui/banner'
import { Button } from '@ui/button'
import { Field, FieldGroup, FieldLabel } from '@ui/field'
import { Input } from '@ui/input'
import { Spinner } from '@ui/spinner'
import { toast } from '@ui/toast'

export const Route = createFileRoute('/contacts')({ component: Contacts })

type Filter = 'all' | 'subscribed' | 'unsubscribed'

/** A guard against an API that keeps saying there is more. */
const MAX_IMPORT_PAGES = 400

function AddContactDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [form, setForm] = useState({ email: '', name: '' })
  const [error, setError] = useState<string | null>(null)
  const add = useMutation({
    mutationFn: () => call('POST', '/api/contacts', { body: form }),
    onMutate: () => setError(null),
    onSuccess: (contact) => {
      void queryClient.invalidateQueries({ queryKey: ['contacts'] })
      toast.add({ title: 'Contact added', description: contact.email, type: 'success' })
      setForm({ email: '', name: '' })
      onClose()
    },
    onError: (failure) => setError(failure.message),
  })
  return (
    <FormLayout
      mode="modal"
      open={open}
      onOpenChange={(value) => !value && onClose()}
      title="Add contact"
      description="Only add people who agreed to hear from you."
      actions={{ cancel: { label: 'Cancel', onClick: onClose }, save: { label: 'Add', loading: add.isPending, disabled: !form.email.trim(), onClick: () => add.mutate() } }}
    >
      <FieldGroup>
        {error ? (
          <Banner variant="destructive">
            <BannerDescription>{error}</BannerDescription>
          </Banner>
        ) : null}
        <Field>
          <FieldLabel htmlFor="contact-email">Email</FieldLabel>
          <Input id="contact-email" type="email" value={form.email} onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))} />
        </Field>
        <Field>
          <FieldLabel htmlFor="contact-name">Name</FieldLabel>
          <Input id="contact-name" value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} />
        </Field>
      </FieldGroup>
    </FormLayout>
  )
}

/** Who campaigns go to: HitPay customers and addresses added by hand (managers). */
function Contacts() {
  const queryClient = useQueryClient()
  const confirm = useConfirmationModal()
  const [query, setQuery] = useState({ filter: 'all' as Filter, q: '', page: 1 })
  const [adding, setAdding] = useState(false)
  const [importing, setImporting] = useState<{ imported: number } | null>(null)
  const [waiting, setWaiting] = useState(false)

  const contacts = useQuery({
    queryKey: ['contacts', query],
    placeholderData: keepPreviousData,
    queryFn: () => call('GET', '/api/contacts', { query: { filter: query.filter, q: query.q || null, page: query.page } }),
  })

  const change = useMutation({
    mutationFn: (input: { email: string; subscribed: boolean }) => call('PATCH', '/api/contacts/:email', { params: { email: input.email }, body: { subscribed: input.subscribed } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['contacts'] }),
    onError: (failure) => toast.add({ title: 'Could not change it', description: failure.message, type: 'error' }),
  })
  const remove = useMutation({
    mutationFn: (email: string) => call('DELETE', '/api/contacts/:email', { params: { email } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['contacts'] }),
    onError: (failure) => toast.add({ title: 'Could not remove', description: failure.message, type: 'error' }),
  })

  /** Imports HitPay customers page by page; each page is one request, so a large list never runs into the time limit. */
  const runImport = async () => {
    setImporting({ imported: 0 })
    setWaiting(false)
    let imported = 0
    let withoutEmail = 0
    try {
      let page = 1
      for (let step = 0; step < MAX_IMPORT_PAGES; step++) {
        const result = await call('POST', '/api/contacts/import', { body: { page } })
        if (result.status === 'waiting') {
          setWaiting(true)
          return
        }
        imported += result.imported
        withoutEmail += result.withoutEmail
        setImporting({ imported })
        if (!result.more) break
        page = result.nextPage ?? page + 1
      }
      toast.add({ title: `${plural(imported, 'customer')} imported`, description: withoutEmail ? `${plural(withoutEmail, 'customer')} had no email address.` : undefined, type: 'success' })
    } catch (failure) {
      toast.add({ title: 'Import stopped', description: failure instanceof Error ? failure.message : String(failure), type: 'error' })
    } finally {
      setImporting(null)
      void queryClient.invalidateQueries({ queryKey: ['contacts'] })
    }
  }

  const counts = contacts.data?.counts
  const table = useDataTable({
    schema: {
      key: 'contacts',
      mode: 'server',
      search: { placeholder: 'Search name or email' },
      tabs: [
        { key: 'all', title: counts ? `All (${counts.all})` : 'All' },
        { key: 'subscribed', title: counts ? `Subscribed (${counts.subscribed})` : 'Subscribed' },
        { key: 'unsubscribed', title: 'Unsubscribed' },
      ],
      rowActions: ['edit', 'delete'],
      pagination: { pageSize: 50, pageSizes: [50] },
      emptyState: query.q
        ? { title: 'No contact matches', media: 'search' }
        : { title: 'No contacts yet', description: 'Import your HitPay customers, or add people who agreed to hear from you.', media: 'icon', actions: [{ key: 'import', label: 'Import from HitPay', icon: 'add' }] },
      columns: [
        { key: 'name', title: 'Name', locked: true },
        { key: 'email', title: 'Email' },
        { key: 'source', title: 'From' },
        { key: 'status', title: 'Campaigns' },
        { key: 'added', title: 'Added' },
      ],
    },
    data: (contacts.data?.contacts ?? []).map((contact) => ({
      id: contact.email,
      name: contact.name ?? '—',
      email: contact.email,
      source: contact.source === 'hitpay' ? 'HitPay' : 'Added by hand',
      status: contact.subscribed ? 'subscribed' : 'unsubscribed',
      added: formatDateTime(contact.createdAt),
    })),
    total: contacts.data?.total ?? 0,
    onQueryChange: (next) => setQuery({ filter: (['all', 'subscribed', 'unsubscribed'].includes(next.tab) ? next.tab : 'all') as Filter, q: next.search.trim(), page: next.page }),
  })

  return (
    <PageLayout
      title="Contacts"
      description="Who email campaigns go to. Someone who replies “unsubscribe” is taken off at once."
      actions={
        <>
          <Button variant="outline" disabled={importing !== null} onClick={() => void runImport()}>
            {importing ? <Spinner /> : null}
            {importing ? `Importing… ${importing.imported}` : 'Import from HitPay'}
          </Button>
          <Button onClick={() => setAdding(true)}>Add contact</Button>
        </>
      }
    >
      {waiting ? <WaitingForAccess integration="HitPay" purpose="Importing reads your HitPay customers and their email addresses." /> : null}
      {contacts.isPending ? (
        <LoadingRows rows={5} />
      ) : contacts.error ? (
        <ErrorBanner error={contacts.error} onRetry={() => contacts.refetch()} />
      ) : (
        <DataTable
          table={table}
          onEmptyAction={() => void runImport()}
          cells={{
            status: (value) => (value === 'subscribed' ? <Badge tone="green">Subscribed</Badge> : <Badge tone="grey">Unsubscribed</Badge>),
          }}
          onRowAction={async (action, row) => {
            const contact = contacts.data?.contacts.find((item) => item.email === row.id)
            if (!contact) return
            if (action === 'edit') {
              // Edit flips the subscription: the only thing a contact has to change.
              if (contact.subscribed) {
                const yes = await confirm({ title: `Unsubscribe ${contact.email}?`, message: 'They stop getting campaigns. Conversations with them are not affected.', confirmLabel: 'Unsubscribe' })
                if (yes) change.mutate({ email: contact.email, subscribed: false })
              } else {
                const yes = await confirm({
                  title: `Subscribe ${contact.email} again?`,
                  message: 'Only do this when they asked to hear from you again.',
                  confirmLabel: 'Subscribe',
                })
                if (yes) change.mutate({ email: contact.email, subscribed: true })
              }
              return
            }
            const yes = await confirm({ type: 'delete', title: `Remove ${contact.email}?`, message: 'A later HitPay import adds them again, unless they unsubscribed: keep unsubscribed contacts instead.', confirmLabel: 'Remove' })
            if (yes) remove.mutate(contact.email)
          }}
        />
      )}
      <AddContactDialog open={adding} onClose={() => setAdding(false)} />
    </PageLayout>
  )
}

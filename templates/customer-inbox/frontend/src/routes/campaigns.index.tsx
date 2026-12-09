import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'

import { DataTable, useDataTable } from '@/components/displaying-data/data-table'
import { PageLayout } from '@/components/layout/page-layout'
import { CampaignStatusBadge } from '@/components/inbox/campaign-status'
import { ErrorBanner, LoadingRows } from '@/components/inbox/states'
import { call } from '@/lib/api'
import { percent, plural, shortTime, useIsManager } from '@/lib/inbox'
import { Button } from '@ui/button'
import { toast } from '@ui/toast'

export const Route = createFileRoute('/campaigns/')({ component: Campaigns })

/** Emails to every subscribed contact: news, offers, reminders (managers). */
function Campaigns() {
  const manager = useIsManager()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const campaigns = useQuery({
    queryKey: ['campaigns'],
    enabled: manager,
    // A campaign that is sending counts up as the gateway sends it.
    refetchInterval: (query) => (query.state.data?.campaigns.some((campaign) => campaign.status === 'sending') ? 5000 : false),
    queryFn: () => call('GET', '/api/campaigns'),
  })
  const create = useMutation({
    mutationFn: () => call('POST', '/api/campaigns', { body: { subject: 'Untitled campaign', body: 'Hi {{name|there}},\n\n' } }),
    onSuccess: (campaign) => {
      void queryClient.invalidateQueries({ queryKey: ['campaigns'] })
      void navigate({ to: '/campaigns/$id', params: { id: campaign.id } })
    },
    onError: (failure) => toast.add({ title: 'Could not create', description: failure.message, type: 'error' }),
  })

  const byId = new Map((campaigns.data?.campaigns ?? []).map((campaign) => [campaign.id, campaign]))
  const table = useDataTable({
    schema: {
      key: 'campaigns',
      mode: 'client',
      search: { placeholder: 'Search subject' },
      pagination: { pageSize: 25 },
      emptyState: { title: 'No campaigns yet', description: 'Write an email once and send it to every subscribed contact.', media: 'icon', actions: [{ key: 'create', label: 'New campaign', icon: 'add' }] },
      columns: [
        { key: 'subject', title: 'Subject', locked: true },
        { key: 'status', title: 'Status' },
        { key: 'recipients', title: 'Recipients' },
        { key: 'delivered', title: 'Delivered' },
        { key: 'opened', title: 'Opened' },
        { key: 'when', title: 'Sent or edited' },
      ],
    },
    data: (campaigns.data?.campaigns ?? []).map((campaign) => {
      const { stats } = campaign
      const reached = stats.delivered + stats.read
      return {
        id: campaign.id,
        subject: campaign.subject,
        status: campaign.status,
        recipients: campaign.status === 'draft' ? '—' : campaign.recipients.toLocaleString(),
        delivered: campaign.status === 'draft' ? '—' : percent(reached, campaign.recipients),
        opened: campaign.status === 'draft' ? '—' : percent(stats.read, campaign.recipients),
        when: campaign.sentAt ?? campaign.updatedAt,
      }
    }),
  })

  if (!manager) {
    return (
      <PageLayout title="Campaigns">
        <p className="text-sm text-oc-muted-foreground">Only managers can send campaigns.</p>
      </PageLayout>
    )
  }

  const subscribed = campaigns.data?.subscribed
  return (
    <PageLayout
      title="Campaigns"
      description={subscribed === undefined ? 'Emails to your subscribed contacts.' : `Emails to your ${plural(subscribed, 'subscribed contact')}.`}
      actions={
        <Button disabled={create.isPending} onClick={() => create.mutate()}>
          New campaign
        </Button>
      }
    >
      {campaigns.isPending ? (
        <LoadingRows rows={4} />
      ) : campaigns.error ? (
        <ErrorBanner error={campaigns.error} onRetry={() => campaigns.refetch()} />
      ) : (
        <DataTable
          table={table}
          onEmptyAction={() => create.mutate()}
          onRowClick={(row) => void navigate({ to: '/campaigns/$id', params: { id: row.id } })}
          cells={{
            subject: (value) => <span className="font-medium text-oc-foreground">{String(value)}</span>,
            status: (_, row) => {
              const campaign = byId.get(row.id)
              return campaign ? <CampaignStatusBadge campaign={campaign} /> : null
            },
            when: (value) => <span className="whitespace-nowrap text-oc-muted-foreground">{shortTime(String(value))}</span>,
          }}
        />
      )}
    </PageLayout>
  )
}

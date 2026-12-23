import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import type { Channel, Conversation, ConversationFilter } from 'backend'
import { useState } from 'react'

import { DataTable, useDataTable } from '@/components/displaying-data/data-table'
import { PageLayout } from '@/components/layout/page-layout'
import { ChannelBadge } from '@/components/inbox/channel-badge'
import { GatewayBanner } from '@/components/inbox/gateway-banner'
import { NewEmailDialog } from '@/components/inbox/new-email-dialog'
import { ErrorBanner, LoadingRows } from '@/components/inbox/states'
import { call } from '@/lib/api'
import { CHANNEL_LABEL, CHANNELS, shortTime, useSettings } from '@/lib/inbox'
import { Badge } from '@ui/badge'
import { Button } from '@ui/button'

export const Route = createFileRoute('/')({ component: Inbox })

const FILTERS: ConversationFilter[] = ['open', 'mine', 'unassigned', 'done', 'all']
/** New messages arrive through the gateway at any time; the list looks again this often. */
const REFRESH_MS = 10_000

function StateBadge({ conversation }: { conversation: Conversation }) {
  if (conversation.status === 'done') return <Badge tone="grey">Done</Badge>
  if (conversation.handoffReason && !conversation.botActive && !conversation.assigneeId) return <Badge tone="orange">Needs a person</Badge>
  if (conversation.lastDirection === 'out') return <Badge tone="green">Replied</Badge>
  if (conversation.botActive) return <Badge tone="purple">Bot</Badge>
  return null
}

/** The shared inbox: every customer conversation on every channel, newest first. Anyone on the team can answer. */
function Inbox() {
  const navigate = useNavigate()
  const settings = useSettings()
  const [query, setQuery] = useState({ filter: 'open' as ConversationFilter, channel: null as Channel | null, q: '', page: 1 })
  const [composing, setComposing] = useState(false)

  const conversations = useQuery({
    queryKey: ['conversations', query],
    placeholderData: keepPreviousData,
    refetchInterval: REFRESH_MS,
    queryFn: () => call('GET', '/api/conversations', { query: { filter: query.filter, channel: query.channel, q: query.q || null, page: query.page } }),
  })
  const counts = conversations.data?.counts
  const byId = new Map((conversations.data?.conversations ?? []).map((conversation) => [conversation.id, conversation]))

  const table = useDataTable({
    schema: {
      key: 'conversations',
      mode: 'server',
      search: { placeholder: 'Search name, number, address or message' },
      tabs: [
        { key: 'open', title: counts ? `Open (${counts.open})` : 'Open' },
        { key: 'mine', title: counts ? `Mine (${counts.mine})` : 'Mine' },
        { key: 'unassigned', title: counts ? `Unassigned (${counts.unassigned})` : 'Unassigned' },
        { key: 'done', title: 'Done' },
        { key: 'all', title: 'All' },
      ],
      filters: [{ key: 'channel', title: 'Channel', options: CHANNELS.map((channel) => ({ value: channel, label: CHANNEL_LABEL[channel] })) }],
      pagination: { pageSize: 50, pageSizes: [50] },
      emptyState:
        query.q || query.channel
          ? { title: 'No conversation matches', description: 'Try another search or channel.', media: 'search' }
          : query.filter === 'mine'
            ? { title: 'Nothing assigned to you', description: 'Conversations you reply to or take are yours.', media: 'icon' }
            : { title: query.filter === 'open' || query.filter === 'unassigned' ? 'All caught up' : 'No conversations yet', description: 'Messages from every channel show here as they arrive.', media: 'icon' },
      columns: [
        { key: 'contact', title: 'Customer', locked: true },
        { key: 'message', title: 'Message' },
        { key: 'state', title: 'Status' },
        { key: 'assignee', title: 'Assigned to' },
        { key: 'when', title: 'Last message' },
      ],
    },
    data: (conversations.data?.conversations ?? []).map((conversation) => ({
      id: conversation.id,
      contact: conversation.contactName || conversation.contactId,
      message: conversation.subject ?? conversation.preview ?? '',
      state: conversation.status,
      assignee: conversation.assigneeName ?? '—',
      when: conversation.lastMessageAt,
    })),
    total: conversations.data?.total ?? 0,
    onQueryChange: (next) => {
      const filter = (FILTERS as string[]).includes(next.tab) ? (next.tab as ConversationFilter) : 'open'
      const channel = (CHANNELS as string[]).includes(next.filters.channel ?? '') ? (next.filters.channel as Channel) : null
      setQuery({ filter, channel, q: next.search.trim(), page: next.page })
    },
  })

  const emailOn = settings.data?.gateway.channels.includes('email') ?? false
  const handedOver = counts?.handedOver ?? 0
  return (
    <PageLayout
      title="Inbox"
      description={handedOver > 0 ? `${handedOver} handed over by the bot, waiting for a person` : counts?.unread ? `${counts.unread} unread` : 'Every channel in one place.'}
      actions={emailOn ? <Button onClick={() => setComposing(true)}>New email</Button> : undefined}
    >
      <GatewayBanner />
      {conversations.isPending ? (
        <LoadingRows rows={6} />
      ) : conversations.error ? (
        <ErrorBanner error={conversations.error} onRetry={() => conversations.refetch()} />
      ) : (
        <DataTable
          table={table}
          onRowClick={(row) => void navigate({ to: '/conversations/$id', params: { id: row.id } })}
          cells={{
            contact: (value, row) => {
              const conversation = byId.get(row.id)
              if (!conversation) return String(value)
              return (
                <span className="flex min-w-0 items-center gap-2">
                  <span aria-hidden className={`size-2 shrink-0 rounded-full ${conversation.unread ? 'bg-oc-primary' : 'bg-transparent'}`} />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className={`truncate text-oc-foreground ${conversation.unread ? 'font-semibold' : ''}`}>{String(value)}</span>
                    <span className="flex min-w-0 items-center gap-1.5">
                      <ChannelBadge channel={conversation.channel} className="shrink-0" />
                      {conversation.contactName ? <span className="truncate text-xs text-oc-muted-foreground">{conversation.contactId}</span> : null}
                    </span>
                  </span>
                </span>
              )
            },
            message: (value, row) => {
              const conversation = byId.get(row.id)
              return (
                <span className="flex min-w-0 max-w-md flex-col gap-0.5">
                  <span className={`truncate ${conversation?.unread ? 'font-semibold text-oc-foreground' : 'text-oc-foreground'}`}>{String(value) || '—'}</span>
                  {conversation?.subject && conversation.preview ? <span className="truncate text-xs text-oc-muted-foreground">{conversation.preview}</span> : null}
                </span>
              )
            },
            state: (_, row) => {
              const conversation = byId.get(row.id)
              return conversation ? <StateBadge conversation={conversation} /> : null
            },
            when: (value) => <span className="whitespace-nowrap text-oc-muted-foreground">{shortTime(String(value))}</span>,
          }}
        />
      )}
      <NewEmailDialog open={composing} onClose={() => setComposing(false)} />
    </PageLayout>
  )
}

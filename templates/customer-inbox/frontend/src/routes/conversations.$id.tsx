import { RobotRegular, WarningRegular } from '@mingcute/react/core-regular'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import type { Conversation } from 'backend'
import { useEffect, useRef, useState } from 'react'

import { Select } from '@/components/form/select'
import { PageLayout } from '@/components/layout/page-layout'
import { AiPanel } from '@/components/inbox/ai-panel'
import { ChannelBadge } from '@/components/inbox/channel-badge'
import { GatewayBanner } from '@/components/inbox/gateway-banner'
import { MessageItem } from '@/components/inbox/message-item'
import { ErrorBanner, LoadingRows } from '@/components/inbox/states'
import { call } from '@/lib/api'
import { useCurrentUser } from '@/lib/current-user'
import { CHANNEL_LABEL, formatDateTime, useSettings, windowLabel } from '@/lib/inbox'
import { useStaff } from '@/lib/staff'
import { Badge } from '@ui/badge'
import { Banner, BannerAction, BannerDescription, BannerTitle } from '@ui/banner'
import { Button } from '@ui/button'
import { Textarea } from '@ui/textarea'
import { toast } from '@ui/toast'

export const Route = createFileRoute('/conversations/$id')({ component: ConversationPage })

/** New messages and delivery reports arrive through the gateway; an open conversation looks again this often. */
const REFRESH_MS = 5000
const UNASSIGNED = '__none__'

const MAX_TEXT: Record<Conversation['channel'], number> = { email: 20_000, whatsapp: 4096, telegram: 4096, instagram: 1000, messenger: 2000 }

function ReplyBox({ conversation, draft, setDraft }: { conversation: Conversation; draft: string; setDraft: (text: string) => void }) {
  const queryClient = useQueryClient()
  const settings = useSettings()
  const replyWindow = windowLabel(conversation.replyWindowEndsAt)
  const closed = replyWindow !== null && !replyWindow.open
  const limit = MAX_TEXT[conversation.channel]

  const send = useMutation({
    mutationFn: (markDone: boolean) => call('POST', '/api/conversations/:id/reply', { params: { id: conversation.id }, body: { body: draft, markDone } }),
    onSuccess: (_, markDone) => {
      setDraft('')
      for (const key of ['conversation', 'conversations']) void queryClient.invalidateQueries({ queryKey: [key] })
      toast.add({ title: markDone ? 'Reply queued and marked done' : 'Reply queued', description: `It goes out on ${CHANNEL_LABEL[conversation.channel]} in a few seconds.`, type: 'success' })
    },
    onError: (failure) => toast.add({ title: 'Could not send', description: failure.message, type: 'error' }),
  })

  const signature = conversation.channel === 'email' ? settings.data?.settings.signature : null
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-oc-border bg-oc-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-oc-foreground">Reply on {CHANNEL_LABEL[conversation.channel]}</h2>
        {replyWindow ? <span className={`text-xs ${replyWindow.open ? 'text-oc-muted-foreground' : 'text-oc-destructive'}`}>{replyWindow.open ? replyWindow.label : 'Reply window closed'}</span> : null}
      </div>
      {closed ? (
        <p className="text-sm text-oc-muted-foreground">{replyWindow!.label}</p>
      ) : (
        <>
          <Textarea
            rows={conversation.channel === 'email' ? 9 : 4}
            placeholder={conversation.channel === 'email' ? 'Write your reply…' : 'Type a message…'}
            value={draft}
            maxLength={limit}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && draft.trim()) send.mutate(false)
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-oc-muted-foreground">
              {signature ? 'Your signature is added at the end. ' : ''}
              {draft.length > limit * 0.8 ? `${draft.length.toLocaleString()} / ${limit.toLocaleString()} characters` : 'Ctrl or ⌘ + Enter to send'}
            </span>
            <div className="flex gap-2">
              <Button variant="outline" disabled={!draft.trim() || send.isPending} onClick={() => send.mutate(true)}>
                Send and mark done
              </Button>
              <Button disabled={!draft.trim() || send.isPending} onClick={() => send.mutate(false)}>
                Send
              </Button>
            </div>
          </div>
        </>
      )}
    </section>
  )
}

/** One conversation: its messages, the reply box, who has it, the bot, and the AI companion. */
function ConversationPage() {
  const { id } = Route.useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const me = useCurrentUser()
  const staff = useStaff()
  const settings = useSettings()
  const [draft, setDraft] = useState('')
  const bottom = useRef<HTMLDivElement>(null)

  const detail = useQuery({
    queryKey: ['conversation', id],
    refetchInterval: REFRESH_MS,
    queryFn: () => call('GET', '/api/conversations/:id', { params: { id } }),
  })
  const conversation = detail.data?.conversation
  const count = detail.data?.messages.length ?? 0

  // Opening the conversation marked it read; the inbox's counts change with it.
  useEffect(() => {
    if (detail.data) void queryClient.invalidateQueries({ queryKey: ['conversations'] })
  }, [detail.data?.conversation.id, queryClient]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => bottom.current?.scrollIntoView({ block: 'end' }), [count])

  const update = useMutation({
    mutationFn: (body: { status?: 'open' | 'done'; assigneeId?: string | null; botActive?: boolean }) => call('PATCH', '/api/conversations/:id', { params: { id }, body }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['conversation', id], (current: typeof detail.data) => (current ? { ...current, conversation: updated } : current))
      void queryClient.invalidateQueries({ queryKey: ['conversations'] })
    },
    onError: (failure) => toast.add({ title: 'Could not change it', description: failure.message, type: 'error' }),
  })

  if (detail.isPending) {
    return (
      <PageLayout title="Conversation" onBack={() => void navigate({ to: '/' })}>
        <LoadingRows rows={4} />
      </PageLayout>
    )
  }
  if (detail.error || !conversation) {
    return (
      <PageLayout title="Conversation" onBack={() => void navigate({ to: '/' })}>
        <ErrorBanner error={detail.error ?? new Error('Conversation not found.')} onRetry={() => detail.refetch()} />
      </PageLayout>
    )
  }

  const botOn = settings.data?.settings.botChannels.includes(conversation.channel) ?? false
  const staffOptions = [
    { value: UNASSIGNED, label: 'Unassigned' },
    ...(me.data ? [{ value: me.data.id, label: `Me (${me.data.name?.trim() || me.data.email})` }] : []),
    ...(staff.data ?? []).filter((member) => member.id !== me.data?.id).map((member) => ({ value: member.id, label: member.name?.trim() || 'Staff' })),
    // The assignee may no longer be in the staff list.
    ...(conversation.assigneeId && conversation.assigneeId !== me.data?.id && !staff.data?.some((member) => member.id === conversation.assigneeId)
      ? [{ value: conversation.assigneeId, label: conversation.assigneeName ?? 'Staff' }]
      : []),
  ]

  return (
    <PageLayout
      title={conversation.contactName || conversation.contactId}
      description={[conversation.contactName ? conversation.contactId : null, conversation.subject].filter(Boolean).join(' · ') || undefined}
      badge={<ChannelBadge channel={conversation.channel} />}
      onBack={() => void navigate({ to: '/' })}
      actions={
        <>
          <Select
            className="w-52"
            options={staffOptions}
            value={conversation.assigneeId ?? UNASSIGNED}
            onValueChange={(value) => {
              const assigneeId = typeof value === 'string' && value !== UNASSIGNED ? value : null
              if (assigneeId !== conversation.assigneeId) update.mutate({ assigneeId })
            }}
          />
          {conversation.status === 'open' ? (
            <Button variant="outline" disabled={update.isPending} onClick={() => update.mutate({ status: 'done' })}>
              Mark done
            </Button>
          ) : (
            <Button variant="outline" disabled={update.isPending} onClick={() => update.mutate({ status: 'open' })}>
              Reopen
            </Button>
          )}
        </>
      }
    >
      <GatewayBanner />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-4">
          {conversation.status === 'open' && conversation.handoffReason && !conversation.botActive ? (
            <Banner variant="warning">
              <WarningRegular />
              <BannerTitle>The bot handed this over</BannerTitle>
              <BannerDescription>{conversation.handoffReason}</BannerDescription>
              {!conversation.assigneeId && me.data ? (
                <BannerAction>
                  <Button variant="outline" size="sm" onClick={() => update.mutate({ assigneeId: me.data!.id })}>
                    Take it
                  </Button>
                </BannerAction>
              ) : null}
            </Banner>
          ) : null}
          <div className={`flex flex-col ${conversation.channel === 'email' ? 'gap-4' : 'gap-3 rounded-xl border border-oc-border bg-oc-card p-4'}`}>
            {detail.data.messages.map((message) => (
              <MessageItem key={message.id} message={message} conversation={conversation} canDownload={detail.data.canDownload} />
            ))}
            <div ref={bottom} />
          </div>
          <ReplyBox conversation={conversation} draft={draft} setDraft={setDraft} />
        </div>

        <aside className="flex flex-col gap-4">
          {botOn ? (
            <section className="flex flex-col gap-2.5 rounded-xl border border-oc-border bg-oc-card p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-1.5 text-sm font-semibold text-oc-foreground">
                  <RobotRegular className="size-4" />
                  Bot
                </h2>
                <Badge tone={conversation.botActive ? 'purple' : 'grey'}>{conversation.botActive ? 'Answering' : 'Paused'}</Badge>
              </div>
              <p className="text-sm text-oc-muted-foreground">
                {conversation.botActive
                  ? 'The bot answers new messages here until it hands over, or someone replies or takes the conversation.'
                  : 'The bot stays quiet here while a person handles it. It starts again when the conversation is done and the customer writes again.'}
              </p>
              <Button variant="outline" size="sm" className="self-start" disabled={update.isPending} onClick={() => update.mutate({ botActive: !conversation.botActive })}>
                {conversation.botActive ? 'Pause the bot here' : 'Let the bot answer'}
              </Button>
            </section>
          ) : null}
          <AiPanel conversation={conversation} draft={draft} onDraft={setDraft} />
          <section className="flex flex-col gap-1.5 rounded-xl border border-oc-border bg-oc-card p-4 text-sm">
            <h2 className="font-semibold text-oc-foreground">Details</h2>
            <span className="text-oc-muted-foreground">
              {CHANNEL_LABEL[conversation.channel]} · {conversation.contactId}
            </span>
            <span className="text-oc-muted-foreground">
              {conversation.messageCount} {conversation.messageCount === 1 ? 'message' : 'messages'} · last {formatDateTime(conversation.lastMessageAt)}
            </span>
            {conversation.assigneeName ? <span className="text-oc-muted-foreground">Assigned to {conversation.assigneeName}</span> : null}
          </section>
        </aside>
      </div>
    </PageLayout>
  )
}

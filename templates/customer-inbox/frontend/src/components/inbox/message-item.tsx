import { AttachmentRegular, RobotRegular } from '@mingcute/react/core-regular'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { Conversation, Message } from 'backend'
import { useState } from 'react'

import { EmailHtml } from '@/components/inbox/email-html'
import { call } from '@/lib/api'
import { formatDateTime, formatSize, STATUS_LABEL } from '@/lib/inbox'
import { cn } from '@/lib/utils'
import { Badge } from '@ui/badge'
import { Button } from '@ui/button'
import { toast } from '@ui/toast'

function authorLabel(message: Message, conversation: Conversation): string {
  if (message.author === 'customer') return conversation.contactName || conversation.contactId
  if (message.author === 'bot') return 'Bot'
  return message.authorName || 'Team'
}

function Status({ message }: { message: Message }) {
  const queryClient = useQueryClient()
  const retry = useMutation({
    mutationFn: () => call('POST', '/api/messages/:id/retry', { params: { id: message.id } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['conversation'] }),
    onError: (failure) => toast.add({ title: 'Could not send again', description: failure.message, type: 'error' }),
  })
  if (message.direction === 'in') return null
  const status = STATUS_LABEL[message.status]
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Badge tone={status.tone}>{status.label}</Badge>
      {message.status === 'failed' ? (
        <>
          {message.error ? <span className="text-xs text-oc-destructive">{message.error}</span> : null}
          <Button variant="outline" size="xs" disabled={retry.isPending} onClick={() => retry.mutate()}>
            Send again
          </Button>
        </>
      ) : null}
    </span>
  )
}

function Attachments({ message, canDownload }: { message: Message; canDownload: boolean }) {
  const open = useMutation({
    mutationFn: (attachmentId: string) => call('GET', '/api/messages/:id/attachments/:attachmentId', { params: { id: message.id, attachmentId } }),
    onSuccess: ({ url }) => window.open(url, '_blank', 'noopener'),
    onError: (failure) => toast.add({ title: 'Could not open the file', description: failure.message, type: 'error' }),
  })
  if (message.attachments.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2">
      {message.attachments.map((file) => (
        <Button key={file.id} variant="outline" size="sm" disabled={!canDownload || (open.isPending && open.variables === file.id)} onClick={() => open.mutate(file.id)}>
          <AttachmentRegular />
          <span className="max-w-48 truncate">{file.filename}</span>
          {file.size ? <span className="text-oc-muted-foreground">{formatSize(file.size)}</span> : null}
        </Button>
      ))}
    </div>
  )
}

/** One email in an email conversation: a card with its sender, time and body. */
function EmailItem({ message, conversation, canDownload }: { message: Message; conversation: Conversation; canDownload: boolean }) {
  const [quoted, setQuoted] = useState(false)
  const own = message.direction === 'out'
  return (
    <article className={cn('flex flex-col gap-3 rounded-xl border border-oc-border p-4', own ? 'bg-oc-muted/40' : 'bg-oc-card')}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col">
          <span className="flex items-center gap-1.5 text-sm font-medium text-oc-foreground">
            {message.author === 'bot' ? <RobotRegular className="size-4" /> : null}
            {authorLabel(message, conversation)}
          </span>
          <span className="text-xs text-oc-muted-foreground">{own ? `To ${conversation.contactId}` : conversation.contactId}</span>
        </div>
        <span className="flex items-center gap-2 text-xs text-oc-muted-foreground">
          <Status message={message} />
          {formatDateTime(message.createdAt)}
        </span>
      </header>
      {message.html && !own ? (
        <EmailHtml html={message.html} />
      ) : (
        <div className="text-sm whitespace-pre-wrap text-oc-foreground">
          {quoted ? message.text : (message.text ?? '').split(/\n(?=>|On .+wrote:)/)[0]}
          {!quoted && message.text && /\n(?=>|On .+wrote:)/.test(message.text) ? (
            <Button variant="link" size="xs" className="ml-1" onClick={() => setQuoted(true)}>
              Show quoted text
            </Button>
          ) : null}
        </div>
      )}
      <Attachments message={message} canDownload={canDownload} />
    </article>
  )
}

/** One chat message: the customer's on the left, the team's and the bot's on the right. */
function ChatItem({ message, conversation }: { message: Message; conversation: Conversation }) {
  const own = message.direction === 'out'
  return (
    <div className={cn('flex flex-col gap-1', own ? 'items-end' : 'items-start')}>
      <span className="flex items-center gap-1.5 px-1 text-xs text-oc-muted-foreground">
        {message.author === 'bot' ? <RobotRegular className="size-3.5" /> : null}
        {authorLabel(message, conversation)} · {formatDateTime(message.createdAt)}
      </span>
      <div
        className={cn(
          'max-w-[85%] rounded-2xl px-3.5 py-2 text-sm whitespace-pre-wrap',
          own ? (message.author === 'bot' ? 'rounded-br-md bg-oc-purple-soft text-oc-foreground' : 'rounded-br-md bg-oc-primary text-oc-primary-foreground') : 'rounded-bl-md bg-oc-muted text-oc-foreground',
        )}
      >
        {message.text || '—'}
      </div>
      {own ? <Status message={message} /> : null}
    </div>
  )
}

export function MessageItem({ message, conversation, canDownload }: { message: Message; conversation: Conversation; canDownload: boolean }) {
  return conversation.channel === 'email' ? <EmailItem message={message} conversation={conversation} canDownload={canDownload} /> : <ChatItem message={message} conversation={conversation} />
}

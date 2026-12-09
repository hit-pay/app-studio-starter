import { Link } from '@tanstack/react-router'
import { Refresh1Regular, SparklesRegular } from '@mingcute/react/core-regular'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { Conversation } from 'backend'
import { useState } from 'react'

import { call } from '@/lib/api'
import { CHANNEL_LABEL, useIsManager, useSettings } from '@/lib/inbox'
import { Button, buttonVariants } from '@ui/button'
import { Input } from '@ui/input'
import { Spinner } from '@ui/spinner'

const QUICK = ['Answer their question', 'Apologize and say we are checking', 'Ask for their order number', 'Shorter and friendlier']

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5 rounded-xl border border-oc-border bg-oc-card p-4">
      <h2 className="text-sm font-semibold text-oc-foreground">{title}</h2>
      {children}
    </section>
  )
}

/**
 * The AI companion beside a conversation: a summary for whoever picks it up, and reply drafts that go into the reply
 * box for a person to read and send.
 */
export function AiPanel({ conversation, draft, onDraft }: { conversation: Conversation; draft: string; onDraft: (text: string) => void }) {
  const queryClient = useQueryClient()
  const manager = useIsManager()
  const settings = useSettings()
  const [instruction, setInstruction] = useState('')

  const summary = useMutation({
    mutationFn: (refresh: boolean) => call('POST', '/api/ai/summary', { body: { conversationId: conversation.id, refresh } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['conversation', conversation.id] }),
  })
  const write = useMutation({
    mutationFn: (input: { instruction: string; improve: boolean }) =>
      call('POST', '/api/ai/reply', { body: { conversationId: conversation.id, instruction: input.instruction || null, draft: input.improve ? draft : null } }),
    onSuccess: (result) => onDraft(result.body),
  })

  const ai = settings.data?.settings.aiProvider
  if (settings.data && !ai) {
    return (
      <Section title="AI companion">
        <p className="text-sm text-oc-muted-foreground">Summaries and reply drafts use your business's own Claude or OpenAI account.</p>
        {manager ? (
          <Link to="/settings" className={buttonVariants({ variant: 'outline', size: 'sm', className: 'self-start' })}>
            Set up AI
          </Link>
        ) : (
          <p className="text-sm text-oc-muted-foreground">A manager can turn it on in Settings.</p>
        )}
      </Section>
    )
  }

  const text = summary.data?.summary ?? conversation.summary
  return (
    <>
      <Section title="Summary">
        {text ? (
          <p className="text-sm whitespace-pre-wrap text-oc-foreground">{text}</p>
        ) : (
          <p className="text-sm text-oc-muted-foreground">What the customer wants and what to do next, in a few lines.</p>
        )}
        {summary.error ? <p className="text-sm text-oc-destructive">{summary.error.message}</p> : null}
        <Button variant="outline" size="sm" className="self-start" disabled={summary.isPending} onClick={() => summary.mutate(Boolean(text))}>
          {summary.isPending ? <Spinner /> : text ? <Refresh1Regular /> : <SparklesRegular />}
          {text ? 'Summarize again' : 'Summarize'}
        </Button>
      </Section>
      <Section title="Draft a reply">
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            write.mutate({ instruction, improve: false })
          }}
        >
          <Input placeholder="What should the reply say? (optional)" value={instruction} onChange={(event) => setInstruction(event.target.value)} />
          <div className="flex flex-wrap gap-1.5">
            {QUICK.map((item) => (
              <Button key={item} type="button" variant="secondary" size="xs" disabled={write.isPending} onClick={() => write.mutate({ instruction: item, improve: item.startsWith('Shorter') && draft.trim() !== '' })}>
                {item}
              </Button>
            ))}
          </div>
          {write.error ? <p className="text-sm text-oc-destructive">{write.error.message}</p> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={write.isPending}>
              {write.isPending ? <Spinner /> : <SparklesRegular />}
              Write draft
            </Button>
            {draft.trim() ? (
              <Button type="button" variant="outline" size="sm" disabled={write.isPending} onClick={() => write.mutate({ instruction, improve: true })}>
                Improve my draft
              </Button>
            ) : null}
          </div>
          <p className="text-xs text-oc-muted-foreground">
            The draft goes into the reply box for you to check. Written for {CHANNEL_LABEL[conversation.channel]} with your business notes.
          </p>
        </form>
      </Section>
    </>
  )
}

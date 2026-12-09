import { SparklesRegular } from '@mingcute/react/core-regular'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import { MetricCard } from '@/components/displaying-data/metric-card'
import { PageLayout } from '@/components/layout/page-layout'
import { CampaignStatusBadge } from '@/components/inbox/campaign-status'
import { useConfirmationModal } from '@/components/overlays/confirmation-modal'
import { ErrorBanner, LoadingRows } from '@/components/inbox/states'
import { call } from '@/lib/api'
import { formatDateTime, percent, plural, useSettings } from '@/lib/inbox'
import { Banner, BannerDescription, BannerTitle } from '@ui/banner'
import { Button } from '@ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@ui/field'
import { Input } from '@ui/input'
import { Spinner } from '@ui/spinner'
import { Textarea } from '@ui/textarea'
import { toast } from '@ui/toast'

export const Route = createFileRoute('/campaigns/$id')({
  component: CampaignPage,
})

/** A campaign: the editor while it is a draft, its delivery numbers once sent. */
function CampaignPage() {
  const { id } = Route.useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const confirm = useConfirmationModal()
  const settings = useSettings()
  const [form, setForm] = useState<{ subject: string; body: string } | null>(null)
  const [brief, setBrief] = useState('')

  const detail = useQuery({
    queryKey: ['campaign', id],
    refetchInterval: (query) => (query.state.data?.campaign.status === 'sending' ? 5000 : false),
    queryFn: () => call('GET', '/api/campaigns/:id', { params: { id } }),
  })
  const campaign = detail.data?.campaign

  useEffect(() => {
    if (campaign && !form) setForm({ subject: campaign.subject, body: campaign.body })
  }, [campaign, form])

  const dirty = Boolean(campaign && form && (form.subject !== campaign.subject || form.body !== campaign.body))
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['campaign', id] })
    void queryClient.invalidateQueries({ queryKey: ['campaigns'] })
  }

  const save = useMutation({
    mutationFn: () => call('PUT', '/api/campaigns/:id', { params: { id }, body: form! }),
    onSuccess: refresh,
  })
  const test = useMutation({
    mutationFn: async () => {
      if (dirty) await save.mutateAsync()
      return call('POST', '/api/campaigns/:id/test', { params: { id } })
    },
    onSuccess: ({ sentTo }) =>
      toast.add({
        title: 'Test email queued',
        description: `It goes to ${sentTo} in a few seconds.`,
        type: 'success',
      }),
    onError: (failure) =>
      toast.add({
        title: 'Could not send the test',
        description: failure.message,
        type: 'error',
      }),
  })
  const send = useMutation({
    mutationFn: async () => {
      if (dirty) await save.mutateAsync()
      return call('POST', '/api/campaigns/:id/send', { params: { id } })
    },
    onSuccess: (sent) => {
      refresh()
      toast.add({
        title: 'Campaign queued',
        description: `${plural(sent.recipients, 'email')} going out now.`,
        type: 'success',
      })
    },
    onError: (failure) =>
      toast.add({
        title: 'Could not send',
        description: failure.message,
        type: 'error',
      }),
  })
  const remove = useMutation({
    mutationFn: () => call('DELETE', '/api/campaigns/:id', { params: { id } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['campaigns'] })
      void navigate({ to: '/campaigns' })
    },
    onError: (failure) =>
      toast.add({
        title: 'Could not delete',
        description: failure.message,
        type: 'error',
      }),
  })
  const write = useMutation({
    mutationFn: () =>
      call('POST', '/api/ai/campaign', {
        body: {
          brief,
          subject: form?.subject || null,
          body: form?.body.trim() ? form.body : null,
        },
      }),
    onSuccess: (draft) => setForm(draft),
  })

  const back = () => void navigate({ to: '/campaigns' })
  if (detail.isPending) {
    return (
      <PageLayout title="Campaign" onBack={back}>
        <LoadingRows rows={4} />
      </PageLayout>
    )
  }
  if (detail.error || !campaign || !form) {
    return (
      <PageLayout title="Campaign" onBack={back}>
        <ErrorBanner error={detail.error ?? new Error('Campaign not found.')} onRetry={() => detail.refetch()} />
      </PageLayout>
    )
  }

  if (campaign.status !== 'draft') {
    const { stats } = campaign
    const total = campaign.recipients
    const delivered = stats.delivered + stats.read
    return (
      <PageLayout
        title={campaign.subject}
        badge={<CampaignStatusBadge campaign={campaign} />}
        description={campaign.sentAt ? `Sent ${formatDateTime(campaign.sentAt)} by ${campaign.createdByName}` : undefined}
        onBack={back}
      >
        <div className="flex flex-col gap-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard title="Recipients" content={total.toLocaleString()} footer={stats.queued ? `${stats.queued.toLocaleString()} still sending` : undefined} />
            <MetricCard title="Delivered" content={percent(delivered, total)} footer={`${delivered.toLocaleString()} emails`} />
            <MetricCard title="Opened" content={percent(stats.read, total)} footer={`${stats.read.toLocaleString()} emails`} />
            <MetricCard title="Failed" content={stats.failed.toLocaleString()} footer="Bounced, refused or marked as spam" />
          </div>
          <section className="flex max-w-3xl flex-col gap-3 rounded-xl border border-oc-border bg-oc-card p-5">
            <h2 className="text-base font-medium text-oc-foreground">{campaign.subject}</h2>
            <p className="text-sm whitespace-pre-wrap text-oc-foreground">{campaign.body}</p>
          </section>
        </div>
      </PageLayout>
    )
  }

  const subscribed = detail.data.subscribed
  const noSender = settings.data && !settings.data.settings.fromAddress
  const busy = save.isPending || send.isPending || test.isPending
  return (
    <PageLayout
      title={form.subject || 'Untitled campaign'}
      badge={<CampaignStatusBadge campaign={campaign} />}
      description={`Draft · goes to ${plural(subscribed, 'subscribed contact')}`}
      onBack={back}
      actions={
        <>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={async () => {
              if (
                await confirm({
                  type: 'delete',
                  title: 'Delete this draft?',
                  message: 'It cannot be brought back.',
                })
              )
                remove.mutate()
            }}
          >
            Delete
          </Button>
          <Button variant="outline" disabled={busy || !dirty} onClick={() => save.mutate()}>
            {dirty ? 'Save draft' : 'Saved'}
          </Button>
          <Button variant="outline" disabled={busy || Boolean(noSender)} onClick={() => test.mutate()}>
            Send me a test
          </Button>
          <Button
            disabled={busy || subscribed === 0 || Boolean(noSender) || !form.subject.trim() || !form.body.trim()}
            onClick={async () => {
              const yes = await confirm({
                type: 'question',
                title: `Send to ${plural(subscribed, 'contact')}?`,
                message: 'Every subscribed contact gets this email now. A sent campaign cannot be stopped or changed.',
                confirmLabel: 'Send now',
              })
              if (yes) send.mutate()
            }}
          >
            Send
          </Button>
        </>
      }
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex flex-col gap-4">
          {noSender ? (
            <Banner variant="warning">
              <BannerTitle>No sending address</BannerTitle>
              <BannerDescription>Choose the address campaigns are sent from in Settings.</BannerDescription>
            </Banner>
          ) : null}
          {save.error ? (
            <Banner variant="destructive">
              <BannerDescription>{save.error.message}</BannerDescription>
            </Banner>
          ) : null}
          <section className="flex flex-col gap-4 rounded-xl border border-oc-border bg-oc-card p-5">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="subject">Subject</FieldLabel>
                <Input id="subject" maxLength={200} value={form.subject} onChange={(event) => setForm({ ...form, subject: event.target.value })} />
              </Field>
              <Field>
                <FieldLabel htmlFor="body">Message</FieldLabel>
                <Textarea id="body" rows={16} value={form.body} onChange={(event) => setForm({ ...form, body: event.target.value })} />
                <FieldDescription>{'{{name|there}}'} becomes each contact's first name, or “there” when there is none. Your signature and an unsubscribe line are added at the end.</FieldDescription>
              </Field>
            </FieldGroup>
          </section>
        </div>
        <aside className="flex flex-col gap-4">
          <section className="flex flex-col gap-2.5 rounded-xl border border-oc-border bg-oc-card p-4">
            <h2 className="text-sm font-semibold text-oc-foreground">Write with AI</h2>
            {settings.data && !settings.data.settings.aiProvider ? (
              <p className="text-sm text-oc-muted-foreground">Turn on the AI companion in Settings to draft campaigns.</p>
            ) : (
              <>
                <Textarea rows={4} placeholder="e.g. 20% off all pastries this weekend, only in store" value={brief} onChange={(event) => setBrief(event.target.value)} />
                {write.error ? <p className="text-sm text-oc-destructive">{write.error.message}</p> : null}
                <Button size="sm" className="self-start" disabled={!brief.trim() || write.isPending} onClick={() => write.mutate()}>
                  {write.isPending ? <Spinner /> : <SparklesRegular />}
                  {form.body.trim().length > 20 ? 'Rewrite' : 'Write'}
                </Button>
                <p className="text-xs text-oc-muted-foreground">It replaces the subject and message. Nothing is sent until you press Send.</p>
              </>
            )}
          </section>
        </aside>
      </div>
    </PageLayout>
  )
}

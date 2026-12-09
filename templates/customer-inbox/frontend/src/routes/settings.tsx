import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import type { AiProvider, Channel } from 'backend'
import { useEffect, useState, type ReactNode } from 'react'

import { Select } from '@/components/form/select'
import { PageLayout } from '@/components/layout/page-layout'
import { ErrorBanner, LoadingRows, WaitingForAccess } from '@/components/inbox/states'
import { call } from '@/lib/api'
import { CHANNEL_LABEL, CHANNELS, timeAgo, useIsManager, useSettings } from '@/lib/inbox'
import { Badge } from '@ui/badge'
import { Banner, BannerDescription, BannerTitle } from '@ui/banner'
import { Button } from '@ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@ui/field'
import { Input } from '@ui/input'
import { Switch } from '@ui/switch'
import { Textarea } from '@ui/textarea'
import { toast } from '@ui/toast'

export const Route = createFileRoute('/settings')({ component: SettingsPage })

const NO_AI = '__none__'

type Form = {
  fromName: string
  fromAddress: string
  signature: string
  aiProvider: AiProvider | null
  aiModel: string
  businessNotes: string
  botChannels: Channel[]
  botInstructions: string
}

function Card({ title, description, children, badge }: { title: string; description?: string; children: ReactNode; badge?: ReactNode }) {
  return (
    <section className="flex flex-col gap-4 rounded-xl border border-oc-border bg-oc-card p-5">
      <div className="flex flex-col gap-1">
        <h2 className="flex items-center gap-2 text-base font-medium text-oc-foreground">
          {title}
          {badge}
        </h2>
        {description ? <p className="text-sm text-oc-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </section>
  )
}

/** Channels, the bot, email sending and the AI companion (managers). */
function SettingsPage() {
  const manager = useIsManager()
  const queryClient = useQueryClient()
  const settings = useSettings()
  const [form, setForm] = useState<Form | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!settings.data || form) return
    const value = settings.data.settings
    setForm({
      fromName: value.fromName ?? '',
      fromAddress: value.fromAddress ?? '',
      signature: value.signature ?? '',
      aiProvider: value.aiProvider,
      aiModel: value.aiModel ?? '',
      businessNotes: value.businessNotes ?? '',
      botChannels: value.botChannels,
      botInstructions: value.botInstructions ?? '',
    })
  }, [settings.data, form])

  const provider = form?.aiProvider ?? null
  const models = useQuery({
    queryKey: ['ai-models', provider],
    enabled: provider !== null && manager,
    retry: false,
    queryFn: () => call('GET', '/api/ai/models', { query: { provider } }),
  })

  const save = useMutation({
    mutationFn: () => call('PUT', '/api/settings', { body: form }),
    onMutate: () => setError(null),
    onSuccess: (saved) => {
      queryClient.setQueryData(['settings'], saved)
      toast.add({ title: 'Settings saved', type: 'success' })
    },
    onError: (failure) => setError(failure.message),
  })

  if (!manager) {
    return (
      <PageLayout title="Settings">
        <p className="text-sm text-oc-muted-foreground">Only managers can change settings.</p>
      </PageLayout>
    )
  }
  if (settings.error) {
    return (
      <PageLayout title="Settings">
        <ErrorBanner error={settings.error} onRetry={() => settings.refetch()} />
      </PageLayout>
    )
  }
  if (!settings.data || !form) {
    return (
      <PageLayout title="Settings">
        <LoadingRows rows={4} />
      </PageLayout>
    )
  }

  const { gateway, integrations } = settings.data
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((current) => (current ? { ...current, [key]: value } : current))
  const modelOptions = (models.data ?? []).map((model) => ({ value: model.id, label: model.name }))
  if (form.aiModel && !modelOptions.some((option) => option.value === form.aiModel)) modelOptions.unshift({ value: form.aiModel, label: form.aiModel })

  return (
    <PageLayout
      title="Settings"
      description="Channels, the bot, email and the AI companion."
      actions={
        <Button disabled={save.isPending} onClick={() => save.mutate()}>
          Save
        </Button>
      }
    >
      <div className="flex max-w-3xl flex-col gap-5">
        {error ? (
          <Banner variant="destructive">
            <BannerTitle>Not saved</BannerTitle>
            <BannerDescription>{error}</BannerDescription>
          </Banner>
        ) : null}

        <Card
          title="Channels and bot"
          description="Channels connect through the gateway, the service that receives messages and sends replies. Turn the bot on where it should answer first."
          badge={<Badge tone={gateway.online ? 'green' : 'orange'}>{gateway.online ? 'Gateway online' : gateway.seenAt ? `Gateway offline · ${timeAgo(gateway.seenAt)}` : 'Gateway not connected'}</Badge>}
        >
          <ul className="flex flex-col divide-y divide-oc-border rounded-lg border border-oc-border">
            {CHANNELS.map((channel) => {
              const connected = gateway.channels.includes(channel)
              const on = form.botChannels.includes(channel)
              return (
                <li key={channel} className="flex items-center justify-between gap-4 px-4 py-3">
                  <span className="flex items-center gap-2 text-sm font-medium text-oc-foreground">
                    {CHANNEL_LABEL[channel]}
                    <Badge tone={connected ? 'green' : 'grey'}>{connected ? 'Connected' : 'Not set up'}</Badge>
                  </span>
                  <label className="flex items-center gap-2 text-sm text-oc-muted-foreground">
                    Bot answers
                    <Switch
                      checked={on}
                      disabled={!connected && !on}
                      onCheckedChange={(checked) => set('botChannels', checked ? [...form.botChannels, channel] : form.botChannels.filter((item) => item !== channel))}
                    />
                  </label>
                </li>
              )
            })}
          </ul>
          <p className="text-xs text-oc-muted-foreground">
            {gateway.bot ? `The bot runs on ${gateway.bot}, with the gateway's own AI key.` : 'The bot needs an AI key in the gateway (ANTHROPIC_API_KEY or OPENAI_API_KEY). Until then it stays quiet.'}
          </p>
          <Field>
            <FieldLabel htmlFor="bot-instructions">Instructions for the bot</FieldLabel>
            <Textarea
              id="bot-instructions"
              rows={4}
              placeholder="e.g. Greet customers by name. Never promise delivery times. Hand over anything about wholesale orders."
              value={form.botInstructions}
              onChange={(event) => set('botInstructions', event.target.value)}
            />
            <FieldDescription>The bot answers what your notes below cover and hands everything else to a person, who sees why in the inbox.</FieldDescription>
          </Field>
        </Card>

        <Card title="About your business" description="What the bot and the AI companion may tell customers. They never invent anything else.">
          <Field>
            <FieldLabel htmlFor="notes">Notes</FieldLabel>
            <Textarea
              id="notes"
              rows={8}
              placeholder={'Opening hours: Mon–Sat 9:00–21:00\nDelivery: within Jakarta, 2–3 days, free above Rp 300.000\nReturns: within 7 days with the receipt\nPayment: cards, QRIS, PayNow'}
              value={form.businessNotes}
              onChange={(event) => set('businessNotes', event.target.value)}
            />
          </Field>
        </Card>

        <Card title="Email" description="Replies and campaigns are sent from this address through Resend. Its domain must be verified in Resend.">
          <FieldGroup>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="from-name">Sender name</FieldLabel>
                <Input id="from-name" placeholder="Kopi Kita" value={form.fromName} onChange={(event) => set('fromName', event.target.value)} />
              </Field>
              <Field>
                <FieldLabel htmlFor="from-address">Sending address</FieldLabel>
                <Input id="from-address" type="email" placeholder="hello@kopikita.com" value={form.fromAddress} onChange={(event) => set('fromAddress', event.target.value)} />
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="signature">Signature</FieldLabel>
              <Textarea id="signature" rows={3} placeholder={'Thanks,\nKopi Kita team'} value={form.signature} onChange={(event) => set('signature', event.target.value)} />
              <FieldDescription>Added under every email reply and campaign.</FieldDescription>
            </Field>
          </FieldGroup>
        </Card>

        <Card title="AI companion" description="Summaries and reply drafts for your team, on your business's own Claude or OpenAI account.">
          <FieldGroup>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel>Provider</FieldLabel>
                <Select
                  options={[
                    { value: NO_AI, label: 'Off' },
                    { value: 'anthropic', label: 'Claude' },
                    { value: 'openai', label: 'OpenAI' },
                  ]}
                  value={form.aiProvider ?? NO_AI}
                  onValueChange={(value) => {
                    const next = value === 'anthropic' || value === 'openai' ? value : null
                    setForm((current) => (current ? { ...current, aiProvider: next, aiModel: '' } : current))
                  }}
                />
              </Field>
              {provider ? (
                <Field>
                  <FieldLabel>Model</FieldLabel>
                  <Select
                    options={modelOptions}
                    value={form.aiModel || (provider === 'anthropic' ? 'claude-opus-5-5' : null)}
                    placeholder={models.isPending ? 'Loading models…' : 'Choose a model'}
                    searchable={modelOptions.length > 8}
                    onValueChange={(value) => set('aiModel', typeof value === 'string' ? value : '')}
                  />
                  {provider === 'anthropic' ? <FieldDescription>Claude Opus 5.5 writes best; Sonnet and Haiku cost less per draft.</FieldDescription> : null}
                </Field>
              ) : null}
            </div>
            {provider && integrations[provider] !== 'ready' ? (
              <WaitingForAccess integration={provider === 'anthropic' ? 'Claude' : 'OpenAI'} purpose="The AI companion uses your own account, connected as an integration." />
            ) : null}
            {models.error && integrations[provider ?? 'anthropic'] === 'ready' ? <p className="text-sm text-oc-destructive">{models.error.message}</p> : null}
          </FieldGroup>
        </Card>
      </div>
    </PageLayout>
  )
}

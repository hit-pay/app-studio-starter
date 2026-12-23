import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import { FormLayout } from '@/components/layout/form-layout'
import { call } from '@/lib/api'
import { useSettings } from '@/lib/inbox'
import { Banner, BannerDescription } from '@ui/banner'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@ui/field'
import { Input } from '@ui/input'
import { Textarea } from '@ui/textarea'
import { toast } from '@ui/toast'

const EMPTY = { to: '', subject: '', body: '' }

/** A new email to one customer, which starts a conversation in the inbox. */
export function NewEmailDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const settings = useSettings()
  const [form, setForm] = useState(EMPTY)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setForm(EMPTY)
    setError(null)
  }, [open])

  const send = useMutation({
    mutationFn: () => call('POST', '/api/conversations', { body: form }),
    onMutate: () => setError(null),
    onSuccess: (conversation) => {
      void queryClient.invalidateQueries({ queryKey: ['conversations'] })
      toast.add({ title: 'Email queued', description: `To ${conversation.contactId}`, type: 'success' })
      onClose()
      void navigate({ to: '/conversations/$id', params: { id: conversation.id } })
    },
    onError: (failure) => setError(failure.message),
  })

  const from = settings.data?.settings.fromAddress
  return (
    <FormLayout
      mode="modal"
      size="lg"
      open={open}
      onOpenChange={(value) => !value && onClose()}
      title="New email"
      description={from ? `Sent from ${from}. Your signature is added at the end.` : undefined}
      actions={{
        cancel: { label: 'Cancel', onClick: onClose },
        save: { label: 'Send', loading: send.isPending, disabled: !form.to.trim() || !form.subject.trim() || !form.body.trim(), onClick: () => send.mutate() },
      }}
    >
      <FieldGroup>
        {error ? (
          <Banner variant="destructive">
            <BannerDescription>{error}</BannerDescription>
          </Banner>
        ) : null}
        <Field>
          <FieldLabel htmlFor="new-to">To</FieldLabel>
          <Input id="new-to" type="email" autoComplete="off" placeholder="customer@example.com" value={form.to} onChange={(event) => setForm((current) => ({ ...current, to: event.target.value }))} />
        </Field>
        <Field>
          <FieldLabel htmlFor="new-subject">Subject</FieldLabel>
          <Input id="new-subject" value={form.subject} onChange={(event) => setForm((current) => ({ ...current, subject: event.target.value }))} />
        </Field>
        <Field>
          <FieldLabel htmlFor="new-body">Message</FieldLabel>
          <Textarea id="new-body" rows={10} value={form.body} onChange={(event) => setForm((current) => ({ ...current, body: event.target.value }))} />
          <FieldDescription>Replies come back to this inbox.</FieldDescription>
        </Field>
      </FieldGroup>
    </FormLayout>
  )
}

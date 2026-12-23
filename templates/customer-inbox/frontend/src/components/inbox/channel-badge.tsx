import type { Channel } from 'backend'

import { CHANNEL_LABEL, CHANNEL_TONE } from '@/lib/inbox'
import { Badge } from '@ui/badge'

/** Which channel a conversation is on: Email, WhatsApp, Telegram, Instagram or Messenger. */
export function ChannelBadge({ channel, className }: { channel: Channel; className?: string }) {
  return (
    <Badge tone={CHANNEL_TONE[channel]} className={className}>
      {CHANNEL_LABEL[channel]}
    </Badge>
  )
}

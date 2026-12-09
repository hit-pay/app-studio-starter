import type { Campaign } from 'backend'

import { Badge } from '@ui/badge'

export function CampaignStatusBadge({ campaign }: { campaign: Campaign }) {
  if (campaign.status === 'draft') return <Badge tone="grey">Draft</Badge>
  if (campaign.status === 'sending') return <Badge tone="blue">Sending</Badge>
  return <Badge tone="green">Sent</Badge>
}

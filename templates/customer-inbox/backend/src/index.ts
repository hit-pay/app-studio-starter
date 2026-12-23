import { notFound } from './lib/app.ts'
import { campaignDraft, models, replyDraft, summary } from './routes/ai.ts'
import { campaign, campaigns, sendCampaign, testCampaign } from './routes/campaigns.ts'
import { contact, contacts, importContacts } from './routes/contacts.ts'
import { attachment, conversation, conversations, reply, retry } from './routes/conversations.ts'
import { file, files } from './routes/files.ts'
import { me } from './routes/me.ts'
import { settings } from './routes/settings.ts'
import { roles } from './routes/roles.ts'
import { staff } from './routes/staff.ts'

// The app's API: Bun.serve routes, every path under /api. Add a resource as one file in src/routes that exports
// its handlers by method ({ GET, POST, … }, each made with route()), and map its path here. The frontend calls it
// through call() in frontend/src/lib/api.ts, typed from this map.
export const routes = {
  '/api/me': me,
  '/api/staff': staff,
  '/api/roles': roles,
  '/api/files': files,
  '/api/files/:id': file,
  '/api/conversations': conversations,
  '/api/conversations/:id': conversation,
  '/api/conversations/:id/reply': reply,
  '/api/messages/:id/retry': retry,
  '/api/messages/:id/attachments/:attachmentId': attachment,
  '/api/contacts': contacts,
  '/api/contacts/import': importContacts,
  '/api/contacts/:email': contact,
  '/api/campaigns': campaigns,
  '/api/campaigns/:id': campaign,
  '/api/campaigns/:id/test': testCampaign,
  '/api/campaigns/:id/send': sendCampaign,
  '/api/ai/summary': summary,
  '/api/ai/reply': replyDraft,
  '/api/ai/campaign': campaignDraft,
  '/api/ai/models': models,
  '/api/settings': settings,
  '/api/*': notFound,
}

export type Api = typeof routes
export type { Json } from './lib/app.ts'
export type { AiModel } from './lib/ai.ts'
export type { Author, Channel, ConversationStatus, MessageStatus } from './lib/inbox.ts'
export type { AiProvider, GatewayState, Settings } from './lib/settings.ts'
export type { Campaign, CampaignStats, CampaignStatus } from './routes/campaigns.ts'
export type { Contact, ContactSource, ImportResult } from './routes/contacts.ts'
export type { Attachment, Conversation, ConversationFilter, Message } from './routes/conversations.ts'
export type { IntegrationState, Integrations } from './routes/settings.ts'

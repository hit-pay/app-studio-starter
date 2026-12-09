-- Customer Inbox. Two programs share this database:
--  * the app (backend/), where staff read conversations, answer, assign and set up the bot;
--  * the gateway (gateway/), our own service that receives every channel's webhooks, writes incoming messages
--    here, runs the bot, and sends what the app queues in `messages` (status 'queued').
-- The app owns the schema: the gateway never migrates, so open the app once before starting the gateway.

-- Settings of the app and the gateway: sending address, signature, AI, bot, and the gateway's heartbeat.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- One thread with one customer on one channel. Email threads also split by subject; chat channels have one
-- thread per customer, reopened when they write again.
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  -- email | whatsapp | telegram | instagram | messenger
  channel TEXT NOT NULL,
  -- Who the customer is on the channel: an email address, a WhatsApp number, a Telegram chat id, an Instagram or
  -- Messenger user id (scoped to the page).
  contact_id TEXT NOT NULL,
  contact_name TEXT,
  -- Email only; chat channels have none.
  subject TEXT,
  -- Email: the subject without Re:/Fwd: in lower case. Chat: empty.
  thread_key TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  assignee_id TEXT,
  assignee_name TEXT,
  unread INTEGER NOT NULL DEFAULT 1,
  -- 1 while the bot may answer. It stops when the bot hands over, or when a person replies or takes the
  -- conversation, until the conversation is done and the customer writes again.
  bot_active INTEGER NOT NULL DEFAULT 1,
  -- Set when the bot handed over: why it needs a person.
  handoff_reason TEXT,
  summary TEXT,
  preview TEXT,
  message_count INTEGER NOT NULL DEFAULT 0,
  last_message_at TEXT NOT NULL,
  last_direction TEXT NOT NULL,
  -- The customer's last message. WhatsApp, Instagram and Messenger allow free replies within 24 hours of it.
  last_inbound_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_conversations_contact ON conversations(channel, contact_id, thread_key, last_message_at);
CREATE INDEX IF NOT EXISTS idx_conversations_list ON conversations(status, last_message_at);

-- Every message in or out, on every channel.
--  * In: written by the gateway with status 'received'; bot_state 'pending' until the bot looked at it.
--  * Out: written by the app (staff replies, campaigns) or the gateway (bot) with status 'queued'; the gateway
--    sends it and moves it to 'sent', then 'delivered', 'read' or 'failed' as the channel reports.
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  channel TEXT NOT NULL,
  direction TEXT NOT NULL,
  -- customer | staff | bot
  author TEXT NOT NULL,
  author_name TEXT,
  conversation_id TEXT,
  campaign_id TEXT,
  -- Out: the customer's id on the channel (email address, number, chat id, user id), and their name.
  recipient TEXT,
  recipient_name TEXT,
  subject TEXT,
  text_body TEXT,
  html_body TEXT,
  -- JSON: [{ id, filename, contentType, size }]
  attachments TEXT NOT NULL DEFAULT '[]',
  -- The channel's own id of the message (Resend email id, WhatsApp wamid, Telegram message id, Meta mid).
  external_id TEXT,
  -- Email: the Message-ID header, to answer in the same thread.
  message_id TEXT,
  status TEXT NOT NULL,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  -- When a gateway worker took this message to send it or to answer it; another worker waits until it is stale.
  claimed_at TEXT,
  bot_state TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_queue ON messages(status, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_bot ON messages(bot_state, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_campaign ON messages(campaign_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_external ON messages(channel, direction, external_id);

-- Email contacts campaigns go to: HitPay customers and addresses added by hand. A contact who unsubscribed stays,
-- so a later import never emails them again.
CREATE TABLE IF NOT EXISTS contacts (
  email TEXT PRIMARY KEY,
  name TEXT,
  source TEXT NOT NULL,
  hitpay_customer_id TEXT,
  unsubscribed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_contacts_subscribed ON contacts(unsubscribed_at, email);

-- An email to every subscribed contact. Sending queues one message per contact; the gateway sends them in batches.
CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  recipients INTEGER NOT NULL DEFAULT 0,
  created_by_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_campaigns_list ON campaigns(created_at);

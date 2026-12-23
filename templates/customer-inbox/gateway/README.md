# Gateway

The gateway is our own small service next to the Customer Inbox app. The published app never receives webhooks and
never calls a channel itself: the gateway does both, and the two share only the app's database.

- It receives every channel's webhooks, checks their signatures and stores each message once.
- It sends the outbox every second: staff replies, campaigns, test emails and the bot's answers.
- It runs the bot, with its own AI key.
- Every 30 seconds it writes a heartbeat that the app's Settings page shows as online or offline.

| Path | What |
| --- | --- |
| `GET /health` | `{ ok, channels, bot }`: for the host's health check |
| `GET, POST /webhooks/meta` | WhatsApp, Instagram and Messenger |
| `POST /webhooks/telegram` | Telegram |
| `POST /webhooks/resend` | Received emails and delivery events |
| `GET /files/email/:emailId/:attachmentId` | A received email's file, through a link the app signed |

## 1. Run it

The gateway needs to be reachable over **HTTPS** at a fixed public URL, and it must **stay running**: queued replies
and bot answers go out only while it runs. Do not use a host that scales to zero. One instance is enough. A second
one for redundancy is safe, because messages are claimed before they are sent.

**Docker**: works on any host that runs containers, such as Fly.io, Railway, Render, Cloud Run with min instances 1,
or a VPS. Build from the template's root, because the gateway shares code with `backend/`:

```sh
docker build -f gateway/Dockerfile -t customer-inbox-gateway .
docker run --env-file gateway/.env -p 4100:4100 customer-inbox-gateway
```

**Without Docker**: on any machine with Bun.

```sh
bun install
bun run build:gateway          # one file: gateway/dist/gateway.js
bun gateway/dist/gateway.js    # reads its settings from the environment
```

**On your machine**: copy `gateway/.env.example` to `gateway/.env`, then run `bun run gateway`. To let the channels
reach it, put a tunnel in front of it (for example `cloudflared tunnel --url http://localhost:4100`) and use the
tunnel's URL as `PUBLIC_URL`.

## 2. Connect it to the app

Open the app once first, so it creates its tables. Then set the following:

- `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`: the app's own Turso database URL, and a token for it.
- `PUBLIC_URL`: the gateway's URL, without a trailing slash, for example `https://inbox-gateway.example.com`.

Start the gateway and open the app's **Settings**. The badge says "Gateway online", and the connected channels are
listed. If the gateway stops, the app shows it as offline after about a minute. Replies stay queued until it is back.

## 3. Turn on channels

A channel is on when its variables are set. Set only the channels you use.

### Email (Resend)

1. In Resend, verify the domain you send from. In the app's Settings, set the sender name, sending address and
   signature.
2. Set up receiving for an address on a domain you own (Resend → Receiving). Customers write to that address, and
   it is also where their replies to your emails arrive. Use it as the sending address.
3. Create an API key with sending access: `RESEND_API_KEY`.
4. Add a webhook (Resend → Webhooks) to `PUBLIC_URL/webhooks/resend` with these events: `email.received`,
   `email.delivered`, `email.opened`, `email.clicked`, `email.bounced`, `email.complained`, `email.failed` and
   `email.suppressed`. Copy its signing secret (`whsec_…`) into `RESEND_WEBHOOK_SECRET`.

### WhatsApp, Messenger and Instagram (one Meta app)

1. Create a Business app at developers.facebook.com. App settings → Basic → App secret: `META_APP_SECRET`.
2. Make up a verify token: `META_VERIFY_TOKEN`.
3. **WhatsApp**: add the WhatsApp product and a phone number.
   - Copy the phone number's **id** into `WHATSAPP_PHONE_NUMBER_ID`. It is the id, not the number itself.
   - Create a system user token with `whatsapp_business_messaging` in Business settings → System users:
     `WHATSAPP_TOKEN`.
   - In WhatsApp → Configuration, set the callback URL to `PUBLIC_URL/webhooks/meta` with your verify token, and
     subscribe to `messages`.
4. **Messenger**: add the Messenger product and connect the Facebook Page.
   - Generate the Page's access token: `MESSENGER_PAGE_TOKEN`.
   - Use the same callback URL and verify token. Subscribe the Page to `messages`, `message_deliveries` and
     `message_reads`.
5. **Instagram**: link the Instagram professional account to the same Page, and allow "Connected tools" in the
   Instagram app's message settings.
   - Copy the Instagram account's id into `INSTAGRAM_ACCOUNT_ID`.
   - The gateway uses the Page token. Set `INSTAGRAM_PAGE_TOKEN` only if it is a different token.
   - Subscribe the `instagram` object to `messages` at the same callback URL.
6. Until the app passes Meta's App Review (`whatsapp_business_messaging`, `pages_messaging` and
   `instagram_manage_messages`), only people with a role in the Meta app can message it.

WhatsApp, Instagram and Messenger accept a free-form reply only within 24 hours of the customer's last message. The
app shows that window and refuses replies once it has closed.

### Telegram

1. Create a bot with @BotFather and copy its token: `TELEGRAM_BOT_TOKEN`.
2. Make up a secret: `TELEGRAM_WEBHOOK_SECRET`.
3. Register the webhook once:

   ```sh
   curl "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
     -d url=$PUBLIC_URL/webhooks/telegram -d secret_token=$TELEGRAM_WEBHOOK_SECRET
   ```

Only private chats with the bot reach the inbox. Group messages are ignored.

## 4. Turn on the bot

The bot answers without anyone signed in to the app, so it uses the gateway's own key:

- **Claude** (the default): set `ANTHROPIC_API_KEY`. The model is `claude-opus-5-5` unless `BOT_MODEL` says
  otherwise. Server-side fallbacks are on: if the model declines a message, a fallback model tries it in the same call.
  If that also declines, the conversation goes to a person.
- **OpenAI**: set `BOT_PROVIDER=openai`, `OPENAI_API_KEY` and `BOT_MODEL`.

Then, in the app's Settings, turn the bot on for each channel where it should answer, and write the **business
notes**. The bot answers only what the notes cover and hands everything else to a person. `BOT_DEBOUNCE_SECONDS`
(default 4) is how long it waits after a message, so a customer who sends several short messages gets one answer.

## Security

- The gateway holds the channels' tokens and the database token. Keep `.env` out of git, and keep it in the host's
  secret store.
- Every webhook is checked before anything is stored: the Meta signature (HMAC of the body with the app secret), the
  Telegram secret token, and the Resend (Svix) signature, which must be under 5 minutes old.
- File links expire after 5 minutes, and only the app can sign them. The secret is in the app's database
  (`gateway_link_secret`).

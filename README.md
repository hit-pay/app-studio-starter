# App starters for Studio

What an internal app of a HitPay business starts from. The owner says what they need, and an AI agent changes the app in Studio.

| Folder | Holds |
|---|---|
| `app/` | The app that all start from: sign-in, database, files, components. It runs as it is. |
| `templates/<name>/` | Only what a template changes or adds: `daily-checklist`, `ingredient-stock`, `shift-attendance`, `bookings` |
| `orchid/` | The components of `app/`, with their documentation |
| `scripts/assemble.ts` | Puts `app/` and a template together |

`app/AGENTS.md` explains how an app is made. Each template has its own `AGENTS.md`, which is added to it.

## Work on a template

```bash
bun scripts/assemble.ts daily-checklist /tmp/checklist    # app/ with the template over it
cd /tmp/checklist && bun install && bun run build
PORT=3999 bun run start                                    # http://localhost:3999, with an invented business
```

## Release

```bash
bun scripts/assemble.ts release                            # releases/<name>.tgz and releases/index.json
gh release create v2.0.0 releases/*.tgz --title v2.0.0
```

Studio names a release with the SHA-256 of each file, so a file that was changed is not used.

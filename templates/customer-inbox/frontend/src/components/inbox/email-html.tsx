import { useState } from 'react'

import { Button } from '@ui/button'

// An email's own HTML, in a sandboxed frame: no scripts run, links open in a new tab, and remote images load only
// when someone asks, because they tell the sender the email was opened.

function document(html: string, images: boolean): string {
  const policy = `default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data: cid:${images ? ' https: http:' : ''}`
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><base target="_blank"><style>body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:14px;line-height:1.5;color:#111;word-wrap:break-word}img{max-width:100%;height:auto}${images ? '' : 'img[src^="http" i]{display:none}'}</style></head><body>${html}</body></html>`
}

export function EmailHtml({ html }: { html: string }) {
  const [images, setImages] = useState(false)
  const [height, setHeight] = useState(160)
  const hasRemoteImages = /<img[^>]+src=["']?https?:/i.test(html)

  return (
    <div className="flex flex-col gap-2">
      {hasRemoteImages && !images ? (
        <div className="flex items-center justify-between gap-3 rounded-lg bg-oc-muted px-3 py-2 text-xs text-oc-muted-foreground">
          <span>Images from the sender are hidden, so they cannot tell the email was opened.</span>
          <Button variant="outline" size="xs" onClick={() => setImages(true)}>
            Show images
          </Button>
        </div>
      ) : null}
      <iframe
        key={images ? 'images' : 'plain'}
        title="Email"
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        srcDoc={document(html, images)}
        className="w-full rounded-lg border-0 bg-white"
        style={{ height }}
        onLoad={(event) => {
          const body = event.currentTarget.contentDocument?.body
          if (body) setHeight(Math.min(Math.max(body.scrollHeight + 16, 80), 1600))
        }}
      />
    </div>
  )
}

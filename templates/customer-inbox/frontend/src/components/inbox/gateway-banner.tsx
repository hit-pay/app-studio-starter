import { Link } from '@tanstack/react-router'
import { WarningRegular } from '@mingcute/react/core-regular'

import { timeAgo, useIsManager, useSettings } from '@/lib/inbox'
import { Banner, BannerAction, BannerDescription, BannerTitle } from '@ui/banner'
import { buttonVariants } from '@ui/button'

/**
 * What the inbox needs before it works: the gateway, our service that receives messages and sends replies, running;
 * and a sending address for email.
 */
export function GatewayBanner() {
  const manager = useIsManager()
  const settings = useSettings()
  const data = settings.data
  if (!data) return null

  const { gateway } = data
  const noSender = gateway.channels.includes('email') && !data.settings.fromAddress
  return (
    <>
      {!gateway.online ? (
        <Banner variant="warning">
          <WarningRegular />
          <BannerTitle>{gateway.seenAt ? 'The message service is offline' : 'The message service is not connected yet'}</BannerTitle>
          <BannerDescription>
            {gateway.seenAt
              ? `It was last seen ${timeAgo(gateway.seenAt)}. New messages wait at each channel, and replies stay queued until it is back.`
              : 'Messages arrive and replies go out through the gateway, a small service set up next to this app. Until it runs, the inbox stays empty and replies stay queued.'}
          </BannerDescription>
        </Banner>
      ) : null}
      {noSender ? (
        <Banner variant="warning">
          <WarningRegular />
          <BannerTitle>No sending address for email</BannerTitle>
          <BannerDescription>{manager ? 'Choose the address email replies and campaigns are sent from.' : 'A manager needs to choose the address emails are sent from.'}</BannerDescription>
          {manager ? (
            <BannerAction>
              <Link to="/settings" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                Open settings
              </Link>
            </BannerAction>
          ) : null}
        </Banner>
      ) : null}
    </>
  )
}

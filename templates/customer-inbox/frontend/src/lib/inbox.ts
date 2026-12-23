import { useQuery } from '@tanstack/react-query'
import type { Channel, MessageStatus } from 'backend'

import { call } from '@/lib/api'
import { useCurrentUser } from '@/lib/current-user'

/** Held by the roles that send campaigns, manage contacts and change settings; the backend enforces the same permission. */
const MANAGE = 'commerce:manage'

export function useIsManager(): boolean {
  const { data } = useCurrentUser()
  return data?.role?.permissions.includes(MANAGE) ?? false
}

/** The app's settings, the gateway's state, and which integrations the owner allowed. */
export function useSettings() {
  return useQuery({ queryKey: ['settings'], queryFn: () => call('GET', '/api/settings'), refetchInterval: 60_000 })
}

export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
}

/** "14:05" today, "Mon 14:05" this week, "3 Dec" this year, "3 Dec 2025" before. */
export function shortTime(iso: string): string {
  const date = new Date(iso)
  const now = new Date()
  const days = (now.getTime() - date.getTime()) / 86_400_000
  if (date.toDateString() === now.toDateString()) return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(date)
  if (days < 6) return new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(date)
  if (date.getFullYear() === now.getFullYear()) return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(date)
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(date)
}

export function timeAgo(iso: string): string {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return formatDateTime(iso)
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString()} ${count === 1 ? one : many}`
}

export function percent(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—'
}

type Tone = 'blue' | 'green' | 'orange' | 'red' | 'grey' | 'purple'

export const STATUS_LABEL: Record<MessageStatus, { label: string; tone: Tone }> = {
  received: { label: 'Received', tone: 'grey' },
  queued: { label: 'Sending…', tone: 'grey' },
  sending: { label: 'Sending…', tone: 'grey' },
  sent: { label: 'Sent', tone: 'grey' },
  delivered: { label: 'Delivered', tone: 'green' },
  read: { label: 'Read', tone: 'blue' },
  failed: { label: 'Failed', tone: 'red' },
}

export const CHANNEL_LABEL: Record<Channel, string> = {
  email: 'Email',
  whatsapp: 'WhatsApp',
  telegram: 'Telegram',
  instagram: 'Instagram',
  messenger: 'Messenger',
}

export const CHANNELS = Object.keys(CHANNEL_LABEL) as Channel[]

export const CHANNEL_TONE: Record<Channel, Tone | 'tosca'> = {
  email: 'grey',
  whatsapp: 'green',
  telegram: 'blue',
  instagram: 'purple',
  messenger: 'tosca',
}

/** "Reply window closes in 3 h" for WhatsApp, Instagram and Messenger, or null when there is no limit. */
export function windowLabel(endsAt: string | null): { open: boolean; label: string } | null {
  if (!endsAt) return null
  const minutes = Math.round((Date.parse(endsAt) - Date.now()) / 60_000)
  if (minutes <= 0) return { open: false, label: 'The 24-hour reply window closed. You can reply when the customer writes again.' }
  if (minutes < 60) return { open: true, label: `Reply window closes in ${minutes} min` }
  return { open: true, label: `Reply window closes in ${Math.round(minutes / 60)} h` }
}

export function formatSize(bytes: number | null): string {
  if (bytes == null) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

import type { MovementKind, StockStatus } from 'backend'

import { useCurrentUser } from '@/lib/current-user'

/** Held by the roles that manage ingredients, recipes and settings; the backend enforces the same permission. */
const MANAGE = 'commerce:manage'

/** The units an ingredient can be kept in; the backend accepts the same list. */
export const UNITS = ['g', 'kg', 'ml', 'l', 'pcs', 'pack', 'bottle', 'can', 'box', 'tray'] as const

export const KIND_LABEL: Record<MovementKind, string> = {
  sale: 'Sold',
  sale_reversed: 'Sale canceled',
  received: 'Received',
  waste: 'Wasted',
  count: 'Count correction',
}

export const STATUS_LABEL: Record<StockStatus, string> = { ok: 'In stock', low: 'Low', out: 'Out of stock' }

export const WASTE_REASONS = ['Expired', 'Spoiled', 'Damaged', 'Kitchen mistake', 'Staff meal', 'Other'] as const

export function useIsManager(): boolean {
  const { data } = useCurrentUser()
  return data?.role?.permissions.includes(MANAGE) ?? false
}

/** `YYYY-MM-DD` of a local date. */
export function dayString(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function today(): string {
  return dayString(new Date())
}

/** The local date of a `YYYY-MM-DD` day. */
export function fromDay(day: string): Date {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  return new Date(year, month - 1, date)
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

/** Whole days from today to `day`: 0 today, negative once it has passed. */
export function daysUntil(day: string): number {
  return Math.round((fromDay(day).getTime() - fromDay(today()).getTime()) / 86_400_000)
}

export function formatDay(day: string): string {
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(fromDay(day))
}

export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
}

/** "Expires today", "Expires in 3 days", "Expired 2 days ago". */
export function expiryLabel(day: string): string {
  const days = daysUntil(day)
  if (days === 0) return 'Expires today'
  if (days === 1) return 'Expires tomorrow'
  if (days > 1) return `Expires in ${days} days`
  return days === -1 ? 'Expired yesterday' : `Expired ${-days} days ago`
}

export function timeAgo(iso: string): string {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return formatDateTime(iso)
}

/** A quantity in its unit, at most three decimals: "1.25 kg", "12 pcs". */
export function formatQuantity(quantity: number, unit: string): string {
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format(quantity)} ${unit}`
}

/** A signed change: "+2 kg", "−350 g". */
export function formatChange(quantity: number, unit: string): string {
  const sign = quantity > 0 ? '+' : quantity < 0 ? '−' : ''
  return `${sign}${formatQuantity(Math.abs(quantity), unit)}`
}

/** A number typed by a person, or null when it is not one. Accepts a comma as the decimal mark. */
export function parseQuantity(value: string): number | null {
  const cleaned = value.trim().replace(',', '.')
  if (cleaned === '') return null
  const number = Number(cleaned)
  return Number.isFinite(number) ? number : null
}

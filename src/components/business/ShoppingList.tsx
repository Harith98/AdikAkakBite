'use client'

import { useState, type FormEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import clsx from '@/lib/clsx'
import { SectionLabel } from '@/components/ui/SectionLabel'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { useConfirm, useToast } from '@/components/ui/Feedback'
import { successFeedback } from '@/lib/haptics'
import { shoppingListMessage, type ExtraShoppingItem, type ShoppingItem } from '@/lib/inventory-ui'
import { addShoppingItem, clearShoppingList, removeShoppingItem } from '@/app/(app)/business/inventory/actions'

const input = 'h-11 w-full rounded-card border border-ink/15 bg-base px-3 text-sm outline-none focus:border-raspberry'

export interface LowShoppingItem extends ShoppingItem {
  id: string
  emoji: string
  outOfStock: boolean
  /** Suggested amount to buy, e.g. "Buy 2 kg", or '' when none. */
  buyLabel: string
  leftLabel: string
}

export interface ExtraItem extends ExtraShoppingItem {
  id: string
}

interface Props {
  low: LowShoppingItem[]
  extras: ExtraItem[]
  shopName: string
  /** Inventory item names, suggested while typing. */
  suggestions: string[]
  /** False until the database update that adds the shopping list has been run. */
  available: boolean
}

/**
 * What to buy: everything at or under its reorder level (automatic), plus
 * anything added by hand. Shared by the team; sent as one WhatsApp message.
 */
export function ShoppingList({ low, extras: initialExtras, shopName, suggestions, available }: Props) {
  const router = useRouter()
  const toast = useToast()
  const confirm = useConfirm()
  const [extras, setExtras] = useState<ExtraItem[]>(initialExtras)
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  const [adding, setAdding] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const text = shoppingListMessage(low, shopName, extras)
  const empty = low.length === 0 && extras.length === 0

  async function add(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!name.trim()) {
      setError('Write what to buy.')
      return
    }
    setAdding(true)
    const result = await addShoppingItem(name, amount).catch(() => ({ error: 'Could not save. Check your connection.', item: undefined }))
    setAdding(false)
    if (result.error || !result.item) {
      setError(result.error ?? 'Could not save.')
      return
    }
    successFeedback()
    setExtras((prev) => [...prev, result.item!])
    setName('')
    setAmount('')
    document.getElementById('shopping-name')?.focus()
    router.refresh()
  }

  async function remove(item: ExtraItem) {
    setError(null)
    const before = extras
    setExtras((prev) => prev.filter((x) => x.id !== item.id))
    const result = await removeShoppingItem(item.id).catch(() => ({ error: 'Could not save. Check your connection.' }))
    if (result.error) {
      setExtras(before)
      setError(result.error)
      return
    }
    router.refresh()
  }

  async function clearAll() {
    const ok = await confirm({
      title: 'Clear the things you added?',
      message: 'For after shopping. Low-stock items stay on the list until you log the purchase.',
      confirmLabel: 'Clear',
    })
    if (!ok) return
    const before = extras
    setExtras([])
    const result = await clearShoppingList().catch(() => ({ error: 'Could not save. Check your connection.' }))
    if (result.error) {
      setExtras(before)
      setError(result.error)
      return
    }
    toast('List cleared')
    router.refresh()
  }

  return (
    <Card className={clsx(low.length > 0 && '!border-clay/30 !bg-clay-soft/40')}>
      <div className="flex items-baseline justify-between gap-3">
        <SectionLabel icon="🛒">Shopping list</SectionLabel>
        {low.length > 0 && <span className="text-xs text-ink-muted">low stock: enough for ~2× reorder level</span>}
      </div>

      {empty && <p className="mt-2 text-sm text-ink-muted">Nothing is low. Add anything else you need to buy.</p>}

      {(low.length > 0 || extras.length > 0) && (
        <ul className="mt-3 flex flex-col divide-y divide-clay/10">
          {low.map((i) => (
            <li key={i.id}>
              <Link href={`/business/inventory/${i.id}`} className="flex items-center gap-3 py-2">
                <span aria-hidden="true" className="text-xl">
                  {i.emoji}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink">{i.name}</span>
                  <span className={clsx('block text-xs', i.outOfStock ? 'font-medium text-clay-dark' : 'text-ink-muted')}>{i.leftLabel}</span>
                </span>
                {i.buyLabel && (
                  <span className="shrink-0 rounded-pill bg-white px-2.5 py-1 text-xs font-semibold text-clay-dark shadow-card">{i.buyLabel}</span>
                )}
              </Link>
            </li>
          ))}
          {extras.map((x) => (
            <li key={x.id} className="flex items-center gap-3 py-2">
              <span aria-hidden="true" className="text-xl">
                📝
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-ink">{x.name}</span>
                <span className="block text-xs text-ink-muted">Added by hand</span>
              </span>
              {x.amount && (
                <span className="shrink-0 rounded-pill bg-white px-2.5 py-1 text-xs font-semibold text-ink shadow-card">{x.amount}</span>
              )}
              <button
                type="button"
                onClick={() => remove(x)}
                aria-label={`Remove ${x.name} from the list`}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-pill text-ink-muted hover:bg-base-soft"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}

      {available ? (
        formOpen ? (
          <form onSubmit={add} className="mt-3 flex flex-col gap-2">
            <div className="flex gap-2">
              <input
                id="shopping-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                list="shopping-suggestions"
                maxLength={100}
                placeholder="What to buy, e.g. Candles"
                aria-label="What to buy"
                autoFocus
                className={clsx(input, 'flex-[2]')}
              />
              <input
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                maxLength={40}
                placeholder="How much"
                aria-label="How much (optional)"
                className={clsx(input, 'flex-1')}
              />
            </div>
            <datalist id="shopping-suggestions">
              {suggestions.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
            <div className="flex gap-2">
              <Button type="submit" loading={adding} className="flex-1">
                Add to list
              </Button>
              <Button type="button" variant="ghost" onClick={() => setFormOpen(false)}>
                Done
              </Button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setFormOpen(true)}
            className="mt-3 flex h-11 w-full items-center justify-center rounded-pill border border-dashed border-raspberry/40 text-sm font-medium text-raspberry-dark"
          >
            + Add something to buy
          </button>
        )
      ) : (
        <p className="mt-3 text-xs text-ink-muted">
          To add your own items here, run the latest database update (supabase/updates/2027-01-01_recipe_layers_shopping_list.sql).
        </p>
      )}

      {error && (
        <p role="alert" className="mt-2 text-sm text-clay-dark">
          {error}
        </p>
      )}

      {!empty && (
        <>
          <a
            href={`https://wa.me/?text=${encodeURIComponent(text)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-pill bg-[#25D366] text-sm font-semibold text-white shadow-card transition-transform active:scale-[0.98]"
          >
            Send list on WhatsApp
          </a>
          {extras.length > 0 && (
            <button type="button" onClick={clearAll} className="mt-2 w-full text-center text-xs font-medium text-ink-muted underline-offset-2 hover:underline">
              Bought everything? Clear the added items
            </button>
          )}
        </>
      )}
    </Card>
  )
}

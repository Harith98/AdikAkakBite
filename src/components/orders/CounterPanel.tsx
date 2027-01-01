'use client'

import { useMemo, useState } from 'react'
import { productLabel, productLabelInline } from '@/lib/product-label'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import clsx from '@/lib/clsx'
import { formatMoney } from '@/lib/constants'
import { cartTotal, cashChange, quickCashAmounts } from '@/lib/calc/cashier'
import { PAYMENT_METHOD_LABELS } from '@/lib/receipts'
import { formatDateShort, formatTime12 } from '@/lib/time'
import { errorFeedback, successFeedback } from '@/lib/haptics'
import type { OrderStatus, PaymentMethod } from '@/lib/supabase/database.types'
import { collectPickupOrder, completeWalkInSale } from '@/app/(app)/orders/counter/actions'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/EmptyState'

export interface CounterProduct {
  id: string
  name: string
  category: string | null
  price: number
  /** null = not tracked (made to order). */
  readyStock: number | null
  imageUrl: string | null
}

export interface CounterOrder {
  id: string
  customerName: string | null
  customerPhone: string | null
  requiredDate: string | null
  requiredTime: string | null
  status: OrderStatus
  items: { name: string; quantity: number }[]
  total: number
  paid: number
  balance: number
  paymentMethod: PaymentMethod | null
  overdue: boolean
}

interface Props {
  products: CounterProduct[]
  pickups: CounterOrder[]
  /** Active orders due after today (not listed here). */
  laterCount: number
  currency: string
  initialTab: 'walkin' | 'pickup'
}

/** The methods that make sense at a counter, most common first. */
const COUNTER_METHODS: PaymentMethod[] = ['cash', 'duitnow_qr', 'bank_transfer', 'ewallet', 'card']
const METHOD_ICON: Partial<Record<PaymentMethod, string>> = { cash: '💵', duitnow_qr: '📱', bank_transfer: '🏦', ewallet: '👛', card: '💳' }

const toNumber = (v: string) => Number(v.replace(',', '.'))

interface Done {
  orderId: string
  total: number
  method: PaymentMethod | null
  received: number | null
  label: string
}

export function CounterPanel({ products, pickups, laterCount, currency, initialTab }: Props) {
  const [tab, setTab] = useState<'walkin' | 'pickup'>(initialTab)
  const [done, setDone] = useState<Done | null>(null)
  const money = (n: number) => formatMoney(n, currency)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-1 rounded-pill bg-base-card p-1 shadow-card" role="tablist" aria-label="Counter">
        {(
          [
            ['walkin', '🛍️ Walk-in'],
            ['pickup', `📦 Pickup${pickups.length > 0 ? ` (${pickups.length})` : ''}`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => {
              setTab(key)
              setDone(null)
            }}
            className={clsx('h-11 flex-1 rounded-pill text-sm font-semibold transition-colors', tab === key ? 'bg-raspberry text-white' : 'text-ink-muted')}
          >
            {label}
          </button>
        ))}
      </div>

      {done ? (
        <DoneCard done={done} money={money} onNext={() => setDone(null)} />
      ) : tab === 'walkin' ? (
        <WalkIn products={products} money={money} onDone={setDone} />
      ) : (
        <Pickups pickups={pickups} laterCount={laterCount} money={money} onDone={setDone} />
      )}
    </div>
  )
}

// ---------------------------------------------------------------- walk-in

function WalkIn({ products, money, onDone }: { products: CounterProduct[]; money: (n: number) => string; onDone: (d: Done) => void }) {
  const router = useRouter()
  const [cart, setCart] = useState<Map<string, number>>(new Map())
  const [step, setStep] = useState<'pick' | 'pay'>('pick')
  const [query, setQuery] = useState('')
  const [method, setMethod] = useState<PaymentMethod>('cash')
  const [received, setReceived] = useState('')
  const [showCustomer, setShowCustomer] = useState(false)
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products])
  const lines = Array.from(cart.entries())
    .map(([id, quantity]) => ({ product: byId.get(id), quantity }))
    .filter((l): l is { product: CounterProduct; quantity: number } => Boolean(l.product))
  const total = cartTotal(lines.map((l) => ({ productId: l.product.id, quantity: l.quantity, unitPrice: l.product.price })))
  const count = lines.reduce((sum, l) => sum + l.quantity, 0)

  const q = query.trim().toLowerCase()
  const shown = q ? products.filter((p) => p.name.toLowerCase().includes(q) || (p.category ?? '').toLowerCase().includes(q)) : products

  const change = (id: string, delta: number) =>
    setCart((prev) => {
      const next = new Map(prev)
      const quantity = Math.min(999, (next.get(id) ?? 0) + delta)
      if (quantity <= 0) next.delete(id)
      else next.set(id, quantity)
      return next
    })

  async function complete() {
    setError(null)
    const cash = toNumber(received)
    if (method === 'cash' && received.trim() && cashChange(total, cash).short > 0) {
      setError(`That's ${money(cashChange(total, cash).short)} short.`)
      errorFeedback()
      return
    }
    setBusy(true)
    const result = await completeWalkInSale({
      lines: lines.map((l) => ({ productId: l.product.id, quantity: l.quantity })),
      paymentMethod: method,
      customerName: showCustomer ? customerName : '',
      customerPhone: showCustomer ? customerPhone : '',
    }).catch(() => ({ error: 'Could not save. Check your connection.' }) as { error: string; orderId?: string; total?: number })
    setBusy(false)
    if (result.error || !result.orderId) {
      setError(result.error ?? 'Could not save.')
      errorFeedback()
      return
    }
    successFeedback()
    onDone({
      orderId: result.orderId,
      total: result.total ?? total,
      method,
      received: method === 'cash' && received.trim() ? cash : null,
      label: `${count} item${count === 1 ? '' : 's'}`,
    })
    setCart(new Map())
    setReceived('')
    setCustomerName('')
    setCustomerPhone('')
    setShowCustomer(false)
    setStep('pick')
    router.refresh()
  }

  if (products.length === 0) {
    return (
      <Card>
        <EmptyState emoji="🧁" title="No products yet" text="Add your products first, then sell them here." action={{ href: '/business/products/new', label: 'Add a product' }} />
      </Card>
    )
  }

  if (step === 'pay' && lines.length > 0) {
    return (
      <div className="flex flex-col gap-4 md:mx-auto md:w-full md:max-w-xl">
        <Card>
          <div className="flex items-center justify-between">
            <p className="font-display text-lg text-ink">🛒 This sale</p>
            <button type="button" onClick={() => setStep('pick')} className="text-sm font-medium text-raspberry-dark">
              + Add more
            </button>
          </div>
          <ul className="mt-2 divide-y divide-ink/5">
            {lines.map((l) => (
              <li key={l.product.id} className="flex items-center gap-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink">{productLabelInline(l.product)}</span>
                  <span className="block text-xs text-ink-muted">{money(l.product.price)} each</span>
                </span>
                <Stepper quantity={l.quantity} name={l.product.name} onChange={(d) => change(l.product.id, d)} />
                <span className="w-20 shrink-0 text-right text-sm font-semibold text-ink">{money(l.quantity * l.product.price)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex items-baseline justify-between border-t border-ink/10 pt-3">
            <span className="text-sm text-ink-muted">Total</span>
            <span className="font-display text-3xl text-ink">{money(total)}</span>
          </div>
        </Card>

        <Card>
          <PaymentBox due={total} method={method} setMethod={setMethod} received={received} setReceived={setReceived} money={money} />

          <div className="mt-4">
            {showCustomer ? (
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  maxLength={100}
                  placeholder="Customer name"
                  aria-label="Customer name"
                  className="h-11 rounded-card border border-ink/15 bg-base px-3 text-sm outline-none focus:border-raspberry"
                />
                <input
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  maxLength={30}
                  inputMode="tel"
                  placeholder="Phone (optional)"
                  aria-label="Customer phone"
                  className="h-11 rounded-card border border-ink/15 bg-base px-3 text-sm outline-none focus:border-raspberry"
                />
              </div>
            ) : (
              <button type="button" onClick={() => setShowCustomer(true)} className="text-sm font-medium text-raspberry-dark">
                + Add customer name (optional)
              </button>
            )}
          </div>

          {error && (
            <p role="alert" className="mt-3 text-sm text-clay-dark">
              {error}
            </p>
          )}
          <Button type="button" size="lg" haptic loading={busy} onClick={complete} className="mt-4 w-full">
            {busy ? 'Saving…' : `Complete sale · ${money(total)}`}
          </Button>
        </Card>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      {products.length > 8 && (
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search products"
          aria-label="Search products"
          className="h-11 w-full rounded-pill border border-ink/10 bg-base-card px-4 text-sm shadow-card outline-none focus:border-raspberry"
        />
      )}

      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {shown.map((p) => {
          const inCart = cart.get(p.id) ?? 0
          const tracked = p.readyStock !== null
          const left = tracked ? p.readyStock! - inCart : null
          return (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => change(p.id, 1)}
                aria-label={`Add ${productLabelInline(p)}, ${money(p.price)}${inCart ? `, ${inCart} in sale` : ''}`}
                className={clsx(
                  'relative flex h-full w-full flex-col overflow-hidden rounded-card border bg-base-card text-left shadow-card transition-transform active:scale-[0.97]',
                  inCart ? 'border-raspberry ring-2 ring-raspberry/30' : 'border-raspberry/15',
                  tracked && p.readyStock! <= 0 && !inCart && 'opacity-60'
                )}
              >
                <span className="flex aspect-[4/3] w-full items-center justify-center bg-base-soft text-4xl">
                  {p.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
                  ) : (
                    <span aria-hidden="true">🧁</span>
                  )}
                </span>
                <span className="flex flex-1 flex-col gap-1 p-2.5">
                  <span className="line-clamp-2 text-sm font-semibold leading-tight text-ink">{productLabel(p).title}</span>
                  {productLabel(p).subtitle && <span className="line-clamp-1 text-xs text-ink-muted">{productLabel(p).subtitle}</span>}
                  <span className="mt-auto flex items-center justify-between gap-1">
                    <span className="text-sm font-semibold text-ink">{money(p.price)}</span>
                    <span
                      className={clsx(
                        'rounded-pill px-1.5 py-0.5 text-[10px] font-semibold',
                        !tracked ? 'bg-ink/5 text-ink-muted' : left! > 0 ? 'bg-sage-soft text-sage-dark' : 'bg-clay-soft text-clay-dark'
                      )}
                    >
                      {!tracked ? 'To order' : left! > 0 ? `${left} left` : left === 0 ? 'Last one' : 'Over stock'}
                    </span>
                  </span>
                </span>
                {inCart > 0 && (
                  <span className="absolute right-2 top-2 flex h-7 min-w-[1.75rem] items-center justify-center rounded-pill bg-raspberry px-2 text-sm font-bold text-white shadow-card">
                    {inCart}
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ul>
      {shown.length === 0 && <p className="text-center text-sm text-ink-muted">Nothing matches “{query}”.</p>}

      {lines.length > 0 && (
        <div className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] z-30 md:bottom-4">
          <div className="flex items-center gap-3 rounded-card bg-ink p-3 text-white shadow-card">
            <button type="button" onClick={() => setCart(new Map())} className="rounded-pill px-2 text-xs text-white/70 underline-offset-2 hover:underline">
              Clear
            </button>
            <span className="min-w-0 flex-1">
              <span className="block text-xs text-white/70">
                {count} item{count === 1 ? '' : 's'}
              </span>
              <span className="block font-display text-xl leading-tight">{money(total)}</span>
            </span>
            <Button type="button" haptic onClick={() => setStep('pay')} className="!bg-raspberry px-6">
              Pay →
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- pickups

function Pickups({
  pickups,
  laterCount,
  money,
  onDone,
}: {
  pickups: CounterOrder[]
  laterCount: number
  money: (n: number) => string
  onDone: (d: Done) => void
}) {
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<CounterOrder | null>(null)
  const [method, setMethod] = useState<PaymentMethod>('cash')
  const [received, setReceived] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const q = query.trim().toLowerCase()
  const digits = q.replace(/\D/g, '')
  const shown = q
    ? pickups.filter(
        (o) =>
          (o.customerName ?? '').toLowerCase().includes(q) ||
          (digits.length >= 3 && (o.customerPhone ?? '').replace(/\D/g, '').includes(digits)) ||
          o.items.some((i) => i.name.toLowerCase().includes(q))
      )
    : pickups

  function open(order: CounterOrder) {
    setSelected(order)
    setMethod(order.paymentMethod && COUNTER_METHODS.includes(order.paymentMethod) ? order.paymentMethod : 'cash')
    setReceived('')
    setError(null)
  }

  async function collect() {
    if (!selected) return
    setError(null)
    const cash = toNumber(received)
    if (selected.balance > 0 && method === 'cash' && received.trim() && cashChange(selected.balance, cash).short > 0) {
      setError(`That's ${money(cashChange(selected.balance, cash).short)} short.`)
      errorFeedback()
      return
    }
    setBusy(true)
    const result = await collectPickupOrder(selected.id, selected.balance > 0 ? method : null).catch(
      () => ({ error: 'Could not save. Check your connection.' }) as { error: string }
    )
    setBusy(false)
    if (result.error) {
      setError(result.error)
      errorFeedback()
      return
    }
    successFeedback()
    onDone({
      orderId: selected.id,
      total: selected.balance,
      method: selected.balance > 0 ? method : null,
      received: selected.balance > 0 && method === 'cash' && received.trim() ? cash : null,
      label: selected.customerName ? `${selected.customerName}'s order` : 'Order',
    })
    setSelected(null)
    router.refresh()
  }

  if (selected) {
    return (
      <div className="flex flex-col gap-4 md:mx-auto md:w-full md:max-w-xl">
        <Card>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate font-display text-xl text-ink">{selected.customerName ?? 'No name'}</p>
              <p className="text-xs text-ink-muted">{whenLabel(selected)}</p>
            </div>
            <button type="button" onClick={() => setSelected(null)} className="shrink-0 text-sm font-medium text-raspberry-dark">
              ‹ Back
            </button>
          </div>
          <ul className="mt-3 flex flex-col gap-1 text-sm text-ink">
            {selected.items.map((i, n) => (
              <li key={n}>
                {i.quantity} × {i.name}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-col gap-1 border-t border-ink/10 pt-3 text-sm">
            <div className="flex justify-between text-ink-muted">
              <span>Total</span>
              <span>{money(selected.total)}</span>
            </div>
            <div className="flex justify-between text-ink-muted">
              <span>Paid already</span>
              <span>{money(selected.paid)}</span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="font-medium text-ink">To pay now</span>
              <span className={clsx('font-display text-3xl', selected.balance > 0 ? 'text-ink' : 'text-sage-dark')}>
                {selected.balance > 0 ? money(selected.balance) : 'Paid ✓'}
              </span>
            </div>
          </div>
        </Card>

        <Card>
          {selected.balance > 0 ? (
            <PaymentBox due={selected.balance} method={method} setMethod={setMethod} received={received} setReceived={setReceived} money={money} />
          ) : (
            <p className="text-sm text-ink-muted">Fully paid. Hand it over and mark it collected.</p>
          )}
          {error && (
            <p role="alert" className="mt-3 text-sm text-clay-dark">
              {error}
            </p>
          )}
          <Button type="button" size="lg" haptic loading={busy} onClick={collect} className="mt-4 w-full">
            {busy ? 'Saving…' : selected.balance > 0 ? `Paid ${money(selected.balance)} · Collected` : 'Mark collected'}
          </Button>
          <Link href={`/orders/${selected.id}`} className="mt-2 block text-center text-xs font-medium text-ink-muted underline-offset-2 hover:underline">
            Open the full order
          </Link>
        </Card>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      {pickups.length > 4 && (
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name, phone or item"
          aria-label="Search pickups"
          className="h-11 w-full rounded-pill border border-ink/10 bg-base-card px-4 text-sm shadow-card outline-none focus:border-raspberry"
        />
      )}
      {pickups.length === 0 ? (
        <Card>
          <EmptyState compact emoji="📦" title="No pickups today" text="Orders due today, overdue or marked ready show up here." />
        </Card>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {shown.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                onClick={() => open(o)}
                className={clsx(
                  'flex w-full flex-col gap-2 rounded-card border bg-base-card p-4 text-left shadow-card transition-transform active:scale-[0.99]',
                  o.overdue ? 'border-clay/40' : o.status === 'ready' ? 'border-sage/50' : 'border-raspberry/15'
                )}
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0">
                    <span className="block truncate font-display text-lg leading-tight text-ink">{o.customerName ?? 'No name'}</span>
                    <span className={clsx('block text-xs', o.overdue ? 'font-medium text-clay-dark' : 'text-ink-muted')}>{whenLabel(o)}</span>
                  </span>
                  <span
                    className={clsx(
                      'shrink-0 rounded-pill px-2.5 py-1 text-xs font-semibold',
                      o.balance > 0 ? 'bg-amber-soft text-amber-dark' : 'bg-sage-soft text-sage-dark'
                    )}
                  >
                    {o.balance > 0 ? `Due ${money(o.balance)}` : 'Paid'}
                  </span>
                </span>
                <span className="line-clamp-2 text-sm text-ink-muted">{o.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {q && shown.length === 0 && <p className="text-center text-sm text-ink-muted">No pickup matches “{query}”.</p>}
      {laterCount > 0 && (
        <Link href="/orders" className="text-center text-sm font-medium text-raspberry-dark">
          {laterCount} more order{laterCount === 1 ? '' : 's'} due later →
        </Link>
      )}
    </div>
  )
}

function whenLabel(o: CounterOrder): string {
  const status = o.status === 'ready' ? ' · Ready' : ''
  if (!o.requiredDate) return `No date${status}`
  const time = o.requiredTime ? `, ${formatTime12(o.requiredTime)}` : ''
  return `${o.overdue ? 'Overdue · ' : ''}${formatDateShort(o.requiredDate)}${time}${status}`
}

// ---------------------------------------------------------------- shared

function Stepper({ quantity, name, onChange }: { quantity: number; name: string; onChange: (delta: number) => void }) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      <button
        type="button"
        onClick={() => onChange(-1)}
        aria-label={`One less ${name}`}
        className="flex h-9 w-9 items-center justify-center rounded-pill bg-base-soft text-lg font-semibold text-ink"
      >
        −
      </button>
      <span className="w-7 text-center text-sm font-semibold text-ink">{quantity}</span>
      <button
        type="button"
        onClick={() => onChange(1)}
        aria-label={`One more ${name}`}
        className="flex h-9 w-9 items-center justify-center rounded-pill bg-base-soft text-lg font-semibold text-ink"
      >
        +
      </button>
    </span>
  )
}

/** How they pay, and for cash: what they handed over and the change to give. */
function PaymentBox({
  due,
  method,
  setMethod,
  received,
  setReceived,
  money,
}: {
  due: number
  method: PaymentMethod
  setMethod: (m: PaymentMethod) => void
  received: string
  setReceived: (v: string) => void
  money: (n: number) => string
}) {
  const cash = toNumber(received)
  const { change, short } = cashChange(due, cash)
  const hasAmount = received.trim() !== '' && Number.isFinite(cash)

  return (
    <div>
      <p className="text-sm font-medium text-ink">How are they paying?</p>
      <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-5">
        {COUNTER_METHODS.map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMethod(m)}
            aria-pressed={method === m}
            className={clsx(
              'flex h-14 flex-col items-center justify-center gap-0.5 rounded-card border text-xs font-medium',
              method === m ? 'border-raspberry bg-raspberry text-white' : 'border-ink/10 bg-base-soft text-ink'
            )}
          >
            <span aria-hidden="true" className="text-base">
              {METHOD_ICON[m]}
            </span>
            {PAYMENT_METHOD_LABELS[m]}
          </button>
        ))}
      </div>

      {method === 'cash' && (
        <div className="mt-4 rounded-card bg-base-soft p-3">
          <label className="flex items-center gap-2 text-sm text-ink">
            <span className="shrink-0 font-medium">Cash received</span>
            <input
              value={received}
              onChange={(e) => setReceived(e.target.value)}
              inputMode="decimal"
              placeholder={due.toFixed(2)}
              aria-label="Cash received"
              className="h-11 w-full rounded-card border border-ink/15 bg-base-card px-3 text-right text-lg font-semibold outline-none focus:border-raspberry"
            />
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            {quickCashAmounts(due).map((amount, i) => (
              <button
                key={amount}
                type="button"
                onClick={() => setReceived(amount.toFixed(2))}
                className={clsx(
                  'h-9 rounded-pill px-3 text-sm font-semibold shadow-card',
                  hasAmount && Math.abs(cash - amount) < 0.005 ? 'bg-raspberry text-white' : 'bg-base-card text-ink'
                )}
              >
                {i === 0 ? 'Exact' : money(amount)}
              </button>
            ))}
          </div>
          {hasAmount && (
            <div
              role="status"
              className={clsx('mt-3 flex items-baseline justify-between rounded-card p-3', short > 0 ? 'bg-clay-soft text-clay-dark' : 'bg-sage-soft text-sage-dark')}
            >
              <span className="text-sm font-medium">{short > 0 ? 'Still short' : 'Change to give'}</span>
              <span className="font-display text-3xl">{money(short > 0 ? short : change)}</span>
            </div>
          )}
        </div>
      )}
      {method !== 'cash' && (
        <p className="mt-3 text-xs text-ink-muted">Check the {PAYMENT_METHOD_LABELS[method]} payment of {money(due)} has come in before completing.</p>
      )}
    </div>
  )
}

function DoneCard({ done, money, onNext }: { done: Done; money: (n: number) => string; onNext: () => void }) {
  const change = done.received !== null ? cashChange(done.total, done.received).change : null
  return (
    <Card className="flex flex-col items-center gap-3 py-8 text-center md:mx-auto md:w-full md:max-w-xl">
      <span aria-hidden="true" className="flex h-16 w-16 items-center justify-center rounded-pill bg-sage-soft text-3xl">
        ✅
      </span>
      <p className="font-display text-2xl text-ink">Done</p>
      <p className="text-sm text-ink-muted">
        {done.label}
        {done.total > 0 && ` · ${money(done.total)}`}
        {done.method && ` · ${PAYMENT_METHOD_LABELS[done.method]}`}
      </p>
      {change !== null && change > 0 && (
        <div className="w-full rounded-card bg-sage-soft p-4 text-sage-dark">
          <p className="text-sm font-medium">Give change</p>
          <p className="font-display text-4xl">{money(change)}</p>
        </div>
      )}
      <Button type="button" size="lg" onClick={onNext} className="mt-2 w-full">
        Next customer
      </Button>
      <Link href={`/orders/${done.orderId}`} className="text-sm font-medium text-raspberry-dark">
        Receipt / view order
      </Link>
    </Card>
  )
}

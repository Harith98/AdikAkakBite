import { createClient } from '@/lib/supabase/server'
import { getCurrentBusinessContext } from '@/lib/services/current-business'
import { getOrders } from '@/lib/services/orders'
import { getProducts } from '@/lib/services/products'
import { productThumbUrl } from '@/lib/product-images'
import { compareByCategory } from '@/lib/product-label'
import { getBusinessNow } from '@/lib/time'
import { PageHeader } from '@/components/ui/PageHeader'
import { CounterPanel, type CounterOrder, type CounterProduct } from '@/components/orders/CounterPanel'

/**
 * The counter: a walk-in sale in a few taps (products → pay → change), or a
 * customer collecting their order (pay the balance → collected).
 */
export default async function CounterPage({ searchParams }: { searchParams: { tab?: string } }) {
  const { business, settings } = await getCurrentBusinessContext()
  const supabase = createClient()
  const today = getBusinessNow(settings.timezone).isoDate

  const [products, active] = await Promise.all([getProducts(supabase, business.id), getOrders(supabase, business.id, 'active', 200)])

  const counterProducts: CounterProduct[] = products
    .filter((p) => p.isActive)
    // Ready stock on hand first (that's what walks out the door), then by kind of cake and name.
    .sort((a, b) => Number((b.readyStock ?? 0) > 0) - Number((a.readyStock ?? 0) > 0) || compareByCategory(a, b))
    .map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category,
      price: p.sellingPrice,
      readyStock: p.readyStock,
      imageUrl: productThumbUrl(p.imageUrl) ?? p.imageUrl,
    }))

  // Pickups: due today or earlier, marked ready, or with no date.
  const pickups: CounterOrder[] = active
    .filter((o) => o.status === 'ready' || !o.requiredDate || o.requiredDate <= today)
    .map((o) => ({
      id: o.id,
      customerName: o.customerName,
      customerPhone: o.customerPhone,
      requiredDate: o.requiredDate,
      requiredTime: o.requiredTime,
      status: o.status,
      items: o.items.map((i) => ({ name: i.productName, quantity: i.quantity })),
      total: o.total,
      paid: o.deposit,
      balance: o.balance,
      paymentMethod: o.paymentMethod,
      overdue: Boolean(o.requiredDate && o.requiredDate < today),
    }))
  const laterCount = active.length - pickups.length

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      <PageHeader back={{ href: '/orders', label: 'Orders' }} title="Counter" subtitle="Walk-in sales and pickups" />
      <CounterPanel
        products={counterProducts}
        pickups={pickups}
        laterCount={laterCount}
        currency={settings.currency}
        initialTab={searchParams.tab === 'pickup' ? 'pickup' : 'walkin'}
      />
    </div>
  )
}

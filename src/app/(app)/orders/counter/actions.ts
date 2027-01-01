'use server'

import { revalidatePath } from 'next/cache'
import { getActionContext } from '@/lib/services/action-context'
import { findOrCreateCustomer } from '@/lib/services/customers'
import { getOrder } from '@/lib/services/orders'
import { isMissingFunction } from '@/lib/services/db-helpers'
import { alertNewlyLowStock, snapshotStock } from '@/lib/notifications/low-stock'
import { isPaymentMethod } from '@/lib/receipts'
import { cartTotal } from '@/lib/calc/cashier'
import { getBusinessNow } from '@/lib/time'
import { setOrderStatus } from '@/app/(app)/today/actions'
import type { PaymentMethod } from '@/lib/supabase/database.types'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_LINES = 50
const MAX_QUANTITY = 999

export interface CounterResult {
  error: string | null
  orderId?: string
  total?: number
}

export interface WalkInLine {
  productId: string
  quantity: number
}

/**
 * A walk-in sale in one tap: saved as a paid, completed order for today, so it
 * counts in sales and takes the products out of ready stock (or uses their
 * recipe ingredients) like any completed order. Prices come from the products,
 * not from the screen.
 */
export async function completeWalkInSale(input: {
  lines: WalkInLine[]
  paymentMethod: string
  customerName?: string
  customerPhone?: string
}): Promise<CounterResult> {
  const { lines, paymentMethod } = input
  if (!Array.isArray(lines) || lines.length === 0) return { error: 'Add something to the sale first.' }
  if (lines.length > MAX_LINES) return { error: `A sale can have at most ${MAX_LINES} different products.` }
  for (const l of lines) {
    if (!l || !UUID.test(l.productId)) return { error: 'One of the products is invalid. Reload and try again.' }
    if (!Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > MAX_QUANTITY) return { error: 'Quantities must be whole numbers from 1.' }
  }
  if (new Set(lines.map((l) => l.productId)).size !== lines.length) return { error: 'A product is listed twice. Reload and try again.' }
  if (!isPaymentMethod(paymentMethod)) return { error: 'Choose how they paid.' }
  const customerName = String(input.customerName ?? '').replace(/\s+/g, ' ').trim()
  const customerPhone = String(input.customerPhone ?? '').trim()
  if (customerName.length > 100 || customerPhone.length > 30) return { error: 'The customer details are too long.' }

  const ctx = await getActionContext()
  if (!ctx.ok) return { error: ctx.error }
  const { supabase, businessId, userId, timezone } = ctx
  const today = getBusinessNow(timezone).isoDate

  const { data: products, error: productsError } = await supabase
    .from('products')
    .select('id, name, selling_price')
    .eq('business_id', businessId)
    .in(
      'id',
      lines.map((l) => l.productId)
    )
  if (productsError) return { error: productsError.message }
  const byId = new Map(((products ?? []) as { id: string; name: string; selling_price: number }[]).map((p) => [p.id, p]))
  if (byId.size !== lines.length) return { error: 'One of the products no longer exists. Reload and try again.' }

  let customerId: string | null = null
  if (customerName) {
    const customer = await findOrCreateCustomer(supabase, businessId, customerName, customerPhone || null)
    if (!customer.ok) return { error: customer.error }
    customerId = customer.customerId
  }

  const items = lines.map((l) => {
    const p = byId.get(l.productId)!
    return { product_id: p.id, product_name: p.name, quantity: l.quantity, unit_price: Number(p.selling_price) }
  })
  const total = cartTotal(items.map((i) => ({ productId: i.product_id, quantity: i.quantity, unitPrice: i.unit_price })))

  const orderId = crypto.randomUUID()
  // Saved as confirmed, then completed below: the completing update is what
  // takes ready stock and ingredients (the order trigger runs on updates).
  const orderRow = {
    id: orderId,
    business_id: businessId,
    customer_id: customerId,
    order_date: today,
    required_date: today,
    discount: 0,
    delivery_fee: 0,
    deposit: total,
    payment_status: total > 0 ? 'fully_paid' : 'unpaid',
    status: 'confirmed',
    notes: 'Walk-in sale',
  }
  const itemRows = items.map((i) => ({ order_id: orderId, ...i }))
  const { error: createError } = await supabase.rpc('create_order_with_items', { p_order: orderRow, p_items: itemRows })
  if (createError && !isMissingFunction(createError)) return { error: createError.message }
  if (createError) {
    // Database without create_order_with_items (2026-10-30_atomic_saves.sql): step by step.
    const { error: orderError } = await supabase.from('orders').insert(orderRow)
    if (orderError) return { error: orderError.message }
    const { error: itemsError } = await supabase.from('order_items').insert(itemRows)
    if (itemsError) {
      await supabase.from('orders').delete().eq('id', orderId).eq('business_id', businessId)
      return { error: itemsError.message }
    }
  }

  const stockBefore = await snapshotStock(supabase, businessId)
  const { error: completeError } = await supabase
    .from('orders')
    .update({ status: 'completed', payment_method: paymentMethod as PaymentMethod })
    .eq('id', orderId)
    .eq('business_id', businessId)
  if (completeError) {
    // Never leave a half-done sale behind.
    await supabase.from('orders').delete().eq('id', orderId).eq('business_id', businessId)
    return { error: completeError.message }
  }

  await supabase.from('business_activity_logs').insert({
    business_id: businessId,
    user_id: userId,
    action: 'walk_in_sale',
    entity_type: 'order',
    entity_id: orderId,
    metadata: { total, payment_method: paymentMethod, items: items.length },
  })
  await alertNewlyLowStock(businessId, stockBefore, await snapshotStock(supabase, businessId))

  revalidatePath('/orders', 'layout')
  revalidatePath('/today')
  revalidatePath('/business', 'layout')
  return { error: null, orderId, total }
}

/**
 * A customer collects their order: whatever balance is left is paid now (by
 * `paymentMethod`), and the order is completed (ready stock / ingredients,
 * linked tasks and low-stock alerts, as when completing it anywhere else).
 */
export async function collectPickupOrder(orderId: string, paymentMethod: string | null): Promise<CounterResult> {
  if (!UUID.test(orderId)) return { error: 'Invalid order.' }
  if (paymentMethod !== null && !isPaymentMethod(paymentMethod)) return { error: 'Choose how they paid.' }

  const ctx = await getActionContext()
  if (!ctx.ok) return { error: ctx.error }
  const { supabase, businessId } = ctx

  const order = await getOrder(supabase, businessId, orderId).catch(() => null)
  if (!order) return { error: 'That order could not be found.' }
  if (order.status === 'completed') return { error: 'This order was already collected.' }
  if (order.status === 'cancelled') return { error: 'This order was cancelled.' }
  if (order.balance > 0 && !paymentMethod) return { error: 'Choose how they paid the balance.' }

  const payment: { deposit?: number; payment_status?: 'fully_paid'; payment_method?: PaymentMethod } = {}
  if (order.balance > 0) {
    payment.deposit = order.total
    payment.payment_status = 'fully_paid'
  }
  if (paymentMethod) payment.payment_method = paymentMethod as PaymentMethod
  if (Object.keys(payment).length > 0) {
    const { error } = await supabase.from('orders').update(payment).eq('id', orderId).eq('business_id', businessId)
    if (error) return { error: error.message }
  }

  const completed = await setOrderStatus(orderId, 'completed')
  if (completed.error) return { error: completed.error }
  return { error: null, orderId, total: order.total }
}

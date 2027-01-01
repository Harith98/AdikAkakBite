import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, PaymentStatus } from '@/lib/supabase/database.types'
import { getInventoryStatus, needsReorder } from '@/lib/calc/inventory'
import { ORDER_SELECT, toOrderViews, type OrderRowWithRelations } from './orders'
import type { EngineInventoryAlert, EngineOrder } from './recommendation'
import type { ScheduleBlockLike, TaskLike } from './schedule'

type Client = SupabaseClient<Database>
type TaskRow = Database['public']['Tables']['tasks']['Row']

export interface TodayOrder extends EngineOrder {
  paymentStatus: PaymentStatus
  items: { name: string; quantity: number }[]
  total: number
  balance: number
  notes: string | null
}

export interface TodayData {
  blocks: ScheduleBlockLike[]
  tasks: TaskLike[]
  orders: TodayOrder[]
  inventoryAlerts: EngineInventoryAlert[]
}

function must<T>(result: { data: T | null; error: { message: string } | null }, what: string): T {
  if (result.error) throw new Error(`Could not load ${what}: ${result.error.message}`)
  return (result.data ?? []) as T
}

function toTaskLike(row: TaskRow): TaskLike {
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    priority: row.priority,
    status: row.status,
    scheduledDate: row.scheduled_date,
    scheduledTime: row.scheduled_time,
    scheduleBlockId: row.schedule_block_id,
    sortOrder: row.sort_order,
    dailyPriorityRank: row.daily_priority_rank,
    source: row.source,
    orderId: row.order_id,
  }
}

/**
 * Everything the Today screen needs, in as few round trips as possible.
 *
 * The timetable comes from the schedule blocks (their task lists are shown as
 * ideas; no task rows are created for them). Tasks loaded: today's (mainly the
 * three priorities), plus unfinished manual tasks from earlier days, so a
 * forgotten high-priority one can still be suggested.
 */
export async function getTodayData(
  supabase: Client,
  businessId: string,
  today: string,
  isWorkingDay: boolean
): Promise<TodayData> {
  const fetchTasks = () =>
    supabase
      .from('tasks')
      .select('*')
      .eq('business_id', businessId)
      .or(
        `scheduled_date.eq.${today},and(scheduled_date.lt.${today},source.neq.schedule,status.in.(not_started,in_progress,paused))`
      )
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true })

  const [blocksRes, tasksRes, ordersRes, inventoryRes] = await Promise.all([
    supabase
      .from('schedule_blocks')
      .select('*')
      .eq('business_id', businessId)
      .eq('is_active', true)
      .order('start_time', { ascending: true }),
    fetchTasks(),
    supabase
      .from('orders')
      .select(ORDER_SELECT) // items + customer embedded: no follow-up round trip
      .eq('business_id', businessId)
      .lte('required_date', today)
      .in('status', ['new', 'confirmed', 'preparing', 'ready'])
      .order('required_date', { ascending: true })
      .order('required_time', { ascending: true, nullsFirst: false }),
    supabase
      .from('inventory_items')
      .select('*') // '*' so a database without reorder_alert yet still works
      .eq('business_id', businessId),
  ])

  const blockRows = must(blocksRes, 'schedule')
  const taskRows = must(tasksRes, 'tasks')
  const orderViews = toOrderViews(must(ordersRes, 'orders') as unknown as OrderRowWithRelations[])
  const inventoryRows = must(inventoryRes, 'inventory')

  const orders: TodayOrder[] = orderViews.map((o) => ({
    id: o.id,
    customerName: o.customerName,
    requiredDate: o.requiredDate,
    requiredTime: o.requiredTime,
    status: o.status,
    paymentStatus: o.paymentStatus,
    items: o.items.map((i) => ({ name: i.productName, quantity: i.quantity })),
    total: o.total,
    balance: o.balance,
    notes: o.notes,
  }))

  // Inventory is a small table for a small business, so it is filtered here
  // rather than in SQL (PostgREST can't compare two columns of the same row).
  const inventoryAlerts: EngineInventoryAlert[] = inventoryRows
    // Items with alerts switched off still show as To buy on Inventory, just not here.
    .filter((i) => i.reorder_alert !== false && needsReorder(getInventoryStatus(i.current_quantity, i.reorder_level)))
    .map((i) => ({
      id: i.id,
      name: i.name,
      currentQuantity: i.current_quantity,
      unit: i.unit,
      reorderLevel: i.reorder_level,
    }))

  return {
    // Days off have no timetable.
    blocks: isWorkingDay
      ? blockRows.map((b) => ({
          id: b.id,
          title: b.title,
          category: b.category,
          startTime: b.start_time.slice(0, 5),
          endTime: b.end_time.slice(0, 5),
          sortOrder: b.sort_order,
          ideas: Array.from(new Set(b.default_tasks.map((t) => t.trim()).filter(Boolean))),
        }))
      : [],
    tasks: taskRows.map(toTaskLike),
    orders,
    inventoryAlerts,
  }
}

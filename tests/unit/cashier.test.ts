import { describe, it, expect } from 'vitest'
import { cartTotal, cashChange, quickCashAmounts } from '@/lib/calc/cashier'

describe('counter maths', () => {
  it('works out the change, or how much is short', () => {
    expect(cashChange(23.5, 50)).toEqual({ change: 26.5, short: 0 })
    expect(cashChange(23.5, 23.5)).toEqual({ change: 0, short: 0 })
    expect(cashChange(23.5, 20)).toEqual({ change: 0, short: 3.5 })
    expect(cashChange(10.1, 20)).toEqual({ change: 9.9, short: 0 }) // no floating-point 9.899999
  })

  it('suggests the exact amount, then the notes above it', () => {
    expect(quickCashAmounts(23.5)).toEqual([23.5, 24, 25, 30, 40])
    expect(quickCashAmounts(20)).toEqual([20, 50, 100])
    expect(quickCashAmounts(72, 4)).toEqual([72, 75, 80, 100])
    expect(quickCashAmounts(0)).toEqual([])
  })

  it('totals a cart to the sen', () => {
    expect(cartTotal([{ productId: 'a', quantity: 3, unitPrice: 4.5 }, { productId: 'b', quantity: 1, unitPrice: 0.1 }])).toBe(13.6)
  })
})

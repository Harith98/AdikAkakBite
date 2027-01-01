/**
 * Counter maths: change for cash, and the note amounts a customer is likely
 * to hand over. Pure, so it's unit-tested.
 */

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/** What to give back (or what's still missing) when `received` is handed over for `due`. */
export function cashChange(due: number, received: number): { change: number; short: number } {
  const d = Number.isFinite(due) && due > 0 ? due : 0
  const r = Number.isFinite(received) && received > 0 ? received : 0
  const diff = round2(r - d)
  return diff >= 0 ? { change: diff, short: 0 } : { change: 0, short: -diff }
}

/** Notes in Malaysia (and close enough elsewhere): RM 1, 5, 10, 20, 50, 100. */
const NOTES = [1, 5, 10, 20, 50, 100]

/**
 * Quick buttons for "cash received": the exact amount first, then the likely
 * notes above it, e.g. RM 23.50 → 23.50, 24, 25, 30, 40; RM 20 → 20, 50, 100 (at most `max`).
 */
export function quickCashAmounts(due: number, max = 5): number[] {
  const d = round2(Math.max(0, Number(due) || 0))
  if (d === 0) return []
  const amounts = new Set<number>([d])
  for (const note of NOTES) {
    // Rounded up to this note (RM 23.50 → 25 in fives), or the note itself (RM 20 → a RM 50 note).
    const up = round2(Math.ceil(d / note) * note)
    if (up > d) amounts.add(up)
    if (note >= 10 && note > d) amounts.add(note)
  }
  return Array.from(amounts)
    .sort((a, b) => a - b)
    .slice(0, max)
}

export interface CartLine {
  productId: string
  quantity: number
  unitPrice: number
}

/** Total of a cart, to the sen. */
export function cartTotal(lines: CartLine[]): number {
  return round2(lines.reduce((sum, l) => sum + Math.max(0, l.quantity) * Math.max(0, l.unitPrice), 0))
}

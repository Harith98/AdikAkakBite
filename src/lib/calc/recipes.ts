/**
 * Recipe maths. Amounts are per BATCH, in each inventory item's own unit;
 * `yield` is how many units of the product one batch makes.
 */

export interface RecipeLine {
  /** Amount one batch uses, in the item's unit. */
  quantity: number
  /** Inventory item's cost per unit (e.g. per kg). */
  unitCost: number
  /** How much of the item is in stock now, in its unit. */
  currentQuantity: number
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const safeYield = (y: number) => (Number.isFinite(y) && y > 0 ? y : 1)

/** Ingredient cost of ONE unit of the product. */
export function recipeCostPerUnit(lines: RecipeLine[], recipeYield: number): number {
  const batch = lines.reduce((sum, l) => sum + Math.max(0, l.quantity) * Math.max(0, l.unitCost), 0)
  return round2(batch / safeYield(recipeYield))
}

/** Ingredient cost of one whole batch. */
export function recipeCostPerBatch(lines: RecipeLine[]): number {
  return round2(lines.reduce((sum, l) => sum + Math.max(0, l.quantity) * Math.max(0, l.unitCost), 0))
}

/**
 * How many units could be made from what's in stock now — limited by the
 * scarcest ingredient. Null when the recipe has no ingredients.
 */
export function unitsMakeable(lines: RecipeLine[], recipeYield: number): number | null {
  const used = lines.filter((l) => l.quantity > 0)
  if (used.length === 0) return null
  const perUnit = (l: RecipeLine) => l.quantity / safeYield(recipeYield)
  return Math.max(0, Math.floor(Math.min(...used.map((l) => Math.max(0, l.currentQuantity) / perUnit(l))) + 1e-9))
}

/** The ingredient that runs out first, by index into `lines`, or null. */
export function limitingIngredient(lines: RecipeLine[]): number | null {
  let best: number | null = null
  let bestBatches = Infinity
  lines.forEach((l, i) => {
    if (l.quantity <= 0) return
    const batches = Math.max(0, l.currentQuantity) / l.quantity
    if (batches < bestBatches) {
      bestBatches = batches
      best = i
    }
  })
  return best
}

/** Longest layer name, e.g. "Cream cheese topping". */
export const MAX_SECTION_LENGTH = 40

/** Tidies a layer name: trimmed, single spaces, at most MAX_SECTION_LENGTH characters. */
export function cleanSection(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, MAX_SECTION_LENGTH)
}

/**
 * Lines grouped by layer, in the order each layer first appears. Lines with
 * no layer ('') form their own group, wherever they first appear.
 */
export function groupBySection<T extends { section: string }>(lines: readonly T[]): { section: string; lines: T[] }[] {
  const groups: { section: string; lines: T[] }[] = []
  const byName = new Map<string, { section: string; lines: T[] }>()
  for (const line of lines) {
    const key = cleanSection(line.section).toLowerCase()
    let group = byName.get(key)
    if (!group) {
      group = { section: cleanSection(line.section), lines: [] }
      byName.set(key, group)
      groups.push(group)
    }
    group.lines.push(line)
  }
  return groups
}

/** An amount scaled for a number of batches, kept to 3 decimals (what the database stores). */
export function scaleAmount(quantity: number, batches: number): number {
  const b = Number.isFinite(batches) && batches > 0 ? batches : 1
  return Math.round((Math.max(0, quantity) * b + Number.EPSILON) * 1000) / 1000
}

/**
 * An amount in a friendlier unit for reading off a scale: 0.25 kg → "250 g",
 * 1.5 kg → "1.5 kg", 0.3 L → "300 ml". Other units are shown as they are.
 */
export function readableAmount(quantity: number, unit: string): string {
  const q = Math.round(quantity * 1000) / 1000
  const u = unit.trim().toLowerCase()
  const small: Record<string, string> = { kg: 'g', l: 'ml', litre: 'ml', liter: 'ml' }
  if (small[u] && q > 0 && q < 1) return `${Math.round(q * 1000 * 10) / 10} ${small[u]}`
  return `${q} ${unit}`
}

'use client'

import { SectionLabel } from '@/components/ui/SectionLabel'
import { useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import clsx from '@/lib/clsx'
import { formatMoney } from '@/lib/constants'
import {
  cleanSection,
  groupBySection,
  limitingIngredient,
  MAX_SECTION_LENGTH,
  readableAmount,
  recipeCostPerBatch,
  recipeCostPerUnit,
  scaleAmount,
  unitsMakeable,
  type RecipeLine,
} from '@/lib/calc/recipes'
import type { IngredientOption, RecipeView } from '@/lib/services/recipes'
import { saveRecipe, applyRecipeCost } from '@/app/(app)/business/products/actions'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { useConfirm } from '@/components/ui/Feedback'
import { successFeedback } from '@/lib/haptics'

const input = 'h-11 w-full rounded-card border border-ink/15 bg-base px-3 text-sm outline-none focus:border-raspberry'

interface LineState {
  key: number
  /** The layer (GroupState.key) this line is in. */
  group: number
  inventoryItemId: string
  quantity: string
}

/** A layer of the recipe, e.g. "Sponge" or "Cream cheese topping". */
interface GroupState {
  key: number
  name: string
}

interface Props {
  productId: string
  recipe: RecipeView
  currency: string
  /** The product's current ingredient cost per unit, to compare with the recipe. */
  ingredientCost: number
  /** Ready stock tracked → ingredients are used when a batch is added; otherwise when an order completes. */
  tracksReadyStock: boolean
}

type CalcLine = RecipeLine & { name: string; unit: string; group: number }

const toNumber = (v: string) => Number(v.replace(',', '.'))
const BATCH_CHOICES = [0.5, 1, 2, 3, 4]

/** Lines in layer order, so what's saved (and the calculator) reads top to bottom. */
function ordered(groups: GroupState[], lines: LineState[]): LineState[] {
  return groups.flatMap((g) => lines.filter((l) => l.group === g.key))
}

/** A fingerprint of what's on screen, to tell whether anything changed since the last save. */
function fingerprint(recipeYield: string, groups: GroupState[], lines: LineState[]): string {
  const names = new Map(groups.map((g) => [g.key, cleanSection(g.name)]))
  return JSON.stringify([
    Math.floor(toNumber(recipeYield)) || recipeYield,
    ordered(groups, lines)
      .filter((l) => l.inventoryItemId || l.quantity.trim())
      .map((l) => [names.get(l.group), l.inventoryItemId, toNumber(l.quantity)]),
  ])
}

export function RecipeCard({ productId, recipe, currency, ingredientCost, tracksReadyStock }: Props) {
  const router = useRouter()
  const confirm = useConfirm()
  const nextKey = useRef(1)
  const newKey = () => nextKey.current++

  const initial = useMemo(() => {
    const grouped = groupBySection(recipe.lines)
    const groups: GroupState[] = []
    const lines: LineState[] = []
    for (const g of grouped.length > 0 ? grouped : [{ section: '', lines: [] }]) {
      const key = newKey()
      groups.push({ key, name: g.section })
      for (const l of g.lines) lines.push({ key: newKey(), group: key, inventoryItemId: l.inventoryItemId, quantity: String(l.quantity) })
    }
    const yieldText = String(recipe.recipeYield)
    return { yield: yieldText, groups, lines, fingerprint: fingerprint(yieldText, groups, lines) }
  }, [recipe])

  const [recipeYield, setRecipeYield] = useState(initial.yield)
  const [groups, setGroups] = useState<GroupState[]>(initial.groups)
  const [lines, setLines] = useState<LineState[]>(initial.lines)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [calculatorOpen, setCalculatorOpen] = useState(false)

  const byId = useMemo(() => new Map(recipe.ingredients.map((i) => [i.id, i])), [recipe.ingredients])
  const money = (n: number) => formatMoney(n, currency)

  const dirty = fingerprint(recipeYield, groups, lines) !== initial.fingerprint
  /** Layer headings show once there's more than one layer, or the only one has a name. */
  const layered = groups.length > 1 || cleanSection(groups[0]?.name ?? '') !== ''

  // Live maths from what's on screen.
  const yieldNumber = Math.max(1, Math.floor(toNumber(recipeYield)) || 1)
  const calcLines: CalcLine[] = ordered(groups, lines)
    .map((l) => {
      const item = byId.get(l.inventoryItemId)
      const quantity = toNumber(l.quantity)
      return item && quantity > 0
        ? { quantity, unitCost: item.unitCost, currentQuantity: item.currentQuantity, name: item.name, unit: item.unit, group: l.group }
        : null
    })
    .filter((l): l is CalcLine => l !== null)
  // One ingredient in two layers comes out of the same stock, so count it once for "can make".
  const stockLines: RecipeLine[] = Array.from(
    calcLines
      .reduce((map, l) => {
        const key = `${l.name}|${l.unit}`
        const existing = map.get(key)
        map.set(key, existing ? { ...existing, quantity: existing.quantity + l.quantity } : { ...l })
        return map
      }, new Map<string, CalcLine>())
      .values()
  )
  const perUnit = recipeCostPerUnit(calcLines, yieldNumber)
  const perBatch = recipeCostPerBatch(calcLines)
  const makeable = unitsMakeable(stockLines, yieldNumber)
  const limiting = limitingIngredient(stockLines)
  const limitingName = limiting !== null ? (stockLines[limiting] as CalcLine | undefined)?.name : undefined

  const update = (key: number, patch: Partial<LineState>) => setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const addLine = (group: number) => setLines((prev) => [...prev, { key: newKey(), group, inventoryItemId: '', quantity: '' }])

  function addLayer() {
    const key = newKey()
    setGroups((prev) => [...prev, { key, name: '' }])
    addLine(key)
    // Focus the new layer's name once it's on screen.
    setTimeout(() => document.getElementById(`layer-name-${key}`)?.focus(), 0)
  }

  async function removeLayer(group: GroupState) {
    const filled = lines.filter((l) => l.group === group.key && (l.inventoryItemId || l.quantity.trim()))
    if (filled.length > 0) {
      const ok = await confirm({
        title: `Remove ${cleanSection(group.name) ? `"${cleanSection(group.name)}"` : 'this layer'}?`,
        message: `Its ${filled.length} ingredient${filled.length === 1 ? '' : 's'} will be taken out of the recipe when you save.`,
        confirmLabel: 'Remove',
        danger: true,
      })
      if (!ok) return
    }
    setGroups((prev) => (prev.length === 1 ? [{ ...prev[0]!, name: '' }] : prev.filter((g) => g.key !== group.key)))
    setLines((prev) => (groups.length === 1 ? [] : prev.filter((l) => l.group !== group.key)))
  }

  async function save() {
    setMessage(null)
    const yieldValue = Number(recipeYield)
    if (!Number.isInteger(yieldValue) || yieldValue < 1) {
      setMessage({ ok: false, text: 'How many a batch makes must be a whole number of at least 1.' })
      return
    }
    const filled = ordered(groups, lines).filter((l) => l.inventoryItemId || l.quantity.trim())
    if (filled.some((l) => !l.inventoryItemId || !(toNumber(l.quantity) > 0))) {
      setMessage({ ok: false, text: 'Every line needs an ingredient and an amount above 0.' })
      return
    }
    const names = new Map(groups.map((g) => [g.key, cleanSection(g.name)]))
    const usedGroups = groups.filter((g) => filled.some((l) => l.group === g.key))
    if (usedGroups.length > 1) {
      if (usedGroups.some((g) => !names.get(g.key))) {
        setMessage({ ok: false, text: 'Give every layer a name, e.g. Sponge or Cream cheese topping.' })
        return
      }
      const lower = usedGroups.map((g) => names.get(g.key)!.toLowerCase())
      if (new Set(lower).size !== lower.length) {
        setMessage({ ok: false, text: 'Two layers have the same name. Give each its own.' })
        return
      }
    }
    setBusy(true)
    const result = await saveRecipe(
      productId,
      yieldValue,
      filled.map((l) => ({ inventoryItemId: l.inventoryItemId, quantity: toNumber(l.quantity), section: names.get(l.group) ?? '' }))
    ).catch(() => ({ error: 'Could not save. Check your connection.' }))
    setBusy(false)
    if (result.error) {
      setMessage({ ok: false, text: result.error })
      return
    }
    successFeedback()
    setMessage({ ok: true, text: 'Recipe saved.' })
    router.refresh()
  }

  async function applyCost() {
    setBusy(true)
    setMessage(null)
    const result = await applyRecipeCost(productId).catch(() => ({ error: 'Could not save. Check your connection.', ingredientCost: null }))
    setBusy(false)
    if (result.error) {
      setMessage({ ok: false, text: result.error })
      return
    }
    setMessage({ ok: true, text: `Ingredient cost set to ${money(result.ingredientCost ?? 0)} per piece.` })
    router.refresh()
  }

  const savedHasRecipe = initial.lines.length > 0
  const costDiffers = savedHasRecipe && !dirty && Math.abs(perUnit - ingredientCost) >= 0.01

  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <SectionLabel icon="🥣">Recipe</SectionLabel>
        {calcLines.length > 0 && (
          <button
            type="button"
            onClick={() => setCalculatorOpen((open) => !open)}
            aria-expanded={calculatorOpen}
            className={clsx(
              'shrink-0 rounded-pill px-3 py-1.5 text-xs font-semibold shadow-card transition-transform active:scale-[0.97]',
              calculatorOpen ? 'bg-raspberry text-white' : 'bg-base-soft text-ink'
            )}
          >
            🧮 Calculator
          </button>
        )}
      </div>
      <p className="mt-1 text-sm text-ink-muted">
        What one batch uses, from your inventory.{' '}
        {tracksReadyStock
          ? 'Ingredients come off inventory when you add a batch to ready stock.'
          : 'Ingredients come off inventory when an order with this product is completed.'}
      </p>

      {calculatorOpen && calcLines.length > 0 && (
        <BatchCalculator
          lines={calcLines}
          groups={layered ? groups : []}
          recipeYield={yieldNumber}
          money={money}
          onClose={() => setCalculatorOpen(false)}
        />
      )}

      {recipe.ingredients.length === 0 ? (
        <p className="mt-3 text-sm text-ink-muted">
          Add your ingredients and packaging to{' '}
          <Link href="/business/inventory/new" className="font-medium text-raspberry-dark">
            Inventory
          </Link>{' '}
          first, with their unit and cost, then build the recipe here.
        </p>
      ) : (
        <div className="mt-3 flex flex-col gap-3">
          <label className="flex items-center gap-2 text-sm text-ink">
            One batch makes
            <input
              value={recipeYield}
              onChange={(e) => setRecipeYield(e.target.value)}
              inputMode="numeric"
              aria-label="Units one batch makes"
              className={clsx(input, 'w-20 text-center')}
            />
            pieces
          </label>

          {groups.map((group, groupIndex) => {
            const groupLines = lines.filter((l) => l.group === group.key)
            const subtotal = recipeCostPerBatch(calcLines.filter((l) => l.group === group.key))
            return (
              <section
                key={group.key}
                aria-label={cleanSection(group.name) || `Layer ${groupIndex + 1}`}
                className={clsx('flex flex-col gap-2', layered && 'rounded-card border border-raspberry/15 bg-base-soft/50 p-3')}
              >
                {layered && (
                  <div className="flex items-center gap-2">
                    <span aria-hidden="true" className="text-lg">
                      {groupIndex === 0 ? '🍰' : '🧁'}
                    </span>
                    <input
                      id={`layer-name-${group.key}`}
                      value={group.name}
                      onChange={(e) => setGroups((prev) => prev.map((g) => (g.key === group.key ? { ...g, name: e.target.value } : g)))}
                      maxLength={MAX_SECTION_LENGTH}
                      placeholder={groupIndex === 0 ? 'e.g. Sponge / Base' : 'e.g. Cream cheese topping'}
                      aria-label={`Layer ${groupIndex + 1} name`}
                      className={clsx(input, 'flex-1 font-medium')}
                    />
                    {subtotal > 0 && <span className="shrink-0 text-xs text-ink-muted">{money(subtotal)}</span>}
                    <Button type="button" variant="ghost" aria-label={`Remove layer ${groupIndex + 1}`} onClick={() => removeLayer(group)}>
                      ✕
                    </Button>
                  </div>
                )}

                <ul className="flex flex-col gap-2">
                  {groupLines.map((line, index) => (
                    <IngredientLine
                      key={line.key}
                      line={line}
                      label={`${layered ? `${cleanSection(group.name) || `Layer ${groupIndex + 1}`} ingredient` : 'Ingredient'} ${index + 1}`}
                      item={byId.get(line.inventoryItemId)}
                      ingredients={recipe.ingredients}
                      used={new Set(groupLines.filter((l) => l.key !== line.key).map((l) => l.inventoryItemId))}
                      money={money}
                      onChange={(patch) => update(line.key, patch)}
                      onRemove={() => setLines((prev) => prev.filter((l) => l.key !== line.key))}
                    />
                  ))}
                </ul>

                <Button type="button" variant="secondary" onClick={() => addLine(group.key)}>
                  + Add ingredient{layered && cleanSection(group.name) ? ` to ${cleanSection(group.name)}` : ''}
                </Button>
              </section>
            )
          })}

          <button
            type="button"
            onClick={addLayer}
            className="flex h-11 items-center justify-center gap-2 rounded-pill border border-dashed border-raspberry/40 text-sm font-medium text-raspberry-dark"
          >
            + Add layer <span className="font-normal text-ink-muted">(topping, filling, frosting…)</span>
          </button>

          {calcLines.length > 0 && (
            <div className="rounded-card bg-base-soft p-4 text-sm">
              <div className="flex justify-between text-ink-muted">
                <span>Ingredients per batch</span>
                <span>{money(perBatch)}</span>
              </div>
              <div className="flex justify-between font-medium text-ink">
                <span>Ingredients per piece</span>
                <span>{money(perUnit)}</span>
              </div>
              {makeable !== null && (
                <div className={clsx('mt-1 flex justify-between gap-3', makeable === 0 ? 'text-clay-dark' : 'text-ink-muted')}>
                  <span>Can make with stock now</span>
                  <span className="text-right">
                    {makeable} piece{makeable === 1 ? '' : 's'}
                    {limitingName && ` · ${limitingName} runs out first`}
                  </span>
                </div>
              )}
            </div>
          )}

          {costDiffers && (
            <div className="flex flex-col gap-2 rounded-card border border-amber/50 bg-amber-soft p-3 text-sm text-amber-dark">
              <p>
                The product&apos;s ingredient cost is {money(ingredientCost)}, but this recipe works out to {money(perUnit)} per piece.
              </p>
              <Button type="button" variant="secondary" onClick={applyCost} disabled={busy} className="self-start">
                Use {money(perUnit)} as ingredient cost
              </Button>
            </div>
          )}

          <Button type="button" haptic onClick={save} disabled={busy || !dirty}>
            {busy ? 'Saving…' : dirty ? 'Save recipe' : 'Recipe saved'}
          </Button>
        </div>
      )}

      {message && (
        <p role={message.ok ? 'status' : 'alert'} className={clsx('mt-3 text-sm', message.ok ? 'text-sage-dark' : 'text-clay-dark')}>
          {message.text}
        </p>
      )}
    </Card>
  )
}

function IngredientLine({
  line,
  label,
  item,
  ingredients,
  used,
  money,
  onChange,
  onRemove,
}: {
  line: LineState
  label: string
  item: IngredientOption | undefined
  ingredients: IngredientOption[]
  /** Ingredients already in this layer, so each is listed once per layer. */
  used: Set<string>
  money: (n: number) => string
  onChange: (patch: Partial<LineState>) => void
  onRemove: () => void
}) {
  const quantity = toNumber(line.quantity)
  return (
    <li className="flex flex-col gap-2 rounded-card border border-ink/10 bg-base-card p-3">
      <select value={line.inventoryItemId} onChange={(e) => onChange({ inventoryItemId: e.target.value })} aria-label={label} className={input}>
        <option value="">Choose an ingredient…</option>
        {ingredients.map((i) => (
          <option key={i.id} value={i.id} disabled={used.has(i.id)}>
            {i.name} ({i.unit})
          </option>
        ))}
      </select>
      <div className="flex items-center gap-2">
        <input
          value={line.quantity}
          onChange={(e) => onChange({ quantity: e.target.value })}
          inputMode="decimal"
          placeholder="Amount"
          aria-label={`${label} amount per batch`}
          className={clsx(input, 'flex-1')}
        />
        <span className="w-14 shrink-0 text-sm text-ink-muted">{item?.unit ?? ''}</span>
        <span className="w-20 shrink-0 text-right text-sm text-ink-muted">{item && quantity > 0 ? money(quantity * item.unitCost) : ''}</span>
        <Button type="button" variant="ghost" aria-label={`Remove ${label}`} onClick={onRemove}>
          ✕
        </Button>
      </div>
      {item && ['kg', 'l', 'litre', 'liter'].includes(item.unit.toLowerCase()) && (
        <p className="text-xs text-ink-muted">In {item.unit}: 250 g = 0.25</p>
      )}
    </li>
  )
}

/**
 * "How much for 2 batches?": every amount in the recipe, layer by layer,
 * multiplied by the number of batches (or worked out from pieces needed),
 * with a warning beside anything there isn't enough of in stock.
 */
function BatchCalculator({
  lines,
  groups,
  recipeYield,
  money,
  onClose,
}: {
  lines: CalcLine[]
  /** Named layers to head each part; empty = no layers. */
  groups: GroupState[]
  recipeYield: number
  money: (n: number) => string
  onClose: () => void
}) {
  const [batchesText, setBatchesText] = useState('2')
  const [mode, setMode] = useState<'batches' | 'pieces'>('batches')
  const [piecesText, setPiecesText] = useState(String(recipeYield * 2))

  const batches =
    mode === 'batches'
      ? Math.max(0, toNumber(batchesText)) || 0
      : Math.max(0, toNumber(piecesText)) / recipeYield || 0
  const valid = Number.isFinite(batches) && batches > 0 && batches <= 1000
  const pieces = Math.round(recipeYield * batches * 100) / 100

  // Total of each ingredient across layers, to check against stock once.
  const needByName = new Map<string, { need: number; have: number; unit: string }>()
  for (const l of lines) {
    const key = `${l.name}|${l.unit}`
    const entry = needByName.get(key) ?? { need: 0, have: l.currentQuantity, unit: l.unit }
    entry.need += scaleAmount(l.quantity, batches)
    needByName.set(key, entry)
  }
  const short = Array.from(needByName.entries()).filter(([, e]) => e.need > e.have + 1e-9)

  const sections = groups.length > 0 ? groups.map((g) => ({ key: g.key, name: cleanSection(g.name) })) : [{ key: null as number | null, name: '' }]

  return (
    <div className="mt-3 rounded-card border border-raspberry/25 bg-raspberry/5 p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="font-display text-lg text-ink">🧮 Recipe calculator</p>
        <button type="button" onClick={onClose} aria-label="Close calculator" className="rounded-pill px-2 text-ink-muted">
          ✕
        </button>
      </div>

      <div className="mt-2 flex gap-1 rounded-pill bg-base-card p-1 text-xs font-medium shadow-card" role="tablist" aria-label="Work out by">
        {(['batches', 'pieces'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => setMode(m)}
            className={clsx('flex-1 rounded-pill py-1.5', mode === m ? 'bg-raspberry text-white' : 'text-ink-muted')}
          >
            {m === 'batches' ? 'Number of batches' : 'Pieces needed'}
          </button>
        ))}
      </div>

      {mode === 'batches' ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {BATCH_CHOICES.map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => setBatchesText(String(b))}
              className={clsx(
                'h-9 min-w-[3rem] rounded-pill px-3 text-sm font-semibold shadow-card',
                toNumber(batchesText) === b ? 'bg-raspberry text-white' : 'bg-base-card text-ink'
              )}
            >
              {b === 0.5 ? '½' : b}×
            </button>
          ))}
          <label className="flex items-center gap-1 text-sm text-ink-muted">
            or
            <input
              value={batchesText}
              onChange={(e) => setBatchesText(e.target.value)}
              inputMode="decimal"
              aria-label="Number of batches"
              className={clsx(input, 'h-9 w-16 text-center')}
            />
            batches
          </label>
        </div>
      ) : (
        <label className="mt-3 flex items-center gap-2 text-sm text-ink">
          I need
          <input
            value={piecesText}
            onChange={(e) => setPiecesText(e.target.value)}
            inputMode="numeric"
            aria-label="Pieces needed"
            className={clsx(input, 'h-9 w-20 text-center')}
          />
          pieces
        </label>
      )}

      {!valid ? (
        <p className="mt-3 text-sm text-clay-dark">Enter a number above 0.</p>
      ) : (
        <>
          <p className="mt-3 text-sm text-ink">
            <span className="font-semibold">
              {Math.round(batches * 100) / 100} batch{batches === 1 ? '' : 'es'}
            </span>{' '}
            makes <span className="font-semibold">{pieces} pieces</span>
            <span className="text-ink-muted"> · ingredients {money(Math.round(recipeCostPerBatch(lines) * batches * 100) / 100)}</span>
          </p>

          <div className="mt-3 flex flex-col gap-3">
            {sections.map((section) => {
              const sectionLines = section.key === null ? lines : lines.filter((l) => l.group === section.key)
              if (sectionLines.length === 0) return null
              return (
                <div key={section.key ?? 'all'}>
                  {section.name && <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-raspberry-dark">{section.name}</p>}
                  <ul className="divide-y divide-ink/5 rounded-card bg-base-card shadow-card">
                    {sectionLines.map((l, i) => {
                      const amount = scaleAmount(l.quantity, batches)
                      const isShort = short.some(([key]) => key === `${l.name}|${l.unit}`)
                      return (
                        <li key={`${l.name}-${i}`} className="flex items-baseline justify-between gap-3 px-3 py-2 text-sm">
                          <span className="min-w-0 truncate text-ink">{l.name}</span>
                          <span className={clsx('shrink-0 font-semibold', isShort ? 'text-clay-dark' : 'text-ink')}>
                            {readableAmount(amount, l.unit)}
                            {isShort && ' ⚠️'}
                          </span>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              )
            })}
          </div>

          {short.length > 0 && (
            <p className="mt-3 rounded-card bg-clay-soft p-3 text-xs text-clay-dark">
              ⚠️ Not enough in stock:{' '}
              {short
                .map(([key, e]) => `${key.split('|')[0]} (need ${readableAmount(e.need, e.unit)}, have ${readableAmount(Math.max(0, e.have), e.unit)})`)
                .join(', ')}
            </p>
          )}
          <p className="mt-2 text-xs text-ink-faint">Just a calculation. Nothing is taken from inventory.</p>
        </>
      )}
    </div>
  )
}

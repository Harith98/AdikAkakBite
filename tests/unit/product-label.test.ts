import { describe, it, expect } from 'vitest'
import { compareByCategory, productLabel, productLabelInline } from '@/lib/product-label'

describe('product labels', () => {
  it('puts the kind of cake first and the size / flavour under it', () => {
    expect(productLabel({ name: '4" Chocolate', category: 'Batik Indulgence' })).toEqual({ title: 'Batik Indulgence', subtitle: '4" Chocolate' })
    expect(productLabel({ name: 'Choc Chip', category: null })).toEqual({ title: 'Choc Chip', subtitle: null })
    expect(productLabelInline({ name: '4" Chocolate', category: 'Batik Klasik' })).toBe('Batik Klasik · 4" Chocolate')
  })

  it('groups by kind of cake, then name; no category last', () => {
    const sorted = [
      { name: 'Plain', category: null },
      { name: '6" Coffee', category: 'Batik Klasik' },
      { name: '4" Horlick', category: 'Batik Klasik' },
      { name: '4" Almond', category: 'Brownies' },
    ].sort(compareByCategory)
    expect(sorted.map((p) => p.name)).toEqual(['4" Horlick', '6" Coffee', '4" Almond', 'Plain'])
  })
})

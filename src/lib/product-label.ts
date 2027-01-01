/**
 * How a product is labelled on screen. The category is the kind of cake
 * ("Batik Indulgence") and reads first, big; the name is the size / flavour
 * ("4″ Chocolate") and sits underneath, small. With no category, the name is
 * the only label.
 */
export function productLabel(p: { name: string; category?: string | null }): { title: string; subtitle: string | null } {
  const category = p.category?.trim()
  return category ? { title: category, subtitle: p.name } : { title: p.name, subtitle: null }
}

/** On one line, for dropdowns: "Batik Indulgence · 4″ Chocolate". */
export function productLabelInline(p: { name: string; category?: string | null }): string {
  const { title, subtitle } = productLabel(p)
  return subtitle ? `${title} · ${subtitle}` : title
}

/** By category, then name, so each kind of cake is grouped together. Products with no category come last. */
export function compareByCategory(a: { name: string; category?: string | null }, b: { name: string; category?: string | null }): number {
  const ca = a.category?.trim() ?? ''
  const cb = b.category?.trim() ?? ''
  if (!ca !== !cb) return ca ? -1 : 1
  return ca.localeCompare(cb) || a.name.localeCompare(b.name, undefined, { numeric: true })
}

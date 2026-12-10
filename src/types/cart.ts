/**
 * A single line item in the customer's cart. Snapshots the product name,
 * size label, and unit price at the moment it was added so that later menu
 * edits never change what's already sitting in someone's cart.
 */
export interface CartAddonSnapshot {
  id: string
  name: string
  price: number
  /** How many of this add-on the guest put on the line. */
  quantity: number
}

export interface CartLine {
  /** Stable key includes notes and add-on IDs, so customized versions remain separate lines. */
  key: string
  productId: string
  productName: string
  sizeLabel: string
  unitPrice: number
  quantity: number
  addons: CartAddonSnapshot[]
  notes?: string
  /** A fish sold by the kilo is bought by weight: the number of kilos the guest
   *  typed, fractions included (1, 1.25, 1.5). */
  weightKg?: number
  /** How the kitchen should cook it. No default: the guest says it. */
  cooking?: string
}

export interface CartTotals {
  itemCount: number
  subtotal: number
}

import { describe, expect, it } from 'vitest'
import { categoriesOf, fuelCategory, pickPrice, priceTable } from '../src/lib/fuels'

describe('fuel categories', () => {
  it.each([
    [1, 'Benzina', 'benzina'],
    [2, 'Gasolio', 'gasolio'],
    [3, 'Metano', 'metano'],
    [4, 'GPL', 'gpl'],
    [323, 'L-GNC', 'metano'],
    [324, 'GNL', 'gnl'],
    [99, 'HVOlution', 'hvo'],
    [98, 'Gasolio Artico', 'gasolio'],
    [97, 'Blue Diesel', 'gasolio-plus'],
    [96, 'Hi-Q Perform+', 'benzina-plus'],
  ])('%i %s → %s', (id, name, expected) => {
    expect(fuelCategory(id, name)).toBe(expected)
  })
})

describe('prices', () => {
  const table = priceTable([
    { id: 1, name: 'Benzina', price: 1.799, self: true },
    { id: 1, name: 'Benzina', price: 1.949, self: false },
    { id: 2, name: 'Gasolio', price: 1.689, self: true },
    { id: 2, name: 'Gasolio Artico', price: 1.659, self: true },
    { id: 4, name: 'GPL', price: 0.719, self: false },
  ])

  it('keeps the cheapest per category and service', () => {
    expect(table.benzina).toEqual({ self: 1.799, servito: 1.949 })
    expect(table.gasolio).toEqual({ self: 1.659 })
  })

  it('falls back to servito when there is no self pump', () => {
    expect(pickPrice(table, 'gpl', 'self')).toEqual({ price: 0.719, served: true })
    expect(pickPrice(table, 'benzina', 'self')).toEqual({ price: 1.799, served: false })
  })

  it('only counts servito prices when service is asked for', () => {
    expect(pickPrice(table, 'gasolio', 'servito')).toBeNull()
    expect(pickPrice(table, 'benzina', 'servito')).toEqual({ price: 1.949, served: true })
  })

  it('lists categories in canonical order', () => {
    expect(categoriesOf(table)).toEqual(['benzina', 'gasolio', 'gpl'])
  })
})

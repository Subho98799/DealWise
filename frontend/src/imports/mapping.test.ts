import { afterEach, describe, expect, it } from 'vitest'
import { blankMapping, loadMapping, saveMapping, suggestMappings, suggestMappingsFromRows } from './mapping'

afterEach(() => localStorage.clear())

describe('import column mapping', () => {
  it('suggests target fields from common messy spreadsheet headers', () => {
    const result = suggestMappings(['Item name', 'Marketplace', 'Agent / seller', 'Order date', 'Price paid', 'Mediator less', 'Refunded amount', 'Commission', 'Remarks'])
    expect(result.mapping.product).toBe(0)
    expect(result.mapping.platform).toBe(1)
    expect(result.mapping.mediator).toBe(2)
    expect(result.mapping.date_taken).toBe(3)
    expect(result.mapping.amount_paid).toBe(4)
    expect(result.mapping.less_amount).toBe(5)
    expect(result.mapping.refund_amount).toBe(6)
    expect(result.mapping.commission).toBe(7)
    expect(result.mapping.notes).toBe(8)
    expect(result.confidence.product).toBe('high')
  })

  it('suggests mappings from values when the sheet has no header row', () => {
    const rows = [
      ['1', 'Black Studio', '718', '568', '46278', 'AKG', '', 'pending', 'review', 'done', '150', 'done', 'flipkart review deal + social'],
      ['2', 'Maroon Suit', '704', '505', '46283', 'Ashif Ali', '', 'pending', 'rating', 'done', '199', 'done', ''],
      ['3', 'Blue Studio Pro', '718', '618', '46284', 'AKG', '', 'pending', 'review', 'done', '100', 'pending', 'Meesho review deal + pic and 2 days'],
    ]
    const result = suggestMappingsFromRows(rows)
    expect(result.mapping).toMatchObject({
      product: 1,
      amount_paid: 2,
      less_amount: 3,
      date_taken: 4,
      mediator: 5,
      payment_status: 7,
      deal_type: 8,
      review_status: 9,
      refund_amount: 10,
      form_status: 11,
      notes: 12,
    })
  })

  it('maps extra date columns by order when the sheet has no header row', () => {
    const rows = [
      ['1', 'Black Studio', '718', '568', '46278', 'AKG', '46290', 'done'],
      ['2', 'Maroon Suit', '704', '505', '46283', 'Ashif Ali', '46295', 'done'],
    ]
    const result = suggestMappingsFromRows(rows)
    expect(result.mapping.date_taken).toBe(4)
    expect(result.mapping.payment_received_on).toBe(6)
    expect(result.confidence.payment_received_on).toBe('medium')
  })

  it('remembers mappings per user and header set, including reordered columns', () => {
    const headers = ['Item name', 'Price paid', 'Order date']
    const mapping = { ...blankMapping(), product: 0, amount_paid: 1, date_taken: 2 }
    saveMapping(localStorage, 'user-a', headers, mapping)

    expect(loadMapping(localStorage, 'user-a', ['Order date', 'Item name', 'Price paid'])).toMatchObject({
      product: 1,
      amount_paid: 2,
      date_taken: 0,
    })
    expect(loadMapping(localStorage, 'user-b', headers)).toBeNull()
    expect(loadMapping(localStorage, 'user-a', ['Product', 'Paid', 'Date'])).toBeNull()
  })
})

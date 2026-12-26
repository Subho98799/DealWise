import { afterEach, describe, expect, it } from 'vitest'
import { STORAGE_PREFIX } from '../config/app'
import { blankMapping, headerSetKey, loadMapping, mergeUnmapped, saveMapping, suggestMappings, suggestMappingsFromRows } from './mapping'

afterEach(() => localStorage.clear())

describe('import column mapping', () => {
  it('maps Paid date to date taken and Return date to payment received on', () => {
    const result = suggestMappings(['Product', 'Paid date', 'Return date', 'Platform'])
    expect(result.mapping.date_taken).toBe(1)
    expect(result.mapping.payment_received_on).toBe(2)
    expect(result.mapping.amount_paid).toBeNull()
  })

  it('maps platform and payment received date headers without stealing other columns', () => {
    const result = suggestMappings(['Sr No', 'Product', 'Amount paid', 'Less', 'Date taken', 'Mediator', 'Platform Name', 'Payment status', 'Payment received date', 'Notes'])
    expect(result.mapping.platform).toBe(6)
    expect(result.mapping.payment_status).toBe(7)
    expect(result.mapping.payment_received_on).toBe(8)
    expect(result.mapping.date_taken).toBe(4)
    expect(suggestMappings(['App', 'Product', 'Amount paid']).mapping.platform).toBe(0)
  })

  it('matches partial header words only as whole words', () => {
    const result = suggestMappings(['Update notes', 'Product', 'Amount paid'])
    expect(result.mapping.notes).toBe(0)
    expect(result.mapping.date_taken).toBeNull()
  })

  it('uses cell values to tell payment status and payment date columns apart', () => {
    const headers = ['Product', 'Platforms', 'Payment Received', 'Payment Status']
    const rows = [
      ['Mouse', 'Amazon', '08/11/2026', 'received'],
      ['Lamp', 'Flipkart', '09/11/2026', 'pending'],
    ]
    const result = suggestMappings(headers, rows)
    expect(result.mapping.platform).toBe(1)
    expect(result.mapping.payment_received_on).toBe(2)
    expect(result.mapping.payment_status).toBe(3)

    const statusOnly = suggestMappings(['Product', 'Payment Received'], [['Mouse', 'Yes'], ['Lamp', 'No']])
    expect(statusOnly.mapping.payment_status).toBe(1)
    expect(statusOnly.mapping.payment_received_on).toBeNull()
  })

  it('fills fields from value-based mapping when a header is not recognised', () => {
    const headers = ['Product', 'Where', 'Date', 'Received when']
    const rows = [['Mouse', 'Amazon', '01/11/2026', '08/11/2026'], ['Lamp', 'Flipkart', '02/11/2026', '09/11/2026']]
    const result = mergeUnmapped(suggestMappings(headers, rows), suggestMappingsFromRows(rows))
    expect(result.mapping.platform).toBe(1)
    expect(result.mapping.payment_received_on).toBe(3)
  })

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

  it('detects platform columns with platform variants and blank date placeholders', () => {
    const rows = [
      ['1', 'Black Studio', '718', '568', '46278', 'AKG', 'Amazon India', 'done', 'review', 'done', '150', '-', '46290', 'note one'],
      ['2', 'Maroon Suit', '704', '505', '46283', 'Ashif Ali', 'Flipkart App', 'pending', 'rating', 'done', '199', '46285', '', 'note two'],
      ['3', 'Blue Studio Pro', '718', '618', '46284', 'AKG', 'Myntra', 'done', 'review', 'done', '100', 'N/A', '46295', 'note three'],
    ]
    const result = suggestMappingsFromRows(rows)
    expect(result.mapping.platform).toBe(6)
    expect(result.mapping.payment_received_on).toBe(12)
    expect(result.mapping.review_deadline).toBe(11)
  })

  it('detects platform columns with mixed platforms and picks the payment date by received status', () => {
    const rows = [
      ['1', 'Black Studio', '718', '568', '46278', 'AKG', 'Flipkart', 'received', 'done', 'done', '150', '46280.5', '46290', 'flipkart review deal + social'],
      ['2', 'Maroon Suit', '704', '505', '46283', 'Ashif Ali', 'Blinkit', 'pending', 'done', 'pending', '199', '46285', '', 'Meesho review deal + pic and 2 days'],
      ['3', 'Blue Studio Pro', '718', '618', '46284', 'AKG', 'Custom Store', 'received', 'done', 'done', '100', '46286', '46295', 'third long note about this deal'],
    ]
    const result = suggestMappingsFromRows(rows)
    expect(result.mapping.platform).toBe(6)
    expect(result.confidence.platform).toBe('medium')
    expect(result.mapping.payment_received_on).toBe(12)
    expect(result.mapping.review_deadline).toBe(11)
    expect(result.mapping.date_taken).toBe(4)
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

  it('fills unmapped fields from fresh suggestions for older saved mappings', () => {
    const headers = ['Product', 'Platform', 'Payment received date']
    const key = `${STORAGE_PREFIX}import-map:${encodeURIComponent('user-a')}:${encodeURIComponent(headerSetKey(headers))}`
    localStorage.setItem(key, JSON.stringify({ selected: { product: { header: 'product', occurrence: 0 }, platform: null, payment_received_on: null } }))
    const suggestion = suggestMappings(headers).mapping
    const loaded = loadMapping(localStorage, 'user-a', headers, suggestion)
    expect(loaded).toMatchObject({ product: 0, platform: 1, payment_received_on: 2 })
  })
})

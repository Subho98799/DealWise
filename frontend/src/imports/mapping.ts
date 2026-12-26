export const IMPORT_TARGETS = [
  ['product', 'Product'],
  ['platform', 'Platform'],
  ['mediator', 'Mediator'],
  ['deal_type', 'Deal type'],
  ['date_taken', 'Date taken'],
  ['amount_paid', 'Amount paid'],
  ['less_amount', 'Less'],
  ['refund_amount', 'Refund amount'],
  ['commission', 'Commission'],
  ['review_deadline', 'Review deadline'],
  ['refund_form_deadline', 'Refund form deadline'],
  ['refund_form_filled_on', 'Form filled on'],
  ['review_status', 'Review status'],
  ['form_status', 'Form status'],
  ['payment_status', 'Payment status'],
  ['payment_received_on', 'Payment received on'],
  ['notes', 'Notes'],
] as const

export type ImportField = (typeof IMPORT_TARGETS)[number][0]
export type ColumnMapping = Record<ImportField, number | null>
export type MappingConfidence = Record<ImportField, 'high' | 'medium' | 'none'>

const synonyms: Record<ImportField, string[]> = {
  product: ['product', 'product name', 'item', 'item name', 'name'],
  platform: ['platform', 'platform name', 'site', 'site name', 'website', 'marketplace', 'store', 'e commerce', 'ecommerce', 'app', 'channel', 'portal', 'platforms', 'market place', 'platfrom'],
  mediator: ['mediator', 'agent', 'seller', 'middleman', 'group'],
  deal_type: ['deal type', 'review type', 'type'],
  date_taken: ['date taken', 'order date', 'date', 'ordered on', 'purchase date', 'taken on', 'paid date', 'paid on'],
  amount_paid: ['amount paid', 'paid', 'price', 'amount', 'order amount', 'purchase price', 'cost'],
  less_amount: ['less', 'deduction', 'discount', 'cut', 'mediator less'],
  refund_amount: ['refund amount', 'refunded amount', 'refund', 'to receive', 'expected refund'],
  commission: ['commission', 'commission amount', 'fee'],
  review_deadline: ['review deadline', 'review by', 'review due'],
  refund_form_deadline: ['refund form deadline', 'form deadline', 'refund form due'],
  refund_form_filled_on: ['form filled on', 'form filled', 'form sent on', 'form submitted on', 'form submitted', 'refund form filled'],
  review_status: ['review status', 'reviewed'],
  form_status: ['form status', 'refund form status'],
  payment_status: ['payment status', 'refund status', 'payment received'],
  payment_received_on: ['payment received on', 'payment received date', 'payment received', 'payment received dt', 'payment recieved date', 'payment recieved on', 'payment recieved', 'payment recvd date', 'received on', 'received date', 'recieved on', 'recieved date', 'date received', 'return date', 'returned on', 'return on', 'date returned', 'payment date', 'date of payment', 'refund received date', 'refund received on'],
  notes: ['notes', 'note', 'remark', 'remarks', 'comment', 'comments'],
}

const normalizeHeader = (value: string) => value.slice(0, 512).toLocaleLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ')
const emptyMapping = (): ColumnMapping => Object.fromEntries(IMPORT_TARGETS.map(([field]) => [field, null])) as ColumnMapping
const emptyConfidence = (): MappingConfidence => Object.fromEntries(IMPORT_TARGETS.map(([field]) => [field, 'none'])) as MappingConfidence

const STATUS_TOKENS = new Set(['pending', 'done', 'submitted', 'received', 'disputed', 'yes', 'no', 'y', 'n', 'true', 'false', 'waiting', 'notyet', 'reviewed', 'posted', 'paid', 'refunded', 'completed', '✓', '✅', '❌'])
const DEAL_TYPE_TOKENS = new Set(['review', 'rating', 'rating only', 'only order', 'order only', 'photo review', 'review photo', 'photo', 'video review', 'review video', 'video', 'negative review', 'negative', 'other'])
const PLATFORM_TOKENS = new Set([
  'amazon', 'flipkart', 'myntra', 'meesho', 'ajio', 'nykaa', 'blinkit', 'zepto',
  'croma', 'tatacliq', 'tata cliq', 'jiomart', 'jio mart', 'snapdeal', 'instamart',
  'swiggy', 'zomato', 'dmart', 'firstcry', 'limeroad', 'shopclues', 'decathlon',
  'westside', 'pantaloons', 'zudio', 'lifestyle', 'reliance trends', 'reliance digital',
  'vijay sales', 'amazon fresh', 'amazon now', 'flipkart minutes', 'flipkart grocery',
  'nykaa fashion', 'nykaa man', 'ajio luxe', 'tira', 'purplle', 'mamaearth', '1mg',
  'tata 1mg', 'pharmeasy', 'netmeds', 'shopsy', 'bewakoof', 'snitch', 'souled store',
  'the souled store', 'rare rabbit', 'bombay shaving', 'minimalist', 'dot and key',
  'plix', 'kindlife', 'smytten', 'urbanic', 'berrylush', 'aacho', 'libas', 'indya',
  'soch', 'biba', 'aurelia', 'w for woman', 'zara', 'uniqlo', 'h and m', 'hm',
])
const tokenText = (value: string) => value.toLocaleLowerCase().replace(/[_\s]+/g, ' ').trim()
const isNumberCell = (value: string) => /^-?\d+(?:\.\d+)?$/.test(value)
const isDatePlaceholder = (value: string) => /^(?:-+|—|–|n\/?a|nil|none|0(?:\.0+)?)$/i.test(value.trim())
const isDateCell = (value: string) => {
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(value)) return true
  if (/^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/.test(value)) return true
  if (/^\d{1,2}[\s-][A-Za-z]{3,9}[\s-]\d{2,4}$/.test(value)) return true
  if (/^[A-Za-z]{3,9}[\s-]+\d{1,2},?[\s-]+\d{2,4}$/.test(value)) return true
  if (isNumberCell(value)) {
    const serial = Number(value)
    return serial >= 20000 && serial <= 80000
  }
  return false
}
const containsWords = (text: string, part: string) => ` ${text} `.includes(` ${part} `)
const compactText = (value: string) => value.replace(/\s+/g, '')

function matchesAlias(normalized: string, alias: string): boolean {
  if (alias === normalized) return true
  if (containsWords(normalized, alias) || containsWords(normalized, `${alias}s`) || containsWords(alias, normalized)) return true
  const compactAlias = compactText(alias)
  if (compactAlias.length < 8) return false
  const compactNormalized = compactText(normalized)
  return compactNormalized.includes(compactAlias) || compactAlias.includes(compactNormalized)
}

export function suggestMappings(headers: string[], rows: string[][] = []): { mapping: ColumnMapping; confidence: MappingConfidence } {
  const mapping = emptyMapping()
  const confidence = emptyConfidence()
  const candidates: { field: ImportField; column: number; score: number }[] = []
  headers.forEach((header, column) => {
    const normalized = normalizeHeader(header)
    if (!normalized) return
    const values = rows.map((row) => (row[column] ?? '').trim()).filter(Boolean)
    const dateLike = values.length > 0 && values.filter(isDateCell).length / values.length >= 0.6
    const statusLike = values.length > 0 && values.every((value) => STATUS_TOKENS.has(tokenText(value)))
    for (const [field] of IMPORT_TARGETS) {
      const aliases = synonyms[field].map(normalizeHeader)
      const exact = aliases.some((alias) => alias === normalized)
      const partialAliases = aliases.filter((alias) => matchesAlias(normalized, alias))
      let score = 0
      if (exact) score = 100
      else if (partialAliases.length && normalized.length >= 4) {
        score = 60 + Math.max(...partialAliases.map((alias) => alias.length))
      }
      if (!score) continue
      if (dateLike && field === 'payment_status') score -= 45
      if (statusLike && field === 'payment_received_on') score -= 45
      candidates.push({ field, column, score })
    }
  })
  candidates.sort((a, b) => b.score - a.score || a.column - b.column)
  const assignedColumns = new Set<number>()
  const assignedFields = new Set<ImportField>()
  for (const candidate of candidates) {
    if (assignedColumns.has(candidate.column) || assignedFields.has(candidate.field)) continue
    mapping[candidate.field] = candidate.column
    confidence[candidate.field] = candidate.score >= 100 ? 'high' : 'medium'
    assignedColumns.add(candidate.column)
    assignedFields.add(candidate.field)
  }
  return { mapping, confidence }
}

export function mergeUnmapped(
  suggested: { mapping: ColumnMapping; confidence: MappingConfidence },
  fallback: { mapping: ColumnMapping; confidence: MappingConfidence },
): { mapping: ColumnMapping; confidence: MappingConfidence } {
  const used = new Set(Object.values(suggested.mapping).filter((column): column is number => column !== null))
  for (const [field] of IMPORT_TARGETS) {
    const column = fallback.mapping[field]
    if (suggested.mapping[field] === null && column !== null && !used.has(column)) {
      suggested.mapping[field] = column
      suggested.confidence[field] = fallback.confidence[field]
      used.add(column)
    }
  }
  return suggested
}

type ColumnKind = 'date' | 'deal_type' | 'status' | 'number' | 'text'

function classifyColumn(values: string[]): ColumnKind {
  const meaningful = values.filter((value) => !isDatePlaceholder(value))
  if (!meaningful.length) return 'text'
  const lower = meaningful.map((value) => value.toLocaleLowerCase())
  const dates = meaningful.filter(isDateCell).length
  if (dates && dates / meaningful.length >= 0.8) return 'date'
  if (lower.filter((value) => DEAL_TYPE_TOKENS.has(tokenText(value))).length / meaningful.length >= 0.8) return 'deal_type'
  if (lower.filter((value) => STATUS_TOKENS.has(tokenText(value))).length / meaningful.length >= 0.8) return 'status'
  if (meaningful.filter(isNumberCell).length / meaningful.length >= 0.8) return 'number'
  return 'text'
}

// Guess columns from the cell values when a sheet has no header row.
export function suggestMappingsFromRows(rows: string[][]): { mapping: ColumnMapping; confidence: MappingConfidence } {
  const mapping = emptyMapping()
  const confidence = emptyConfidence()
  const assigned = new Set<number>()
  const assign = (field: ImportField, column: number, level: 'high' | 'medium') => {
    mapping[field] = column
    confidence[field] = level
    assigned.add(column)
  }
  const columnCount = rows.reduce((max, row) => Math.max(max, row.length), 0)
  const columns = Array.from({ length: columnCount }, (_, column) => {
    const values = rows.map((row) => (row[column] ?? '').trim()).filter(Boolean)
    const lower = values.map((value) => value.toLocaleLowerCase())
    return { column, values, lower, kind: values.length ? classifyColumn(values) : null }
  }).filter((entry): entry is typeof entry & { kind: ColumnKind } => entry.kind !== null)
  const ofKind = (kind: ColumnKind) => columns.filter((entry) => entry.kind === kind)

  const dateColumns = ofKind('date')
  if (dateColumns.length) assign('date_taken', dateColumns[0].column, dateColumns.length === 1 ? 'high' : 'medium')

  const dealTypeColumns = ofKind('deal_type')
  if (dealTypeColumns.length) assign('deal_type', dealTypeColumns[0].column, 'high')

  const statusColumns = ofKind('status')
  const statusRule = (tokens: string[]) => statusColumns.find((entry) => !assigned.has(entry.column) && entry.lower.some((value) => tokens.includes(tokenText(value))))
  const payment = statusRule(['received', 'disputed', 'refunded'])
  if (payment) assign('payment_status', payment.column, 'high')
  const form = statusRule(['submitted'])
  if (form) assign('form_status', form.column, 'high')
  const review = statusRule(['reviewed'])
  if (review) assign('review_status', review.column, 'high')
  const genericStatus = statusColumns.filter((entry) => !assigned.has(entry.column))
  for (const field of ['payment_status', 'review_status', 'form_status'] as const) {
    const entry = genericStatus.shift()
    if (mapping[field] === null && entry) assign(field, entry.column, 'medium')
  }

  const extraDateColumns = dateColumns.slice(1)
  if (extraDateColumns.length) {
    let paymentDate = extraDateColumns[0]
    if (mapping.payment_status !== null) {
      const received = new Set(['received', 'paid', 'refunded', 'completed', 'done', 'yes', 'y', 'true', '✓', '✅'])
      const pending = new Set(['pending', 'waiting', 'notyet', 'not yet', 'no', 'n', 'false', 'disputed'])
      let bestScore = 0
      for (const entry of extraDateColumns) {
        let score = 0
        for (const row of rows) {
          if (!isDateCell((row[entry.column] ?? '').trim())) continue
          const status = tokenText(row[mapping.payment_status] ?? '')
          if (received.has(status)) score += 1
          else if (pending.has(status)) score -= 1
        }
        if (score > bestScore) {
          bestScore = score
          paymentDate = entry
        }
      }
    }
    assign('payment_received_on', paymentDate.column, 'medium')
    const restDateColumns = extraDateColumns.filter((entry) => entry.column !== paymentDate.column)
    const extraDateFields = ['review_deadline', 'refund_form_deadline', 'refund_form_filled_on'] as const
    extraDateFields.forEach((field, index) => {
      const entry = restDateColumns[index]
      if (entry) assign(field, entry.column, 'medium')
    })
  }

  const isIndexColumn = (values: string[]) => values.length > 1 && values.every((value, index) => /^\d+$/.test(value) && Number(value) === index + 1)
  const numericColumns = ofKind('number').filter((entry) => !assigned.has(entry.column) && !isIndexColumn(entry.values))
  let best: { paid: number; less: number; refund: number; checked: number } | null = null
  for (const paid of numericColumns) for (const less of numericColumns) for (const refund of numericColumns) {
    if (paid === less || paid === refund || less === refund) continue
    let checked = 0
    let matched = 0
    for (const row of rows) {
      const p = (row[paid.column] ?? '').trim()
      const l = (row[less.column] ?? '').trim()
      const r = (row[refund.column] ?? '').trim()
      if (!p || !l || !r || !isNumberCell(p) || !isNumberCell(l) || !isNumberCell(r)) continue
      checked += 1
      if (Math.abs(Number(p) - Number(l) - Number(r)) < 0.01) matched += 1
    }
    if (checked >= 2 && matched / checked >= 0.8 && (!best || matched / checked > best.checked)) {
      best = { paid: paid.column, less: less.column, refund: refund.column, checked: matched / checked }
    }
  }
  if (best) {
    assign('amount_paid', best.paid, 'high')
    assign('less_amount', best.less, 'high')
    assign('refund_amount', best.refund, 'high')
  } else if (numericColumns.length) {
    const largest = numericColumns.reduce((top, entry) => {
      const sum = entry.values.reduce((total, value) => total + Number(value), 0)
      const topSum = top.values.reduce((total, value) => total + Number(value), 0)
      return sum > topSum ? entry : top
    })
    assign('amount_paid', largest.column, 'medium')
  }

  const textColumns = ofKind('text').filter((entry) => !assigned.has(entry.column))
  const matchesPlatform = (value: string) => {
    const text = tokenText(value)
    if (PLATFORM_TOKENS.has(text)) return true
    return text.split(/[^a-z0-9]+/).some((word) => PLATFORM_TOKENS.has(word))
  }
  const platformScores = textColumns.map((entry) => {
    const platformValues = entry.values.filter((value) => !isDatePlaceholder(value))
    if (!platformValues.length) return { entry, matched: 0, averageLength: 0, ratio: 0 }
    const matched = platformValues.filter(matchesPlatform).length
    const averageLength = platformValues.reduce((total, value) => total + value.length, 0) / platformValues.length
    return { entry, matched, averageLength, ratio: matched / platformValues.length }
  }).filter(({ matched, ratio, averageLength }) => matched > 0 && ratio >= 0.6 && averageLength <= 25)
  platformScores.sort((a, b) => b.ratio - a.ratio || b.matched - a.matched)
  const platform = platformScores[0]
  if (platform) assign('platform', platform.entry.column, platform.ratio === 1 ? 'high' : 'medium')
  const remainingText = textColumns.filter((entry) => !assigned.has(entry.column))
  const averageLength = (entry: typeof remainingText[number]) => entry.values.reduce((total, value) => total + value.length, 0) / entry.values.length
  if (remainingText.length >= 3) {
    const notes = remainingText.reduce((longest, entry) => averageLength(entry) > averageLength(longest) ? entry : longest)
    if (averageLength(notes) >= 25) assign('notes', notes.column, 'medium')
  }
  const rest = remainingText.filter((entry) => !assigned.has(entry.column))
  if (rest.length) assign('product', rest[0].column, 'medium')
  if (rest.length > 1) assign('mediator', rest[1].column, 'medium')
  return { mapping, confidence }
}

export function headerSetKey(headers: string[]): string {
  const canonical = headers.map(normalizeHeader).sort().join('\u001f')
  let hash = 14695981039346656037n
  const mask = (1n << 64n) - 1n
  for (let index = 0; index < canonical.length; index += 1) {
    hash ^= BigInt(canonical.charCodeAt(index))
    hash = (hash * 1099511628211n) & mask
  }
  return `${headers.length}-${hash.toString(36)}`
}

const MAPPING_VERSION = 3

export function saveMapping(storage: Storage, userId: string, headers: string[], mapping: ColumnMapping): void {
  const key = `${STORAGE_PREFIX}import-map:${encodeURIComponent(userId)}:${encodeURIComponent(headerSetKey(headers))}`
  const selected = Object.fromEntries(IMPORT_TARGETS.map(([field]) => {
    const column = mapping[field]
    if (column === null || column >= headers.length) return [field, null]
    const normalized = normalizeHeader(headers[column])
    const occurrence = headers.slice(0, column).filter((header) => normalizeHeader(header) === normalized).length
    return [field, normalized.length <= 512 ? { header: normalized, occurrence } : null]
  }))
  try {
    storage.setItem(key, JSON.stringify({ version: MAPPING_VERSION, selected }))
  } catch {
    // Mapping persistence is optional; importing still works when local storage is full or disabled.
  }
}

export function loadMapping(storage: Storage, userId: string, headers: string[], fallback?: ColumnMapping): ColumnMapping | null {
  const key = `${STORAGE_PREFIX}import-map:${encodeURIComponent(userId)}:${encodeURIComponent(headerSetKey(headers))}`
  try {
    const saved = JSON.parse(storage.getItem(key) ?? 'null') as { version?: number; selected?: Partial<Record<ImportField, { header: string; occurrence: number } | null>> } | null
    if (!saved || typeof saved !== 'object') return null
    const legacy = saved.version !== MAPPING_VERSION
    const selected = saved.selected ?? {}
    return Object.fromEntries(IMPORT_TARGETS.map(([field]) => {
      if (!(field in selected)) return [field, fallback?.[field] ?? null]
      const value = selected[field]
      if (!value) return [field, legacy ? fallback?.[field] ?? null : null]
      const matches = headers.map((header, index) => ({ header: normalizeHeader(header), index })).filter((entry) => entry.header === value.header)
      return [field, matches[value.occurrence]?.index ?? null]
    })) as ColumnMapping
  } catch {
    return null
  }
}

export function blankMapping(): ColumnMapping {
  return emptyMapping()
}

import { STORAGE_PREFIX } from '../config/app'

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db, local, openFor, wipeLocal } from '../data/db'
import { enqueue, pendingOps, repairRejectedDeals } from '../data/outbox'
import { createDeal, updateDeal } from '../data/mutations'
import { SyncEngine } from './engine'
import { ApiError, TimeoutError } from '../lib/api'
import type { Deal } from '../data/types'

type Call = { path: string; init?: { json?: { ops: { op_id: string; id: string; data: Record<string, unknown> }[] } } }

function fakeServer() {
  const seen = new Set<string>()
  const calls: Call[] = []
  const state = { rejectNext: null as string | null, fail: null as Error | null, extraFields: new Set<string>(), deals: [] as Deal[] }
  const fetcher = vi.fn(async (path: string, init?: Call['init']) => {
    calls.push({ path, init })
    if (state.fail) throw state.fail
    if (path === '/api/sync/push') {
      return { results: init!.json!.ops.map((o) => {
        if (state.rejectNext) { const reason = state.rejectNext; state.rejectNext = null; return { op_id: o.op_id, status: 'rejected', reason } }
        const extra = Object.keys(o.data).find((key) => state.extraFields.has(key))
        if (extra) return { op_id: o.op_id, status: 'rejected', reason: `${extra}: Extra inputs are not permitted` }
        const dup = seen.has(o.op_id); seen.add(o.op_id)
        return { op_id: o.op_id, status: dup ? 'duplicate' : 'applied', id: o.id }
      }) }
    }
    return { server_time: '2026-06-10T00:00:00Z', deals: state.deals, mediators: [], deleted: { deals: [], mediators: [] }, next_cursor: null }
  })
  return { fetcher, calls, state }
}

const setOnline = (v: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => v })

function makeDeal(id: string): Deal {
  return {
    id, client_id: id, product: `Deal ${id}`, platform: null, mediator_id: null, mediator_name: null,
    deal_type: 'review', date_taken: '2026-06-10', amount_paid: '1.00', less_amount: '0.00', refund_amount: '0.00', commission: '0.00',
    review_deadline: null, refund_form_deadline: null, refund_form_filled_on: null, review_status: 'pending', form_status: 'pending',
    payment_status: 'pending', payment_received_on: null, notes: null,
    created_at: '2026-06-10T00:00:00Z', updated_at: '2026-06-10T00:00:00Z',
  }
}

beforeEach(async () => { await wipeLocal(); await openFor('user-a'); setOnline(true) })

describe('outbox', () => {
  it('keeps operations in creation order with unique op_ids', async () => {
    const d = await createDeal({ product: 'First', date_taken: '2026-06-10', mediator_name: 'Ravi' })
    await updateDeal(d.id, { product: 'Second' })
    const ops = await pendingOps()
    expect(ops.map((o) => `${o.type}:${o.op}`)).toEqual(['mediator:upsert', 'deal:upsert', 'deal:upsert'])
    expect(new Set(ops.map((o) => o.op_id)).size).toBe(3)
    expect(ops[2].data).toMatchObject({ product: 'Second', date_taken: '2026-06-10', review_status: 'pending' })
    expect(ops[2].data).not.toHaveProperty('refund_amount')
    expect(ops[2].client_id).toBe(d.client_id)
    expect((await db.deals.get(d.id))?.product).toBe('Second') // applied locally first
  })
})

describe('sync engine', () => {
  it('stays pending while offline, then pushes in order once online; re-sending the same op is idempotent', async () => {
    const srv = fakeServer()
    const engine = new SyncEngine(srv.fetcher as never)
    await enqueue({ type: 'deal', op: 'upsert', id: 'a', data: { product: 'A' } })
    await enqueue({ type: 'deal', op: 'upsert', id: 'b', data: { product: 'B' } })
    setOnline(false)
    await engine.sync()
    expect(engine.status).toMatchObject({ state: 'offline', pending: 2 })
    expect(srv.fetcher).not.toHaveBeenCalled()
    setOnline(true)
    const ops = await pendingOps()
    await engine.sync()
    expect(srv.calls[0].init!.json!.ops.map((o) => o.id)).toEqual(['a', 'b'])
    expect(engine.status).toMatchObject({ state: 'synced', pending: 0 })
    // a lost response means the same op_ids are sent again: server answers duplicate, op is cleared
    await db.outbox.bulkAdd(ops.map(({ seq: _s, ...o }) => o))
    await engine.sync()
    expect(await db.outbox.count()).toBe(0)
  })

  it('marks only explicit server rejections as needing attention; stale means server wins', async () => {
    const srv = fakeServer()
    const engine = new SyncEngine(srv.fetcher as never)
    await enqueue({ type: 'deal', op: 'upsert', id: 'a', data: { product: '' } })
    srv.state.rejectNext = 'product: String should have at least 1 character'
    await engine.sync()
    expect(engine.status).toMatchObject({ state: 'attention', rejected: 1, pending: 0 })
    expect((await db.outbox.toArray())[0]).toMatchObject({ status: 'rejected', reason: expect.stringContaining('product') })
    await db.outbox.clear()
    await enqueue({ type: 'deal', op: 'upsert', id: 'b', data: { product: 'old' } })
    srv.state.rejectNext = 'stale: a newer version exists on the server'
    await engine.sync()
    expect(await db.outbox.count()).toBe(0)
    expect(engine.status.state).toBe('synced')
  })

  it('a re-saved deal snapshot clears older rejected edits for the same deal', async () => {
    const srv = fakeServer()
    const engine = new SyncEngine(srv.fetcher as never)
    await enqueue({ type: 'deal', op: 'upsert', id: 'a', data: { review_status: 'done' } })
    srv.state.rejectNext = 'missing: the server has no copy of this deal; open it and save again'
    await engine.sync()
    expect(engine.status).toMatchObject({ state: 'attention', rejected: 1 })

    await db.deals.put(makeDeal('a'))
    await updateDeal('a', { product: 'Horlicks' })
    await engine.sync()

    expect(await db.outbox.count()).toBe(0)
    expect(engine.status).toMatchObject({ state: 'synced', rejected: 0 })
    const pushed = srv.calls.filter((call) => call.path === '/api/sync/push').at(-1)!.init!.json!.ops.filter((o) => o.id === 'a')
    expect(pushed.at(-1)!.data).toMatchObject({ product: 'Horlicks', date_taken: '2026-06-10', amount_paid: '1.00' })
  })

  it('strips fields unknown to an older server and retries instead of needing attention', async () => {
    const srv = fakeServer()
    srv.state.extraFields.add('refund_form_filled_on')
    const engine = new SyncEngine(srv.fetcher as never)
    const d = await createDeal({ product: 'Old server deal', date_taken: '2026-06-10' })
    await engine.sync()
    expect(await db.outbox.count()).toBe(0)
    expect(engine.status).toMatchObject({ state: 'synced', pending: 0, rejected: 0 })
    const pushes = srv.calls.filter((call) => call.path === '/api/sync/push')
    expect(pushes).toHaveLength(2)
    expect(pushes[1].init!.json!.ops.find((o) => o.id === d.id)!.data).not.toHaveProperty('refund_form_filled_on')
  })

  it('heals rejected edits from an older server once repaired', async () => {
    const srv = fakeServer()
    srv.state.extraFields.add('refund_form_filled_on')
    const engine = new SyncEngine(srv.fetcher as never)
    const deal = makeDeal('a')
    await db.deals.put(deal)
    await db.outbox.add({
      op_id: crypto.randomUUID(), type: 'deal', op: 'upsert', id: 'a', client_id: 'a',
      data: { ...deal, refund_form_filled_on: null }, client_updated_at: new Date().toISOString(),
      status: 'rejected', reason: 'refund_form_filled_on: Extra inputs are not permitted', label: deal.product,
    })
    expect(await repairRejectedDeals()).toEqual([deal.product])
    await engine.sync()
    expect(await db.outbox.count()).toBe(0)
    expect(engine.status).toMatchObject({ state: 'synced', pending: 0, rejected: 0 })
  })

  it('keeps a newer local field when an older server omits it from pulled deals', async () => {
    const srv = fakeServer()
    const full = { ...makeDeal('a'), refund_form_filled_on: '2026-06-12' }
    const { refund_form_filled_on: _missing, ...olderShape } = full
    srv.state.deals = [olderShape as Deal]
    await db.deals.put(full)
    const engine = new SyncEngine(srv.fetcher as never)
    await engine.sync()
    expect((await db.deals.get('a'))?.refund_form_filled_on).toBe('2026-06-12')
    srv.state.deals = [{ ...full, refund_form_filled_on: null }]
    await engine.sync()
    expect((await db.deals.get('a'))?.refund_form_filled_on).toBeNull()
  })

  it('repairs stuck rejected deal edits into one full snapshot', async () => {
    const srv = fakeServer()
    const engine = new SyncEngine(srv.fetcher as never)
    const deal = makeDeal('a')
    await db.deals.put(deal)
    for (let i = 0; i < 3; i++) {
      await enqueue({ type: 'deal', op: 'upsert', id: 'a', data: { review_status: 'done' } })
      srv.state.rejectNext = 'product: Field required'
      await engine.sync()
    }
    expect(await db.outbox.where('status').equals('rejected').count()).toBe(3)

    expect(await repairRejectedDeals()).toEqual([deal.product])

    const ops = await pendingOps()
    expect(ops).toHaveLength(1)
    expect(ops[0].data).toMatchObject({ product: deal.product, date_taken: '2026-06-10' })
    await engine.sync()
    expect(await db.outbox.count()).toBe(0)
    expect(engine.status).toMatchObject({ state: 'synced', rejected: 0 })
  })

  it('drops rejected deal edits whose deal is gone locally', async () => {
    await db.outbox.add({
      op_id: crypto.randomUUID(), type: 'deal', op: 'upsert', id: 'missing-deal', data: { product: 'Gone' },
      client_updated_at: new Date().toISOString(), status: 'rejected', reason: 'product: Field required', label: 'Gone',
    })

    expect(await repairRejectedDeals()).toEqual([])
    expect(await db.outbox.count()).toBe(0)
  })

  it('notifies the user when a stale offline deal edit loses to the server', async () => {
    const srv = fakeServer()
    const engine = new SyncEngine(srv.fetcher as never)
    const current = makeDeal('stale-deal')
    current.product = 'Coffee grinder'
    await db.deals.put(current)
    await enqueue({ type: 'deal', op: 'upsert', id: current.id, data: { product: current.product } })
    const notice = vi.fn()
    engine.subscribeSuperseded(notice)
    srv.state.rejectNext = 'stale: a newer version exists on the server'

    await engine.sync()

    expect(notice).toHaveBeenCalledWith({ product: 'Coffee grinder', dealId: 'stale-deal' })
    expect(engine.status.state).toBe('synced')
  })

  it('applies every page over 1200 rows and stays syncing until the final page is applied', async () => {
    const all = Array.from({ length: 1201 }, (_, index) => makeDeal(`deal-${index}`))
    let releaseSecondPage!: () => void
    let signalSecondPage!: () => void
    const secondPage = new Promise<void>((resolve) => { signalSecondPage = resolve })
    const secondPageGate = new Promise<void>((resolve) => { releaseSecondPage = resolve })
    const calls: string[] = []
    const fetcher = vi.fn(async (path: string) => {
      calls.push(path)
      const cursor = new URL(path, 'http://local').searchParams.get('cursor')
      const start = cursor ? Number(cursor.slice(1)) : 0
      if (start === 500) { signalSecondPage(); await secondPageGate }
      return {
        server_time: '2026-06-10T00:00:00Z',
        deals: all.slice(start, start + 500),
        mediators: [],
        deleted: { deals: [], mediators: [] },
        next_cursor: start + 500 < all.length ? `c${start + 500}` : null,
      }
    })
    const engine = new SyncEngine(fetcher as never)
    const syncing = engine.sync()
    await secondPage

    expect(engine.status.state).toBe('syncing')
    expect(await db.deals.count()).toBe(500)
    expect(await db.meta.get('cursor')).toBeUndefined()
    releaseSecondPage()
    await syncing

    expect(calls).toHaveLength(3)
    expect(calls[1]).toContain('cursor=c500')
    expect(await db.deals.count()).toBe(1201)
    expect(new Set((await db.deals.toArray()).map((deal) => deal.id)).size).toBe(1201)
    expect(engine.status.state).toBe('synced')
  })

  it('a cold-start timeout or network error never fails operations and retries with backoff', async () => {
    const srv = fakeServer()
    const engine = new SyncEngine(srv.fetcher as never, { wakingAfterMs: 0, debounceMs: 10, intervalMs: 60_000, retryBaseMs: 50 })
    await enqueue({ type: 'deal', op: 'upsert', id: 'a', data: { product: 'A' } })
    srv.state.fail = new TimeoutError('slow')
    await engine.sync()
    expect(engine.status).toMatchObject({ state: 'waking', pending: 1, rejected: 0 })
    expect((await db.outbox.toArray())[0].status).toBe('pending')
    srv.state.fail = null
    await new Promise((r) => setTimeout(r, 400)) // first backoff step (scaled down from 2 s)
    expect(await db.outbox.count()).toBe(0)
    expect(engine.status.state).toBe('synced')
    engine.stop()
  })

  it('a 401 stops and asks for login without touching the outbox', async () => {
    const srv = fakeServer()
    const engine = new SyncEngine(srv.fetcher as never)
    const onUnauth = vi.fn()
    engine.onUnauthorized = onUnauth
    await enqueue({ type: 'deal', op: 'upsert', id: 'a', data: { product: 'A' } })
    srv.state.fail = new ApiError(401, 'not_authenticated', 'Please log in.')
    await engine.sync()
    expect(onUnauth).toHaveBeenCalled()
    expect(await db.outbox.count()).toBe(1)
  })
})

describe('account safety', () => {
  it('wipes everything on logout', async () => {
    await createDeal({ product: 'Secret', date_taken: '2026-06-10', mediator_name: 'Ravi' })
    local.set('me', '{"id":"user-a"}')
    await wipeLocal()
    expect(await db.deals.count()).toBe(0)
    expect(await db.mediators.count()).toBe(0)
    expect(await db.outbox.count()).toBe(0)
    expect(local.get('me')).toBeNull()
  })
  it('wipes the previous owner on account switch', async () => {
    await createDeal({ product: 'A secret', date_taken: '2026-06-10' })
    await openFor('user-b')
    expect(await db.deals.count()).toBe(0)
    await openFor('user-b')
    await createDeal({ product: 'B deal', date_taken: '2026-06-10' })
    await openFor('user-b')
    expect(await db.deals.count()).toBe(1) // same user keeps their data
  })
})

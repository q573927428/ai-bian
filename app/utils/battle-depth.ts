// ==================== 可见盘口战线与同价档增量 ====================
import type { OrderBookSnapshot } from '../../types/order-book'

/** 将可见买盘挂单金额占比映射到 420 宽的画布，不做视觉放大。 */
export function battleLine(share: number) { return 420 * share }

/** 仅按当前对称观察区内的买卖挂单金额分配出兵预算，与主动成交和战线位置无关。 */
export function deploymentProfile(book: { buy: number; sell: number }, bid: boolean, speed: number) {
  const total = book.buy + book.sell
  const edge = total > 0 ? (book.buy - book.sell) / total * (bid ? 1 : -1) : 0
  // 2 个百分点以内忽略噪声；中等优势拉开两侧节奏，强势封顶，弱侧仍可出兵。
  // 两侧频率系数之和恒为 2，只重新分配展示机会，不增加总体出兵预算。
  const bias = Math.sign(edge) * Math.tanh(3.5 * Math.max(0, Math.abs(edge) - 0.02))
  return {
    interval: 1350 / (Math.min(1, speed) * (1 + 0.65 * bias)),
    strongestShare: 0.5 + 0.32 * bias
  }
}

/** 在快照实际覆盖范围内，取中间价两侧等宽区间（最多各 0.5%）。 */
export function battleDepth(book: OrderBookSnapshot) {
  const mid = ((book.bids[0]?.[0] ?? NaN) + (book.asks[0]?.[0] ?? NaN)) / 2
  if (book.status !== 'live' || !book.coverage || !Number.isFinite(mid)) return null
  const radius = Math.min(mid * 0.005, mid - book.coverage.lower, book.coverage.upper - mid)
  if (!(radius > 0)) return null
  const lower = mid - radius, upper = mid + radius
  const amounts = (levels: [number, number][]) => new Map(levels.filter(([p]) => p >= lower && p <= upper).map(([p, q]) => [p, p * q]))
  const bids = amounts(book.bids), asks = amounts(book.asks)
  const sum = (levels: Map<number, number>) => [...levels.values()].reduce((a, b) => a + b, 0)
  const buy = sum(bids), sell = sum(asks)
  if (!(buy + sell > 0)) return null
  return { lower, upper, bids, asks, buy, sell, share: buy / (buy + sell),
    imbalancePercent: (buy-sell)/(buy+sell)*100, symbol: book.symbol, time: book.updatedAt }
}

/** 仅比较两帧共有的可见价格区间，避免将进入观察区的存量误作增挂。 */
export function battleAdvances(prev: ReturnType<typeof battleDepth>, next: ReturnType<typeof battleDepth>) {
  const moves: { bid: boolean; amount: number; price: number }[] = []
  if (!prev || !next || prev.symbol !== next.symbol || next.time <= prev.time || next.time - prev.time > 10000) return moves
  for (const bid of [true, false]) {
    const key = bid ? 'bids' : 'asks'
    for (const [price, total] of next[key]) {
      if (price < prev.lower || price > prev.upper) continue
      const amount = total - (prev[key].get(price) ?? 0)
      if (amount > 0) moves.push({ bid, amount, price })
    }
  }
  // 旗帜是坦克的大额标记，不单列兵种，否则带旗坦克仍会和普通坦克挤占两个名额。
  const kind = (amount: number) => amount < 10000 ? 0 : amount < 50000 ? 1 : 2
  return [true, false].flatMap(bid => {
    const ranked = moves.filter(m => m.bid === bid).sort((a,b) => b.amount-a.amount)
    const first = ranked[0]
    if (!first || !ranked[1]) return ranked
    // 首位保留最大增挂；次位从其他实际出现的兵种中选一种，并取该兵种最大增挂。
    const alternatives = [0,1,2].filter(k => k !== kind(first.amount))
      .map(k => ranked.find(m => kind(m.amount) === k)).filter(m => m !== undefined)
    const second = alternatives[Math.floor(Math.random()*alternatives.length)] ?? ranked[1]
    return [first, second]
  })
}

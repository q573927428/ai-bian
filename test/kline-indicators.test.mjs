// ==================== K 线工作台副图测试 ====================
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_KLINE_INDICATORS, KLINE_INDICATORS, KLINE_WORKSPACE_PERIODS, MAX_KLINE_INDICATORS,
  getKlineIndicatorSeries, toggleKlineIndicator
} from '../app/utils/kline-indicators.ts'
import { calculateAdxChartSeries } from '../app/utils/adx-chart-series.ts'
import { calculateErChartSeries } from '../app/utils/er-chart-series.ts'
import { createIndicatorPane, createIndicatorPanes } from '../app/components/kline-chart/utils/indicator-pane.ts'
import { alignToKlineTime } from '../app/components/kline-chart/utils/kline-formatters.ts'

const step = 900
const start = 1_760_000_400
const bars = Array.from({ length: 70 }, (_, i) => {
  const close = 100 + i + Math.sin(i) * 4
  return { t: start + i * step, o: close - 1, h: close + 2, l: close - 2, c: close, v: 50, q: 100, bq: i % 2 ? 40 : 65 }
})
const now = (start + 69.5 * step) * 1000

test('默认按 DMI、RSI、MACD 排列，所有副图仍与 K 线对齐', () => {
  assert.deepEqual(DEFAULT_KLINE_INDICATORS, ['DMI', 'RSI', 'MACD'])
  assert.deepEqual(KLINE_INDICATORS, ['CVD', 'DELTA', 'DMI', 'RSI', 'ER20', 'MACD'])
  for (const indicator of KLINE_INDICATORS) {
    for (const series of getKlineIndicatorSeries(indicator, bars, '15m', now)) {
      assert.equal(series.values.length, bars.length, indicator)
      assert.ok(Number.isFinite(series.values.at(-1)), indicator)
    }
  }
  assert.deepEqual(getKlineIndicatorSeries('MACD', bars, '15m').map(({ label, kind }) => [label, kind]),
    [['MACD', 'histogram'], ['DIF', 'line'], ['DEA', 'line']])
})

test('最多选三个；满额不替换，取消后可以补选，也可以清空', () => {
  assert.equal(MAX_KLINE_INDICATORS, 3)
  const defaults = DEFAULT_KLINE_INDICATORS
  assert.equal(toggleKlineIndicator(defaults, 'CVD'), defaults)
  const two = toggleKlineIndicator(defaults, 'RSI')
  assert.deepEqual(two, ['DMI', 'MACD'])
  assert.deepEqual(toggleKlineIndicator(two, 'CVD'), ['DMI', 'MACD', 'CVD'])
  const empty = toggleKlineIndicator(toggleKlineIndicator(two, 'DMI'), 'MACD')
  assert.deepEqual(empty, [])
  assert.deepEqual(toggleKlineIndicator(empty, 'ER20'), ['ER20'])
})

test('三个副图各自建轴并同步行情，增删不重建剩余分区', () => {
  const main = { setStretchFactor() {} }
  const panes = [main]
  const chart = {
    panes: () => panes,
    addPane(preserve) {
      assert.equal(preserve, true)
      const pane = {
        series: [],
        paneIndex: () => panes.indexOf(pane),
        setStretchFactor() {},
        priceScale: () => ({ applyOptions() {} }),
        addSeries(_type, options) {
          const series = {
            pane, options,
            setData(data) { this.data = data },
            update(point) { this.data[this.data.length - 1] = point },
            applyOptions(patch) { Object.assign(this.options, patch) }
          }
          pane.series.push(series)
          return series
        }
      }
      panes.push(pane)
      return pane
    },
    removeSeries(series) { series.pane.series.splice(series.pane.series.indexOf(series), 1) },
    removePane(index) {
      assert.ok(index > 0)
      assert.equal(panes[index].series.length, 0)
      panes.splice(index, 1)
    }
  }
  const group = createIndicatorPanes(chart, new Set(['ADX']))
  assert.equal(group.update(DEFAULT_KLINE_INDICATORS, bars, '15m'), true)
  const [, dmi, rsi, macd] = panes
  assert.deepEqual([dmi, rsi, macd].map(pane => pane.series.map(series => series.options.title)),
    [['ADX', '+DI', '-DI'], ['RSI'], ['MACD', 'DIF', 'DEA']])
  const liveBars = bars.map(bar => ({ ...bar }))
  assert.equal(group.update(DEFAULT_KLINE_INDICATORS, liveBars, '15m'), false)
  liveBars.at(-1).c += 1
  assert.equal(group.update(DEFAULT_KLINE_INDICATORS, liveBars, '15m'), false)
  for (const [index, indicator] of DEFAULT_KLINE_INDICATORS.entries()) {
    const expected = getKlineIndicatorSeries(indicator, liveBars, '15m')
    panes[index + 1].series.forEach((series, line) => {
      assert.equal(series.data.at(-1).time, liveBars.at(-1).t)
      assert.equal(series.data.at(-1).value, expected[line].values.at(-1))
    })
  }
  assert.equal(group.update(['RSI', 'MACD', 'CVD', 'DELTA'], bars, '15m'), true)
  assert.deepEqual([...group.panes.keys()], ['RSI', 'MACD', 'CVD'])
  assert.equal(panes[1], rsi)
  assert.equal(panes[2], macd)
  assert.equal(panes.length, 4)
  assert.equal(group.update([], bars, '15m'), true)
  assert.deepEqual(panes, [main])
  assert.equal(group.update(['DMI'], bars, '15m'), true)
  assert.equal(panes[1].series[0].options.visible, false)
})

test('工作台开放周线，所有副图指标均按实际周线间隔计算', () => {
  assert.deepEqual(KLINE_WORKSPACE_PERIODS, ['5m', '15m', '1h', '4h', '1d', '1w'])
  const week = 604_800
  const monday = Date.parse('2025-01-06T00:00:00Z') / 1000
  const weeklyBars = bars.map((bar, index) => ({ ...bar, t: monday + index * week }))
  const weeklyNow = (monday + 69.5 * week) * 1000
  for (const indicator of KLINE_INDICATORS) {
    const series = getKlineIndicatorSeries(indicator, weeklyBars, '1w', weeklyNow)
    assert.deepEqual(series, getKlineIndicatorSeries(indicator, bars, '15m', now), indicator)
  }
})

test('周线在 UTC 周一切换，不会因 Unix 纪元起于周四而追加错误的周线', () => {
  const monday = Date.parse('2025-11-17T00:00:00Z')
  assert.equal(alignToKlineTime(monday - 1, '1w'), monday / 1000 - 604_800)
  assert.equal(alignToKlineTime(monday, '1w'), monday / 1000)
  assert.equal(alignToKlineTime(Date.parse('2025-11-20T00:00:00Z'), '1w'), monday / 1000)
  assert.equal(alignToKlineTime(monday + 299_999, '5m'), monday / 1000)
  assert.equal(alignToKlineTime(monday + 300_000, '5m'), monday / 1000 + 300)
})

test('CVD / DELTA 使用主动成交额，缺失时留空并重置累计', () => {
  const sample = [bars[0], bars[1], { ...bars[2], bq: undefined }, bars[3]]
  assert.deepEqual(getKlineIndicatorSeries('DELTA', sample, '15m')[0].values, [30, -20, null, -20])
  assert.deepEqual(getKlineIndicatorSeries('CVD', sample, '15m')[0].values, [30, 10, null, -20])
})

test('DMI 同时输出 ADX、+DI、-DI，保留相同的预热和缺口', () => {
  const sample = bars.filter((_, index) => index !== 35)
  const expected = calculateAdxChartSeries(sample, step)
  const lines = getKlineIndicatorSeries('DMI', sample, '15m')
  assert.deepEqual(lines.map(({ label, kind, lineWidth }) => [label, kind, lineWidth]),
    [['ADX', 'line', 2], ['+DI', 'line', 1], ['-DI', 'line', 1]])
  for (const [index, key] of ['adx', 'pdi', 'mdi'].entries()) {
    const { values } = lines[index]
    assert.deepEqual(values, expected.map(point => point?.[key] ?? null))
    assert.equal(values[0], null)
    assert.equal(values[35], null)
    assert.ok(Number.isFinite(values.at(-1)))
  }
})

test('DMI 三线共用右轴，图例可单独隐藏曲线并在切回时保留设置', () => {
  const active = new Set()
  const pane = {
    setStretchFactor() {},
    priceScale: () => ({ applyOptions() {} }),
    addSeries(_type, options) {
      const series = {
        options,
        writes: 0,
        setData() { this.writes++ },
        applyOptions(patch) { Object.assign(this.options, patch) }
      }
      active.add(series)
      return series
    }
  }
  const chart = { addPane: () => pane, panes: () => [], removeSeries: series => active.delete(series) }
  const indicatorPane = createIndicatorPane(chart, new Set())
  const visibility = () => [...active].map(series => series.options.visible)
  indicatorPane.update('DMI', bars, '15m')
  assert.deepEqual([...active].map(series => series.options.priceScaleId), ['right', 'right', 'right'])
  assert.deepEqual(visibility(), [true, true, true])

  const original = [...active]
  indicatorPane.setHiddenDmiLines(new Set(['+DI', '-DI']))
  assert.deepEqual(visibility(), [true, false, false])
  assert.deepEqual([...active], original)
  assert.deepEqual(original.map(series => series.writes), [1, 1, 1])

  indicatorPane.update('MACD', bars, '15m')
  indicatorPane.update('DMI', bars, '15m')
  assert.deepEqual(visibility(), [true, false, false])
  indicatorPane.setHiddenDmiLines(new Set())
  assert.deepEqual(visibility(), [true, true, true])
})

test('ER20 保留预热空值并按百分比显示', () => {
  const [{ values }] = getKlineIndicatorSeries('ER20', bars, '15m', now)
  assert.equal(values[19], null)
  assert.equal(values.at(-1), calculateErChartSeries(bars, '15m', step, now, 20).at(-1) * 100)
})

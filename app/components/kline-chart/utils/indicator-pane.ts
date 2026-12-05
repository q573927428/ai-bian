// ==================== 共享主图时间轴的指标副图 ====================
import { HistogramSeries, LineSeries, type IChartApi, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts'
import type { SimpleKLineData } from '../../../../types/kline-simple'
import { getKlineIndicatorSeries, KLINE_DMI_LINES, MAX_KLINE_INDICATORS, type KlineDmiLine, type KlineIndicator, type KlineWorkspacePeriod } from '../../../utils/kline-indicators.ts'

const compactNumber = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 })
const indicatorNumber = new Intl.NumberFormat('en', { maximumSignificantDigits: 4, useGrouping: false })

/**
 * 在首页主图使用的同一个图表内增加副图。共用时间轴后，缩放、拖动与悬停无需相互转发。
 * 切换指标只重建副图系列，不改变主图时间范围或副图高度。
 */
export function createIndicatorPane(chart: IChartApi, hiddenDmiLines: ReadonlySet<KlineDmiLine>) {
  const pane = chart.addPane(true)
  pane.setStretchFactor(1)
  pane.priceScale('right').applyOptions({ scaleMargins: { top: 0.18, bottom: 0.12 } })
  let series: (ISeriesApi<'Line'> | ISeriesApi<'Histogram'>)[] = []
  let current: KlineIndicator | undefined
  let previousBars: SimpleKLineData[] | undefined
  let previousLength = 0
  let previousTime: number | undefined
  let previousTimeframe: KlineWorkspacePeriod | undefined

  /** 同一根盘中柱更新时仅推送尾值；切换指标、补历史或整批行情校正则重置序列。 */
  function update(indicator: KlineIndicator, bars: SimpleKLineData[], timeframe: KlineWorkspacePeriod) {
    const validBars = bars.filter(bar => bar.o > 0 && bar.h > 0 && bar.l > 0 && bar.c > 0)
    const datasets = getKlineIndicatorSeries(indicator, validBars, timeframe)
    const lastTime = validBars.at(-1)?.t
    const tailOnly = current === indicator && previousBars === bars && previousLength === validBars.length
      && previousTime === lastTime && previousTimeframe === timeframe
    if (current !== indicator) {
      series.forEach(item => chart.removeSeries(item))
      const formatter = indicator === 'CVD' || indicator === 'DELTA' ? compactNumber : indicatorNumber
      series = datasets.map((dataset, index) => {
        const dmiLine = indicator === 'DMI' ? KLINE_DMI_LINES[index] : undefined
        const common = {
          title: dataset.label,
          priceLineVisible: false, // 最新值保留在坐标轴，避免多条横线盖住指标。
          priceFormat: { type: 'custom' as const, minMove: 0.00000001, formatter: (value: number) => formatter.format(value) }
        }
        return dataset.kind === 'histogram'
          ? pane.addSeries(HistogramSeries, { ...common, color: dataset.color })
          : pane.addSeries(LineSeries, {
              ...common,
              color: dataset.color,
              lineWidth: dataset.lineWidth ?? 1,
              // 三条 DMI 线共用右轴，避免不同刻度让交叉位置产生误读。
              ...(dmiLine && { priceScaleId: 'right', visible: !hiddenDmiLines.has(dmiLine.label) })
            })
      })
      current = indicator
    }
    datasets.forEach((dataset, index) => {
      const target = series[index]
      if (!target) return
      const pointAt = (bar: SimpleKLineData, barIndex: number) => {
        const value = dataset.values[barIndex]
        const time = bar.t as UTCTimestamp
        if (value == null) return { time }
        return dataset.kind === 'histogram'
          ? { time, value, color: value >= 0 ? dataset.color : '#ef5350' }
          : { time, value }
      }
      const last = validBars.at(-1)
      if (tailOnly && last) target.update(pointAt(last, validBars.length - 1))
      else target.setData(validBars.map(pointAt))
    })
    previousBars = bars
    previousLength = validBars.length
    previousTime = lastTime
    previousTimeframe = timeframe
  }

  /** 只更新可见性，避免点击图例时重建数据或改变主图时间范围。 */
  function setHiddenDmiLines(hidden: ReadonlySet<KlineDmiLine>) {
    hiddenDmiLines = hidden
    if (current !== 'DMI') return
    KLINE_DMI_LINES.forEach(({ label }, index) => {
      series[index]?.applyOptions({ visible: !hidden.has(label) })
    })
  }

  /** 先移除系列再销毁分区，确保共享时间轴也清理对应的系列数据。 */
  function remove() {
    series.forEach(item => chart.removeSeries(item))
    chart.removePane(pane.paneIndex())
  }

  return { pane, update, setHiddenDmiLines, remove }
}

/** 按选择顺序管理独立坐标轴；增删指标时保留其余副图及用户调整的高度。 */
export function createIndicatorPanes(chart: IChartApi, hiddenDmiLines: ReadonlySet<KlineDmiLine>) {
  const panes = new Map<KlineIndicator, ReturnType<typeof createIndicatorPane>>()
  // 即使展示三个副图，也给主图留出过半的绘图高度。
  chart.panes()[0]?.setStretchFactor(4.5)

  /** 同步当前选择与行情；只有分区增删时才通知调用方重新绑定布局观察器。 */
  function update(indicators: readonly KlineIndicator[], bars: SimpleKLineData[], timeframe: KlineWorkspacePeriod) {
    const selected = new Set([...new Set(indicators)].slice(0, MAX_KLINE_INDICATORS))
    let layoutChanged = false
    for (const [indicator, entry] of panes) {
      if (selected.has(indicator)) continue
      entry.remove()
      panes.delete(indicator)
      layoutChanged = true
    }
    for (const indicator of selected) {
      let entry = panes.get(indicator)
      if (!entry) {
        entry = createIndicatorPane(chart, hiddenDmiLines)
        panes.set(indicator, entry)
        layoutChanged = true
      }
      entry.update(indicator, bars, timeframe)
    }
    return layoutChanged
  }

  /** DMI 隐藏设置在移除该副图期间也要保留，以便下次选中时恢复。 */
  function setHiddenDmiLines(hidden: ReadonlySet<KlineDmiLine>) {
    hiddenDmiLines = hidden
    panes.get('DMI')?.setHiddenDmiLines(hidden)
  }

  return { panes, update, setHiddenDmiLines }
}

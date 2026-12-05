<template>
  <Teleport to="body" :disabled="!isExpanded">
  <div ref="simpleContainerRef" class="kline-chart-simple-container" :class="{ 'timeline-active': timeline, 'chart-expanded': isExpanded, 'chart-linked': indicators }">
    <!-- 图表控制栏 -->
    <div ref="controlsWrapperRef" class="chart-controls-wrapper">
      <KLineChartControls
        :symbol="displaySymbol"
        :market-quote="marketQuote"
        :timeline="timeline"
        @timeline-change="setTimeline"
        :timeframe="selectedTimeframe"
        :theme="theme"
        :loading="loading"
        :show-ema-markers="showEMAMarkers"
        :show-order-markers="showOrderMarkers"
        :filter-order-markers-by-timeframe="filterOrderMarkersByTimeframe"
        :show-ema-lines="showEMALines"
        :show-scan-markers="showScanMarkers"
        :scan-loading="scanLoading"
        :scan-supported="scanSupported"
        :scan-count="scanResults.length"
        :scan-time-range="scanTimeRange"
        :scan-range-bounds="scanRangeBounds"
        :ema-periods="selectedEmaPeriods"
        :linked-indicators="!!indicators"
        :expanded="isExpanded"
        v-model:volume-profile-enabled="volumeProfileEnabled"
        v-model:order-book-enabled="orderBookEnabled"
        v-model:position-risk-enabled="positionRiskEnabled"
        v-model:support-resistance-enabled="supportResistanceEnabled"
        :order-book-unavailable="!!overlayHistoricalOrder"
        @timeframe-change="selectTimeframe"
        @refresh="refreshChart"
        @toggle-theme="toggleTheme"
        @toggle-fullscreen="toggleFullscreen"
        @open-price-cards="emit('open-price-cards')"
        @ema-markers-change="handleEMAMarkersChange"
        @order-markers-change="handleOrderMarkersChange"
        @order-timeframe-filter-change="handleOrderTimeframeFilterChange"
        @ema-lines-change="handleEMALinesChange"
        @scan-markers-change="handleScanMarkersChange"
        @scan-range-change="handleScanRangeChange"
        @ema-periods-change="handleEmaPeriodsChange"
      />
    </div>

    <!-- 图表容器 -->
    <div class="chart-container">
      <RealtimeTimeline v-if="timeline" ref="timelineRef" :symbol="displaySymbol" :theme="theme" :height="chartHeight" />
      <KLineChartCanvas
        v-if="!timeline"
        ref="chartCanvasRef"
        :kline-data="klineData"
        :trade-history="historicalOrder ? [historicalOrder] : visibleTradeHistory"
        :historical-order="overlayHistoricalOrder"
        :volume-profile-enabled="volumeProfileEnabled"
        :order-book-enabled="orderBookEnabled"
        :position-risk-enabled="positionRiskEnabled"
        :support-resistance-enabled="supportResistanceEnabled"
        :scan-results="scanResults"
        :theme="theme"
        :symbol="displaySymbol"
        :timeframe="selectedTimeframe"
        :loading="loading"
        :error="error"
        :show-ema-markers="showEMAMarkers"
        :show-order-markers="!!historicalOrder || showOrderMarkers"
        :show-scan-markers="showScanMarkers"
        :show-ema-lines="showEMALines"
        :ema-periods="selectedEmaPeriods"
        :height="chartHeight"
        :indicators="indicators"
        @tooltip-update="handleTooltipUpdate"
        @order-click="handleOrderClick"
        @scan-click="handleScanClick"
        @retry="loadKLineData"
      >
        <template v-if="$slots['indicator-controls']" #indicator-controls>
          <slot name="indicator-controls" />
        </template>
      </KLineChartCanvas>

      <KLineScanResultDialog
        v-model="scanDialogVisible"
        :symbol="displaySymbol"
        :timeframe="selectedTimeframe"
        :kline-time="scanDialogKlineTime"
        :results="scanDialogResults"
      />

      <!-- K线数据浮动面板 -->
      <KLineTooltip
        v-if="!timeline"
        :visible="tooltipVisible"
        :symbol="displaySymbol"
        :timeframe="selectedTimeframe"
        :time="tooltipTime"
        :data="tooltipData"
        :position="tooltipPosition"
        :kline-data="klineData"
        :updated="meta.updated"
        :loading="loading"
        :earlier-loading="earlierLoading"
        :has-earlier="hasEarlier"
        :earlier-error="earlierError"
        @load-earlier="loadEarlierKlines"
      />

      <!-- 订单详情浮动面板 -->
      <KLineTooltip
        v-if="!timeline"
        mode="order"
        :visible="orderTooltipVisible"
        :symbol="displaySymbol"
        :timeframe="selectedTimeframe"
        :time="orderTooltipTime"
        :kline-time="orderTooltipKlineTime"
        :orders="orderTooltipOrders"
        :position="orderTooltipPosition"
        @close="orderTooltipVisible = false"
      />
    </div>
    <!-- 首页盘口打开时自动留出独立底栏，不覆盖副图或价格时间轴。 -->
    <div v-if="indicators && orderBookEnabled && !timeline && !overlayHistoricalOrder" ref="battleDock" class="battle-dock">
      <EnvironmentBattlefield :key="displaySymbol" :symbol="displaySymbol" />
    </div>
  </div>
  </Teleport>
  <PasswordDialog v-model="showScanPasswordDialog" @success="unlockScanMarkers" />
</template>

<script setup lang="ts">
import { ref, nextTick, onMounted, onUnmounted, watch, computed, onBeforeUnmount, getCurrentInstance } from 'vue'
import type { SimpleKLineData, KLineApiResponse } from '../../../types/kline-simple'
import type { KlineIndicator } from '../../utils/kline-indicators'
import type { TradeHistory } from '../../../types'
import type { ScanResultApiResponse, StrategyScanResult } from '../../../types/scan-result'
import type { PriceData } from '../../../types/websocket'

// 导入子组件
import KLineChartControls from './KLineChartControls.vue'
import EnvironmentBattlefield from '../EnvironmentBattlefield.vue'
import RealtimeTimeline from './RealtimeTimeline.vue'
import KLineChartCanvas from './KLineChartCanvas.vue'
import KLineTooltip from './KLineTooltip.vue'
import KLineScanResultDialog from './KLineScanResultDialog.vue'

// 导入bot store
import { useBotStore } from '../../stores/bot'
import { useTheme } from '../../composables/useTheme'
import { useChartOverlayPreference } from '../../composables/useChartOverlayPreference'
import PasswordDialog from '../PasswordDialog.vue'
import { usePageUnlock } from '../../composables/usePageUnlock'

// 图表组件引用
const chartCanvasRef = ref<InstanceType<typeof KLineChartCanvas> | null>(null)
const simpleContainerRef = ref<HTMLElement | null>(null)
const controlsWrapperRef = ref<HTMLElement | null>(null)
const battleDock = ref<HTMLElement | null>(null)

// 导入工具函数
import { alignToKlineTime, formatTime, getTimeframeSeconds } from './utils/kline-formatters'
import { calculateEMASeries, calculateATRSeries, calculateATRPercent } from '../../utils/ema-calculator'
import { calculateRSISeries } from '../../utils/rsi-calculator'
import { calculateADXSeries } from '../../utils/adx-calculator'
import { calculateErChartMetricsSeries } from '../../utils/er-chart-series'
import { DEFAULT_ER_PERIOD } from '../../utils/efficiency-ratio'
import { mergeKlineHistory } from '../../utils/kline-history'
import { restoreKlineHistoryCache, saveKlineHistoryCache } from '../../utils/kline-history-cache'

// 初始化bot store
const botStore = useBotStore()
const { theme: globalTheme, toggleTheme: globalToggleTheme } = useTheme()

// 是否已经初始化过（防止初始加载时不必要的切换）
let hasInitialized = false

/** 合并快速切换交易对；周期同步和卸载可取消已经排队的请求。 */
const debounce = <T extends (...args: any[]) => any>(
  func: T,
  wait: number
) => {
  let timeout: number | null = null
  const cancel = () => {
    if (timeout === null) return
    clearTimeout(timeout)
    timeout = null
  }
  return Object.assign((...args: Parameters<T>) => {
    cancel()
    timeout = window.setTimeout(() => {
      timeout = null
      func(...args)
    }, wait)
  }, { cancel })
}


/** 图表参数；复盘模式固定使用订单入场时的快照和历史时间窗口。 */
interface Props {
  symbol?: string
  timeframe?: string
  historicalOrder?: TradeHistory | null
  /** 常规画布高度，允许订单复盘页独立调整，不影响首页布局与全屏尺寸。 */
  height?: number
  /** 首页在主图的共享时间轴中挂载副图。 */
  /** 提供数组即使用首页联动布局；空数组只隐藏副图，不切换布局。 */
  indicators?: readonly KlineIndicator[]
  /** 首页行情摘要；复盘不传入，继续使用原交易对徽章。 */
  marketQuote?: PriceData | null
  /** 价格卡片弹窗优先处理 Esc，关闭后保留图表的展开状态。 */
  priceCardsOpen?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  symbol: 'BTCUSDT',
  timeframe: '',  // 默认为空字符串，表示没有提供timeframe
  height: 423
})

const orderBookEnabled = useChartOverlayPreference('chart-order-book-enabled', false)
const volumeProfileEnabled = useChartOverlayPreference('chart-volume-profile-enabled', false)
// 两种分布共用价格轴左侧空间，关闭盘口时仍由图层释放实时连接。
watch(orderBookEnabled, value => { if (value) volumeProfileEnabled.value = false }, { flush: 'sync' })
watch(volumeProfileEnabled, value => { if (value) orderBookEnabled.value = false }, { flush: 'sync' })
const positionRiskEnabled = useChartOverlayPreference('chart-position-risk-enabled', true)
// 复盘默认显示支撑阻力，但打开实时图中的订单详情不改变用户的图层偏好。
const supportResistanceEnabled = useChartOverlayPreference('chart-support-resistance-enabled', !!props.historicalOrder)

// 定义emits
const emit = defineEmits<{
  'timeframe-change': [timeframe: string]
  'toolbar-height-change': [height: number]
  'open-price-cards': []
}>()

// 计算显示的symbol
const displaySymbol = computed(() => {
  return props.symbol || 'BTCUSDT'
})

// 计算timeframe
const computedTimeframe = computed(() => {
  // 如果props提供了timeframe，则使用提供的值
  if (props.timeframe) return props.timeframe
  
  // 否则从配置读取默认周期，配置未加载时使用 '1h' 作为兜底
  return botStore.config?.defaultTimeframe || '1h'
})

// 响应式数据
const selectedTimeframe = ref(computedTimeframe.value)
watch(selectedTimeframe, value => emit('timeframe-change', value))
const timeline = ref(false)
const timelineRef = ref<InstanceType<typeof RealtimeTimeline> | null>(null)

/** 分时独立于策略周期，进入时停止 K 线轮询并使在途请求失效。 */
function setTimeline(enabled: boolean) {
  timeline.value = enabled
  requestGeneration++
  scanRequestGeneration++
  hideTooltip()
  if (enabled) {
    loading.value = false
    scanDialogVisible.value = false
    stopNewKlineCheck()
  } else {
    loadKLineData()
    startNewKlineCheck()
  }
}

/** 分时刷新只清空浏览器内的临时价格点。 */
function refreshChart() {
  if (timeline.value) timelineRef.value?.reset()
  else loadKLineData()
}

// 标记控制状态 - 从配置读取默认值
const chartMarkerConfig = computed(() => botStore.botConfig?.chartMarkerConfig)
const showEMAMarkers = ref(chartMarkerConfig.value?.showEMAMarkers ?? false)
const showOrderMarkers = ref(chartMarkerConfig.value?.showOrderMarkers ?? false)
// 默认不过滤不同策略主周期的订单，用户可在订单开关旁开启过滤。
const filterOrderMarkersByTimeframe = ref(false)
const showEMALines = ref(chartMarkerConfig.value?.showEMALines ?? true)

// 只监听各项默认值的实际变化：保存全局配置立即同步，重复拉取相同配置不覆盖首页临时切换。
watch(() => chartMarkerConfig.value?.showEMAMarkers, (show) => {
  showEMAMarkers.value = show ?? false
})
watch(() => chartMarkerConfig.value?.showOrderMarkers, (show) => {
  showOrderMarkers.value = show ?? false
})
watch(() => chartMarkerConfig.value?.showEMALines, (show) => {
  showEMALines.value = show ?? true
})
const showScanMarkers = ref(false)
const scanLoading = ref(false)
const scanResults = ref<StrategyScanResult[]>([])
const scanTimeRange = ref<[number, number] | null>(null)
const scanSupported = computed(() => ['5m', '15m', '1h', '4h'].includes(selectedTimeframe.value))
const scanRangeBounds = computed<[number, number] | null>(() => {
  const firstKline = klineData.value[0]
  const lastKline = klineData.value[klineData.value.length - 1]
  if (!firstKline || !lastKline) return null

  return [
    firstKline.t * 1000,
    (lastKline.t + getTimeframeSeconds(selectedTimeframe.value)) * 1000 - 1
  ]
})
let scanRequestGeneration = 0

const { passwordVerified: scanVerified, showPasswordDialog: showScanPasswordDialog, handleUnlock: requestScanUnlock, handlePasswordSuccess: verifyScanUnlock } = usePageUnlock({
  onOpen: () => {},
  onLock: () => {
    scanRequestGeneration++
    showScanMarkers.value = false
    scanResults.value = []
    scanDialogVisible.value = false
  },
})

/** 扫描历史包含策略分析日志，单独解锁而不影响普通行情图表。 */
async function unlockScanMarkers() {
  await verifyScanUnlock()
  if (scanVerified.value) handleScanMarkersChange(true)
}

// EMA周期选择 - 从botStore.config获取，如果未加载完成则使用默认值
const selectedEmaPeriods = ref<number[]>(botStore.config?.emaPeriods?.length ? [...botStore.config.emaPeriods] : [20, 200])

// 请求代次（用于防止过期响应覆盖）
let requestGeneration = 0

// 监听botStore.config变化（仅用于首次初始化加载配置）
// 注意：后续配置轮询更新时，不再覆盖用户手动选择的周期和EMA配置
watch(() => botStore.botConfig, (newConfig) => {
  // 状态接口只有策略摘要，必须等完整配置到达后才能完成首次初始化。
  if (!newConfig) return
  // 首次初始化时
  if (!hasInitialized) {
    hasInitialized = true
    
    // 首次从配置读取EMA周期
    if (newConfig?.emaPeriods && newConfig.emaPeriods.length > 0) {
      selectedEmaPeriods.value = [...newConfig.emaPeriods]
    }
    
    selectedTimeframe.value = computedTimeframe.value
    loadKLineData()
    return
  }
  
  // 后续配置更新时，不做任何覆盖操作
  // 避免覆盖用户手动选择的K线周期和EMA周期
})

const klineData = ref<SimpleKLineData[]>([])
const earlierLoading = ref(false)
const hasEarlier = ref(true)
const earlierError = ref('')
const historyExpanded = ref(false)
const historyCacheExpiresAt = ref(0)
// 复盘与实时图表分开缓存，避免把订单复盘窗口扩展到当前行情。
const historyCacheScope = computed(() => JSON.stringify([
  props.symbol || 'BTCUSDT', selectedTimeframe.value,
  props.historicalOrder ? `${props.historicalOrder.id}:${props.historicalOrder.openTime}` : 'live'
]))
// 独立于普通轮询代次，轮询完成不能使历史请求失效。
let earlierGeneration = 0

// 切换上下文立即作废旧请求，防止 A → B → A 时混入上一次的历史响应。
watch([
  () => props.symbol,
  () => selectedTimeframe.value,
  () => props.historicalOrder?.id,
  () => props.historicalOrder?.openTime,
  () => timeline.value
], () => {
  // 同一订单重新点击或替换对象不应清空图表，只在交易上下文实际变化时重置。
  earlierGeneration++
  earlierLoading.value = false
  hasEarlier.value = true
  earlierError.value = ''
  historyExpanded.value = false
  historyCacheExpiresAt.value = 0
  klineData.value = []
  requestGeneration++
  loading.value = false
  provisionalKlineTimestamp = null
  provisionalReloadRequestedAt = 0
}, { flush: 'sync' })

/** 按当前最早时间向前翻页，失败保留现有数据；当前行情优先于历史响应。 */
async function loadEarlierKlines() {
  const first = klineData.value[0]
  if (!first || earlierLoading.value || loading.value || !hasEarlier.value || timeline.value) return
  const generation = ++earlierGeneration
  earlierLoading.value = true
  earlierError.value = ''
  try {
    const result = await $fetch<{ success: boolean; data: SimpleKLineData[]; hasMore: boolean }>('/api/kline-simple/earlier', {
      query: { symbol: props.symbol || 'BTCUSDT', timeframe: selectedTimeframe.value, before: first.t },
      timeout: 25000,
      retry: 0
    })
    if (generation !== earlierGeneration) return
    if (!result.success) throw new Error('加载失败')
    const earlier = result.data.filter(bar => bar.t < first.t)
    if (earlier.length) {
      historyExpanded.value = true
      klineData.value = mergeKlineHistory(earlier, klineData.value)
      void loadTradeHistory()
    }
    hasEarlier.value = result.hasMore && earlier.length > 0
    persistHistoryCache()
  } catch {
    if (generation === earlierGeneration) earlierError.value = '加载失败，请重试'
  } finally {
    if (generation === earlierGeneration) earlierLoading.value = false
  }
}

/** 仅缓存已扩展的图表；最新窗口随正常刷新更新，但不延长历史有效期。 */
function persistHistoryCache() {
  if (!historyExpanded.value) return
  historyCacheExpiresAt.value = saveKlineHistoryCache(
    historyCacheScope.value, klineData.value, hasEarlier.value, historyCacheExpiresAt.value
  )
}
const meta = ref({
  first: 0,
  last: 0,
  count: 0,
  max: 495,
  updated: 0
})
const loading = ref(false)
const error = ref('')
const theme = ref<'light' | 'dark'>(globalTheme.value)
const chartHeight = ref(props.height)
const isExpanded = ref(false)
let previousBodyOverflow = ''
let layoutObserver: ResizeObserver | undefined

// 监听全局主题变化，同步本地 ref
watch(globalTheme, (newTheme) => {
  theme.value = newTheme
})

// 历史订单数据
const tradeHistory = ref<TradeHistory[]>([])
const loadingHistory = ref(false)

/**
 * 开启周期过滤时，订单优先使用自身 mainTimeframe；旧订单再按 strategyId 推断。
 */
const visibleTradeHistory = computed(() => {
  if (!filterOrderMarkersByTimeframe.value) return tradeHistory.value

  return tradeHistory.value.filter((order) => {
    const orderTimeframe = order.mainTimeframe
      || (order as TradeHistory & { inferredTimeframe?: string }).inferredTimeframe
    return orderTimeframe === selectedTimeframe.value
  })
})


// 浮动面板相关
const tooltipVisible = ref(false)
const tooltipData = ref({
  open: 0,
  high: 0,
  low: 0,
  close: 0,
  volume: 0,
  changePercent: 0,
  emaDiffPercent: 0,
  atrPercent: 0,
  rsi: 0,
  adx: 0,
  pdi: 0,
  mdi: 0,
  er: null as number | null,
  erChangePercent: null as number | null
})
const tooltipTime = ref('')
const tooltipPosition = ref({
  left: '20px',
  top: '20px'
})

// 选择周期
const selectTimeframe = (timeframe: string) => {
  if (timeline.value) {
    selectedTimeframe.value = timeframe
    setTimeline(false)
    return
  }
  if (selectedTimeframe.value === timeframe) return
  
  // 清空当前K线数据，避免显示旧周期的数据
  klineData.value = []
  provisionalKlineTimestamp = null
  provisionalReloadRequestedAt = 0
  tradeHistory.value = []
  scanResults.value = []
  scanDialogVisible.value = false
  scanRequestGeneration++
  hideTooltip()
  
  // 清理图表上的订单标记
  if (chartCanvasRef.value) {
    chartCanvasRef.value.clearMarkers()
  }
  
  selectedTimeframe.value = timeframe
  loadKLineData()
}

// 加载历史订单数据
const loadTradeHistory = async () => {
  const symbolToUse = props.symbol || 'BTCUSDT'
  if (!symbolToUse) return
  const generation = requestGeneration
  
  loadingHistory.value = true
  
  try {
    const first = klineData.value[0]
    const last = klineData.value[klineData.value.length - 1]
    const response = await $fetch('/api/bot/history-markers', {
      timeout: 10000,
      retry: 0,
      params: {
        symbol: symbolToUse,
        from: first ? first.t * 1000 : undefined,
        to: last ? (last.t + getTimeframeSeconds(selectedTimeframe.value)) * 1000 : undefined,
      },
    }) as any
    if (generation === requestGeneration) tradeHistory.value = response.success ? response.data || [] : []
  } catch (err: any) {
    console.error('加载交易历史失败:', err)
  } finally {
    loadingHistory.value = false
  }
}

// 加载K线数据
/**
 * 加载K线数据。
 * @param silent 后台周期轮询使用静默模式，避免加载遮罩覆盖现有图表。
 */
const loadKLineData = async (silent = false) => {
  if (timeline.value) return
  // 首次加载尚未结束时，后台刷新不能抢走请求代次，导致加载遮罩无法清除。
  if (silent && loading.value) return
  const symbolToUse = props.symbol || 'BTCUSDT'
  const timeframeToUse = selectedTimeframe.value

  if (!symbolToUse || !timeframeToUse) {
    error.value = '请提供交易对和周期'
    return
  }
  
  // 递增请求代次（不中止旧请求，只让旧请求的响应被丢弃）
  const generation = ++requestGeneration
  
  if (!silent) loading.value = true
  error.value = ''
  
  try {
    const params = new URLSearchParams({
      symbol: symbolToUse,
      timeframe: timeframeToUse,
      limit: '495'
    })
    if (props.historicalOrder) {
      // 在开仓前预留足够的走势用于观察结构，避免老订单被最新行情窗口排除。
      const open = Math.floor(new Date(props.historicalOrder.openTime).getTime() / 1000)
      const step = getTimeframeSeconds(timeframeToUse)
      params.set('from', String(open - step * 200))
      params.set('to', String(open + step * 100))
    }
    
    const response = await fetch(`/api/kline-simple?${params}`, { signal: AbortSignal.timeout(15000) })
    if (!response.ok) throw new Error(`K线请求失败（HTTP ${response.status}）`)
    const result: KLineApiResponse = await response.json()
    
    // 检查当前请求代次是否已过期（例如symbol/timeframe已切换）
    if (generation !== requestGeneration) {
      return
    }
    
    // 检查symbol/timeframe是否匹配当前状态
    if (symbolToUse !== (props.symbol || 'BTCUSDT') || selectedTimeframe.value !== timeframeToUse) {
      return
    }
    
    if (result.success && result.data) {
      let nextKlineData = result.data.data
      if (props.historicalOrder) {
        const open = Math.floor(new Date(props.historicalOrder.openTime).getTime() / 1000)
        const step = getTimeframeSeconds(timeframeToUse)
        if (!nextKlineData.some(bar => bar.t <= open && bar.t + step > open)) {
          // 老订单已超出本地窗口时，直接按开仓时刻定位，不能依赖空图表上的向前翻页按钮。
          // 沿用开仓后100根的观察范围，首次最多取499根，为入场前走势留出空间。
          const before = Math.min(Math.floor(Date.now() / 1000), open + step * 100)
          const historical = await $fetch<{ success: boolean; data: SimpleKLineData[]; hasMore: boolean }>('/api/kline-simple/earlier', {
            query: { symbol: symbolToUse, timeframe: timeframeToUse, before },
            timeout: 25000,
            retry: 0
          })
          // 交易所查询可能较慢，切换订单/交易对/周期后必须丢弃旧结果。
          if (generation !== requestGeneration) return
          if (!historical.success || !historical.data.some(bar => bar.t <= open && bar.t + step > open)) {
            throw new Error('交易所未返回该订单开仓时段的K线，请稍后重试')
          }
          nextKlineData = historical.data
          // 已经向前翻到历史起点时，刷新初始窗口不能重新开启“加载更早”。
          if (!historyExpanded.value) hasEarlier.value = historical.hasMore
        }
      }

      // 周期边界后，后端同步和前端临时柱可能存在几秒竞态。
      // 后端若仍返回上一根已收盘柱，不能用旧快照覆盖临时新柱，否则时间范围会在两个边界间反复跳动。
      const responseLastKline = nextKlineData[nextKlineData.length - 1]
      const provisionalTimestamp = provisionalKlineTimestamp
      if (provisionalTimestamp && responseLastKline && responseLastKline.t < provisionalTimestamp) {
        const currentProvisional = klineData.value[klineData.value.length - 1]
        if (currentProvisional?.t === provisionalTimestamp) {
          nextKlineData = [...nextKlineData, currentProvisional]
        }
      } else if (provisionalTimestamp && responseLastKline && responseLastKline.t >= provisionalTimestamp) {
        // 只有后端已经返回临时柱（或更新的柱）时，才认为权威数据完成校正。
        provisionalKlineTimestamp = null
        provisionalReloadRequestedAt = 0
      }

      // 首次进入或切换回来先取服务器窗口；缓存只补充更早且时间连续的历史。
      if (!historyExpanded.value) {
        const cached = restoreKlineHistoryCache(historyCacheScope.value, nextKlineData, getTimeframeSeconds(timeframeToUse))
        if (cached) {
          nextKlineData = cached.data
          historyExpanded.value = true
          historyCacheExpiresAt.value = cached.expiresAt
          hasEarlier.value = cached.hasEarlier
        }
      }
      // 同步只覆盖同时间的行情，手动加载的历史不受最新495根窗口影响。
      klineData.value = historyExpanded.value ? mergeKlineHistory(klineData.value, nextKlineData) : nextKlineData
      meta.value = result.data.meta
      persistHistoryCache()
      
      // 加载历史订单数据（等待完成）
      await loadTradeHistory()
      if (generation !== requestGeneration) return

      // 扫描结果是可选图层，仅在用户开启后随 K 线刷新。
      if (showScanMarkers.value) {
        void loadScanResults()
      }
      
      // 显示最新K线数据
      showLatestKline()
    } else if (!silent && !historyExpanded.value) {
      error.value = result.message || '获取数据失败'
      klineData.value = []
      hideTooltip()
    }
  } catch (err: any) {
    console.error('加载K线数据失败:', err)
    // 旧交易对的超时/异常不能反向清空用户刚切换后已加载的新图表。
    if (generation !== requestGeneration) return
    if (!silent && !historyExpanded.value) {
      error.value = err.name === 'TimeoutError' ? 'K线加载超时，请关闭多余页面或检查网络后重试' : `加载失败: ${err.message}`
      klineData.value = []
      hideTooltip()
    }
  } finally {
    // 仅当当前请求代次匹配时才清除loading状态
    if (!silent && generation === requestGeneration) {
      loading.value = false
    }
  }
}

// 切换主题（同步全局主题 + 本地 ref）
const toggleTheme = () => {
  globalToggleTheme()
}

/** 在浏览器页面内展开整个图表，保留实例、当前周期和图表视图。 */
const toggleFullscreen = () => {
  if (!isExpanded.value) {
    previousBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  } else {
    document.body.style.overflow = previousBodyOverflow
  }
  isExpanded.value = !isExpanded.value
  // 等待节点移动和布局完成，再按工具栏实际高度调整画布。
  void nextTick(updateChartHeight)
}

/** 按 Esc 还原布局，优先尊重弹窗、下拉框对按键的处理。 */
const handleExpandedEscape = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && !event.defaultPrevented && isExpanded.value && !props.priceCardsOpen) toggleFullscreen()
}

/** 普通模式沿用父级分配高度，展开时画布填满工具栏下方剩余空间。 */
const updateChartHeight = () => {
  const container = simpleContainerRef.value
  const controlsHeight = controlsWrapperRef.value?.offsetHeight ?? 0
  // 展开图表后工具栏宽度变化，保留首页原布局高度，避免退回时右栏跳动。
  if (!isExpanded.value && controlsHeight > 0) emit('toolbar-height-change', controlsHeight)
  if (props.indicators && container) {
    // 指标按钮悬浮在副图内，不再挤占主副图共用的画布高度。
    chartHeight.value = Math.max(1, container.clientHeight - controlsHeight - (battleDock.value?.offsetHeight ?? 0))
    return
  }
  if (!isExpanded.value) {
    chartHeight.value = props.height
    return
  }

  chartHeight.value = Math.max(1, (simpleContainerRef.value?.clientHeight || window.innerHeight) - controlsHeight)
}

// 页面调整高度参数时同步画布；展开状态仍由视口高度决定。
watch(() => props.height, updateChartHeight)
watch(battleDock, updateChartHeight, { flush: 'post' })

const handleWindowResize = () => {
  updateChartHeight()
}

// 处理EMA标记开关变化
const handleEMAMarkersChange = (show: boolean) => {
  showEMAMarkers.value = show
}

// 处理订单标记开关变化
const handleOrderMarkersChange = (show: boolean) => {
  showOrderMarkers.value = show
}

/**
 * 切换历史订单的主周期过滤，不重新请求K线或订单数据。
 */
const handleOrderTimeframeFilterChange = (filter: boolean) => {
  filterOrderMarkersByTimeframe.value = filter
  orderTooltipVisible.value = false
}

// 处理EMA线开关变化
const handleEMALinesChange = (show: boolean) => {
  showEMALines.value = show
}

/**
 * 开启或关闭历史扫描图层；开启时默认按图表当前可视范围读取日志。
 */
const handleScanMarkersChange = (show: boolean) => {
  if (show && !scanSupported.value) return
  if (show && !scanVerified.value) {
    requestScanUnlock()
    return
  }

  showScanMarkers.value = show
  scanDialogVisible.value = false

  if (show) {
    // 每次开启都以用户当前看到的 K 线区间为起点，图表尚未就绪时回退到完整加载范围。
    scanTimeRange.value = chartCanvasRef.value?.getVisibleTimeRange() ?? scanRangeBounds.value
    void loadScanResults()
  } else {
    scanRequestGeneration++
    scanResults.value = []
  }
}

/**
 * 更新自定义扫描时间范围；扫描图层开启时立即按新范围重新提取。
 */
const handleScanRangeChange = (range: [number, number] | null) => {
  scanTimeRange.value = range
  scanDialogVisible.value = false

  if (showScanMarkers.value) {
    void loadScanResults()
  }
}

/**
 * 根据当前交易对、周期和已加载 K 线区间获取历史扫描结果。
 */
const loadScanResults = async () => {
  const firstKline = klineData.value[0]
  const lastKline = klineData.value[klineData.value.length - 1]
  if (!showScanMarkers.value || !scanSupported.value || !firstKline || !lastKline) return

  const symbol = displaySymbol.value
  const timeframe = selectedTimeframe.value
  const loadedFrom = firstKline.t
  const loadedTo = lastKline.t + getTimeframeSeconds(timeframe) - 1
  const from = scanTimeRange.value
    ? Math.max(loadedFrom, Math.floor(scanTimeRange.value[0] / 1000))
    : loadedFrom
  const to = scanTimeRange.value
    ? Math.min(loadedTo, Math.floor(scanTimeRange.value[1] / 1000))
    : loadedTo
  const generation = ++scanRequestGeneration

  if (from > to) {
    scanResults.value = []
    scanLoading.value = false
    return
  }

  scanLoading.value = true

  try {
    const params = new URLSearchParams({
      symbol,
      timeframe,
      from: String(from),
      to: String(to)
    })
    const result = await $fetch<ScanResultApiResponse>(`/api/scan-results?${params}`)

    // 切换交易对、周期或关闭图层后，丢弃旧请求结果。
    if (generation !== scanRequestGeneration || symbol !== displaySymbol.value || timeframe !== selectedTimeframe.value) return
    if (!result.success || !result.data) {
      throw new Error(result.message || '获取历史扫描结果失败')
    }

    scanResults.value = alignScanResultsToKlines(result.data.results)
  } catch (err: any) {
    if (generation !== scanRequestGeneration) return
    console.error('加载历史扫描结果失败:', err)
    scanResults.value = []
  } finally {
    if (generation === scanRequestGeneration) {
      scanLoading.value = false
    }
  }
}

/**
 * 使用图表实际 K 线时间重新对齐扫描结果。
 *
 * 后端按标准周期预分桶，前端仍以已加载的真实 K 线为准，避免数据缺口或
 * 时间边界差异把扫描结果落到不存在或错误的蜡烛上。
 */
const alignScanResultsToKlines = (results: StrategyScanResult[]): StrategyScanResult[] => {
  if (results.length === 0 || klineData.value.length === 0) return []

  const timeframeSeconds = getTimeframeSeconds(selectedTimeframe.value)
  const sortedResults = [...results].sort((a, b) => a.timestamp - b.timestamp)
  const alignedResults: StrategyScanResult[] = []
  let klineIndex = 0

  for (const result of sortedResults) {
    // 扫描时间单调递增时只向前移动索引，避免逐条全量查找。
    while (klineIndex < klineData.value.length - 1 &&
      (klineData.value[klineIndex + 1]?.t || Number.POSITIVE_INFINITY) <= result.timestamp) {
      klineIndex++
    }

    const kline = klineData.value[klineIndex]
    if (!kline || result.timestamp < kline.t || result.timestamp >= kline.t + timeframeSeconds) continue

    alignedResults.push({
      ...result,
      klineTime: kline.t
    })
  }

  return alignedResults
}

// 处理EMA周期变化
const handleEmaPeriodsChange = (periods: number[]) => {
  selectedEmaPeriods.value = periods
  // 更新botStore配置
  if (botStore.config) {
    botStore.config.emaPeriods = periods
  }
}

// 处理tooltip更新
const handleTooltipUpdate = (data: any, time: string) => {
  tooltipData.value = data
  tooltipTime.value = time
  tooltipVisible.value = true
}

// 默认行情和实时刷新也会重建 tooltipData，必须显式带上 ER，避免覆盖悬停计算结果。
const latestEr = computed(() => calculateErChartMetricsSeries(
  klineData.value.slice(-(DEFAULT_ER_PERIOD + 1)),
  selectedTimeframe.value as Parameters<typeof calculateErChartMetricsSeries>[1],
  getTimeframeSeconds(selectedTimeframe.value),
  Date.now(),
  DEFAULT_ER_PERIOD,
  { includeOpen: true }
).at(-1) ?? null)

// 使用 botStore 共享价格更新最后一根K线
const updateLastKlineWithPrice = (price: number) => {
  if (klineData.value.length === 0) return
  if (price <= 0) return
  
  const lastIndex = klineData.value.length - 1
  const lastKline = klineData.value[lastIndex]
  if (!lastKline) return
  
  const updatedKline = {
    ...lastKline,
    c: price,
    h: Math.max(lastKline.h, price),
    l: Math.min(lastKline.l, price),
    v: lastKline.v
  }
  
  klineData.value[lastIndex] = updatedKline
  meta.value.updated = Date.now()
  
  if (chartCanvasRef.value) {
    chartCanvasRef.value.updateLastKline(updatedKline)
  }
  
  if (tooltipVisible.value) {
    const changePercent = ((updatedKline.c - updatedKline.o) / updatedKline.o) * 100
    const emaDiffPercent = calculateLatestEmaDiff(klineData.value)
    const atrPercent = calculateLatestAtrPercent(klineData.value)
    const rsi = calculateLatestRsi(klineData.value)
    const directionIndicators = calculateLatestAdx(klineData.value)
    tooltipData.value = {
      open: updatedKline.o,
      high: updatedKline.h,
      low: updatedKline.l,
      close: updatedKline.c,
      volume: updatedKline.v || 0,
      changePercent,
      emaDiffPercent,
      atrPercent,
      rsi,
      ...directionIndicators,
      er: latestEr.value?.er ?? null,
      erChangePercent: latestEr.value?.netChangePercent ?? null
    }
    tooltipTime.value = formatTime(updatedKline.t)
  }
}

// 计算EMA差值百分比
const calculateLatestEmaDiff = (klineData: SimpleKLineData[]): number => {
  const emaPeriods = botStore.config?.emaPeriods || [20, 200]
  const fastPeriod = emaPeriods[0]
  const slowPeriod = emaPeriods[1]
  
  if (!fastPeriod || !slowPeriod || klineData.length < Math.max(fastPeriod, slowPeriod)) {
    return 0
  }
  
  const fastEmaSeries = calculateEMASeries(klineData, fastPeriod)
  const slowEmaSeries = calculateEMASeries(klineData, slowPeriod)
  
  if (fastEmaSeries.length === 0 || slowEmaSeries.length === 0) {
    return 0
  }
  
  const fast = fastEmaSeries[fastEmaSeries.length - 1]?.value || 0
  const slow = slowEmaSeries[slowEmaSeries.length - 1]?.value || 0
  
  return slow === 0 ? 0 : ((fast - slow) / slow) * 100
}

// 计算最新ATR百分比
// 全量递推：实测证明 ATR 收敛型递推的最新值与后端 requiredCandles 窗口一致，
// 且每根K线都能获得 ATR 值（不会出现历史段为 0）
const calculateLatestAtrPercent = (klineData: SimpleKLineData[]): number => {
  if (klineData.length < 14) return 0
  const atrSeries = calculateATRSeries(klineData, 14)
  if (atrSeries.length === 0) return 0
  const atr = atrSeries[atrSeries.length - 1]?.value || 0
  const price = klineData[klineData.length - 1]?.c || 0
  return calculateATRPercent(atr, price)
}

// 计算最新RSI
const calculateLatestRsi = (klineData: SimpleKLineData[]): number => {
  if (klineData.length < 14) return 0
  const rsiSeries = calculateRSISeries(klineData, 14)
  if (rsiSeries.length === 0) return 0
  return rsiSeries[rsiSeries.length - 1]?.value || 0
}

// 一次计算最新 ADX 和方向指标，供默认展示与实时行情更新共用。
const calculateLatestAdx = (klineData: SimpleKLineData[]): { adx: number; pdi: number; mdi: number } => {
  const empty = { adx: 0, pdi: 0, mdi: 0 }
  if (klineData.length < 14) return empty
  const adxSeries = calculateADXSeries(klineData, 14)
  const latest = adxSeries[adxSeries.length - 1]
  if (!latest) return empty
  return { adx: latest.adx || 0, pdi: latest.plusDI || 0, mdi: latest.minusDI || 0 }
}

// 显示最新K线数据
const showLatestKline = () => {
  if (klineData.value.length > 0) {
    const latestKline = klineData.value[klineData.value.length - 1]
    if (latestKline) {
      const changePercent = ((latestKline.c - latestKline.o) / latestKline.o) * 100
      const emaDiffPercent = calculateLatestEmaDiff(klineData.value)
      const atrPercent = calculateLatestAtrPercent(klineData.value)
      const rsi = calculateLatestRsi(klineData.value)
      const directionIndicators = calculateLatestAdx(klineData.value)
      tooltipData.value = {
        open: latestKline.o,
        high: latestKline.h,
        low: latestKline.l,
        close: latestKline.c,
        volume: latestKline.v || 0,
        changePercent,
        emaDiffPercent,
        atrPercent,
        rsi,
        ...directionIndicators,
        er: latestEr.value?.er ?? null,
        erChangePercent: latestEr.value?.netChangePercent ?? null
      }
      tooltipTime.value = formatTime(latestKline.t)
      tooltipVisible.value = true
    }
  }
}

// 隐藏浮动面板
const hideTooltip = () => {
  tooltipVisible.value = false
}

// ========== 订单详情浮动面板 ==========

// 订单详情状态
const orderTooltipVisible = ref(false)
const orderTooltipOrders = ref<TradeHistory[]>([])
const overlayHistoricalOrder = computed(() => props.historicalOrder || (orderTooltipVisible.value ? orderTooltipOrders.value[0] : null))
const orderTooltipTime = ref('')
const orderTooltipKlineTime = ref(0)
const orderTooltipPosition = ref({ left: '20px', top: '80px' })

// 处理订单点击事件
const handleOrderClick = (orders: TradeHistory[], klineTime: number) => {
  if (orders.length === 0) {
    // 点击无订单的K线，关闭面板
    orderTooltipVisible.value = false
    return
  }
  
  orderTooltipOrders.value = orders
  orderTooltipKlineTime.value = klineTime
  orderTooltipVisible.value = true
  orderTooltipTime.value = new Date(klineTime * 1000).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

// ========== 扫描结果详情弹窗 ==========

const scanDialogVisible = ref(false)
const scanDialogResults = ref<StrategyScanResult[]>([])
const scanDialogKlineTime = ref(0)

/**
 * 点击有扫描标记的 K 线时，展示该周期内的全部结果。
 */
const handleScanClick = (results: StrategyScanResult[], klineTime: number) => {
  if (results.length === 0) {
    scanDialogVisible.value = false
    return
  }

  orderTooltipVisible.value = false
  scanDialogResults.value = results
  scanDialogKlineTime.value = klineTime
  scanDialogVisible.value = true
}

// ========== 价格订阅（使用 botStore 共享价格）==========

// 订阅ID必须绑定组件实例而不是交易对，否则切换交易对后卸载会遗留旧订阅者。
const priceSubscriberId = `kline-chart-${getCurrentInstance()?.uid ?? 'default'}`

// 从 botStore 共享价格中获取当前 symbol 的价格，更新最后一根K线
const checkAndUpdatePrice = () => {
  if (timeline.value) return
  const currentSymbol = (props.symbol || 'BTCUSDT')
  const price = botStore.getPrice(currentSymbol)
  
  if (!price || !price.price || price.price <= 0 || klineData.value.length === 0) return
  
  const lastKline = klineData.value[klineData.value.length - 1]
  if (!lastKline) return
  
  const currentKlineTimestamp = alignToKlineTime(Date.now(), selectedTimeframe.value)
  
  if (lastKline.t === currentKlineTimestamp) {
    updateLastKlineWithPrice(price.price)
  }
}

// 监听 botStore 共享价格变化，自动更新K线
watch(() => botStore.prices[(props.symbol || 'BTCUSDT')], (newPrice) => {
  if (newPrice && !props.historicalOrder) {
    checkAndUpdatePrice()
  }
}, { deep: true })

// 新K线检测相关 - 复用bot store的共享轮询
const klineCheckSubscriberId = 'kline-chart-new-kline-check'
let newKlineCheckTimer: ReturnType<typeof setInterval> | null = null
// 记录前端临时追加的K线，等待后端权威数据完成校正。
let provisionalKlineTimestamp: number | null = null
// 避免后端尚未完成同步时每秒重复发起整批重载请求。
let provisionalReloadRequestedAt = 0

/**
 * 在周期边界立即追加临时K线，消除等待后端同步的空窗期。
 * 后续后台同步会用权威 OHLC 和成交量替换这根临时柱。
 */
const appendProvisionalKline = (timestamp: number) => {
  if (provisionalKlineTimestamp === timestamp || klineData.value.length === 0) return

  const previousKline = klineData.value[klineData.value.length - 1]
  if (!previousKline) return

  const price = botStore.getPrice(props.symbol || 'BTCUSDT')?.price || previousKline.c
  if (!Number.isFinite(price) || price <= 0) return

  const provisionalKline: SimpleKLineData = {
    t: timestamp,
    o: previousKline.c,
    h: Math.max(previousKline.c, price),
    l: Math.min(previousKline.c, price),
    c: price,
    v: 0
  }

  provisionalKlineTimestamp = timestamp
  provisionalReloadRequestedAt = 0
  klineData.value = [...klineData.value, provisionalKline]
  chartCanvasRef.value?.appendNewKline(provisionalKline)
}

// 获取最后一根K线数据（含成交量），用于更新图表
const fetchLastBar = async () => {
  if (timeline.value || props.historicalOrder) return
  const symbolToUse = props.symbol || 'BTCUSDT'
  const timeframeToUse = selectedTimeframe.value
  const generation = requestGeneration
  if (!symbolToUse || !timeframeToUse || klineData.value.length === 0) return

  try {
    const params = new URLSearchParams({ symbol: symbolToUse, timeframe: timeframeToUse })
    const response = await fetch(`/api/kline-simple/last-bar?${params}`)
    const result = await response.json()

    // 不同交易对可能恰好具有相同时间戳，不能只比较最后一根的时间。
    if (generation !== requestGeneration || symbolToUse !== (props.symbol || 'BTCUSDT')
      || timeframeToUse !== selectedTimeframe.value || timeline.value || props.historicalOrder) return

    if (result.success && result.data && chartCanvasRef.value) {
      const lastBar = result.data as SimpleKLineData
      // 只更新时间戳匹配的最后一根K线（避免跨周期误更新）
      const lastIndex = klineData.value.length - 1
      const lastKline = klineData.value[lastIndex]
      if (lastKline && lastKline.t === lastBar.t) {
        // 同步更新响应式数据，确保后续价格更新不会覆盖成交量
        klineData.value[lastIndex] = lastBar
        // 更新图表显示
        chartCanvasRef.value.updateLastKline(lastBar)
      }
    }
  } catch (err) {
    // 静默处理，不影响主流程
  }
}

// 检查是否需要加载新K线
const checkForNewKline = (syncLastBar = true) => {
  if (timeline.value) return
  if (klineData.value.length === 0 || !selectedTimeframe.value) return
  
  const lastKline = klineData.value[klineData.value.length - 1]
  if (!lastKline) return
  
  const now = Math.floor(Date.now() / 1000)
  const currentKlineTimestamp = alignToKlineTime(now * 1000, selectedTimeframe.value)
  
  // 后端在周期结束后延迟约12秒开始按交易对串行同步，前端等待30秒再整批校正，尽量避开批量同步窗口。
  const backendDelaySeconds = 30
  
  // 周期边界一到立即补出临时新柱，不再等待后端延迟。
  if (currentKlineTimestamp > lastKline.t) {
    appendProvisionalKline(currentKlineTimestamp)
  }

  // 临时柱等待后端权威数据，延迟结束后静默重载并校正。
  if (provisionalKlineTimestamp === currentKlineTimestamp &&
      (now - currentKlineTimestamp) >= backendDelaySeconds &&
      (now * 1000 - provisionalReloadRequestedAt) >= backendDelaySeconds * 1000) {
    // 保留临时柱标记，直到 loadKLineData 确认后端已返回同一时间戳，避免竞态下反复追加。
    provisionalReloadRequestedAt = now * 1000
    loadKLineData(true)
  }
  // 每次轮询都尝试获取最后一根K线的最新数据（含成交量），更新图表
  if (syncLastBar) fetchLastBar()
}

// 启动新K线检测（复用共享轮询）
const startNewKlineCheck = () => {
  // 历史复盘不得追加当前蜡烛或被实时行情覆盖。
  if (props.historicalOrder) return
  // 订阅共享轮询，传递回调函数，每次轮询时检查新K线
  botStore.subscribeToPolling(klineCheckSubscriberId, checkForNewKline)

  // 共享轮询间隔为60秒，无法及时感知周期边界；本地只做时间判断，每秒执行一次。
  newKlineCheckTimer = setInterval(() => checkForNewKline(false), 1000)
  
  // 立即检查一次
  checkForNewKline()
}

// 停止新K线检测
const stopNewKlineCheck = () => {
  // 取消订阅共享轮询
  botStore.unsubscribeFromPolling(klineCheckSubscriberId)
  if (newKlineCheckTimer) {
    clearInterval(newKlineCheckTimer)
    newKlineCheckTimer = null
  }
}

// symbol变化处理函数
const handleSymbolChange = async (newSymbol: string, oldSymbol: string) => {
  if (newSymbol && newSymbol !== oldSymbol) {
    // 1. 递增请求代次，使所有旧异步回调失效
    requestGeneration++
    
    // 2. 立即清空当前显示的K线数据，避免显示旧数据
    klineData.value = []
    provisionalKlineTimestamp = null
    provisionalReloadRequestedAt = 0
    tradeHistory.value = []
    scanResults.value = []
    scanDialogVisible.value = false
    scanRequestGeneration++
    hideTooltip()
    
    // 3. 清理图表上的订单标记
    if (chartCanvasRef.value) {
      chartCanvasRef.value.clearMarkers()
    }
    
    // 4. 加载新数据
    await loadKLineData()
    
    console.log(`✅ Symbol切换完成: ${oldSymbol} -> ${newSymbol}`)
  }
}

// 创建防抖函数（200ms延迟）
const debouncedHandleSymbolChange = debounce(handleSymbolChange, 200)

// 监听symbol变化（使用防抖）
watch(() => props.symbol, (newSymbol, oldSymbol) => {
  if (newSymbol && newSymbol !== oldSymbol) {
    // 立即清空数据，避免子组件在防抖延迟期间使用旧 symbol 的数据渲染
    requestGeneration++
    klineData.value = []
    tradeHistory.value = []
    scanResults.value = []
    scanDialogVisible.value = false
    scanRequestGeneration++
    hideTooltip()
    if (chartCanvasRef.value) {
      chartCanvasRef.value.clearMarkers()
    }
    
    debouncedHandleSymbolChange(newSymbol, oldSymbol)
  }
})

// 父页面会回传用户刚选的周期；值已一致时不要重复清空和请求图表。
watch(() => props.timeframe, (newTimeframe) => {
  if (!newTimeframe || newTimeframe === selectedTimeframe.value) return
  // 持仓定位能同时换交易对和周期，只请求一次更新后的组合。
  debouncedHandleSymbolChange.cancel()
  selectTimeframe(newTimeframe)
})

// 组件挂载时初始化
onMounted(() => {
  // 如果配置已经加载完成，直接加载数据；否则等待配置加载
  if (botStore.config || props.historicalOrder) {
    // 首页等完整配置后才挂载主图；随后到达的共享配置响应无需重发首屏行情。
    if (props.indicators && botStore.botConfig) hasInitialized = true
    // 配置已加载，设置正确的初始周期并加载数据
    selectedTimeframe.value = computedTimeframe.value
    loadKLineData()
  } else {
    // 配置未加载，等待 watch 首次触发时再加载数据
    // 注意：不要在这里 loadKLineData()，避免重复请求
  }
  // 订阅共享价格更新
  botStore.subscribeToPrices(priceSubscriberId)
  // 启动新K线检测
  startNewKlineCheck()
  window.addEventListener('keydown', handleExpandedEscape)
  window.addEventListener('resize', handleWindowResize)
  layoutObserver = new ResizeObserver(updateChartHeight)
  if (simpleContainerRef.value) layoutObserver.observe(simpleContainerRef.value)
  if (controlsWrapperRef.value) layoutObserver.observe(controlsWrapperRef.value)
})

// 组件卸载前同步清理
onBeforeUnmount(() => {
  // 卸载后所有行情和历史请求都应失效，避免仍在写入旧图表或缓存。
  debouncedHandleSymbolChange.cancel()
  requestGeneration++
  earlierGeneration++
  stopNewKlineCheck()
  window.removeEventListener('keydown', handleExpandedEscape)
  // 离开页面时释放滚动锁。
  if (isExpanded.value) document.body.style.overflow = previousBodyOverflow
  window.removeEventListener('resize', handleWindowResize)
  layoutObserver?.disconnect()
})

// 组件卸载时异步清理
onUnmounted(() => {
  botStore.unsubscribeFromPrices(priceSubscriberId)
})
</script>

<style scoped>
.kline-chart-simple-container {
  margin: 0;
  overflow: hidden;
  background: var(--bg-card);
  border-color: var(--border-color);
  transition: all 0.3s ease;
}

.kline-chart-simple-container.chart-expanded {
  position: fixed;
  /* 与价格看板共用底栏预留高度，避免成交量和时间轴被公共行情栏遮挡。 */
  inset: 0 0 var(--app-footer-height, 0px);
  z-index: 2000;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  height: calc(100dvh - var(--app-footer-height, 0px));
  margin: 0;
  padding: 0;
  transition: none;
}

.chart-expanded .chart-controls-wrapper {
  flex-shrink: 0;
}

.battle-dock { flex: 0 0 auto; height: clamp(105px, 15vh, 150px); }
.chart-container {
  position: relative;
}

.chart-expanded .chart-container {
  flex: 1;
  min-height: 0;
}

.chart-linked {
  display: flex;
  flex-direction: column;
  height: 100%;
  transition: none;
}

.chart-linked.chart-expanded { height: calc(100dvh - var(--app-footer-height, 0px)); }
.chart-linked .chart-container { flex: 1; min-height: 0; }
.chart-linked .chart-controls-wrapper { flex: 0 0 auto; }

</style>

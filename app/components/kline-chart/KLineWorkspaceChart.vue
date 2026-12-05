<!-- ==================== 首页 K 线主图与共享时间轴副图 ==================== -->
<template>
  <KLineChartSimple v-if="symbol" :symbol="symbol" :timeframe="timeframe" :indicators="indicators" :market-quote="marketQuote"
    :price-cards-open="priceCardsOpen" @open-price-cards="emit('open-price-cards')"
    @timeframe-change="emit('timeframe-change', $event)" @toolbar-height-change="emit('toolbar-height-change', $event)">
    <template #indicator-controls>
      <div class="indicator-buttons" role="group" :aria-label="`副图指标（最多选 ${MAX_KLINE_INDICATORS} 个）`">
        <button v-for="option in KLINE_INDICATORS" :key="option" type="button"
          :aria-pressed="indicators.includes(option)"
          :disabled="atIndicatorLimit && !indicators.includes(option)"
          :title="atIndicatorLimit && !indicators.includes(option) ? '请先取消一个已选指标' : undefined"
          @click="indicators = toggleKlineIndicator(indicators, option)">
          {{ option }}
        </button>
      </div>
    </template>
  </KLineChartSimple>
  <el-empty v-else description="等待交易对数据" />
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import KLineChartSimple from './KLineChartSimple.vue'
import { useBotStore } from '../../stores/bot'
import type { PriceData } from '../../../types/websocket'
import {
  DEFAULT_KLINE_INDICATORS, KLINE_INDICATORS, MAX_KLINE_INDICATORS, toggleKlineIndicator,
  type KlineIndicator, type KlineWorkspacePeriod
} from '../../utils/kline-indicators'

/** 首页主图只接受与副图兼容的 K 线周期。 */
const props = defineProps<{ symbol: string; timeframe: KlineWorkspacePeriod; priceCardsOpen?: boolean }>()
const emit = defineEmits<{
  'timeframe-change': [timeframe: string]
  'toolbar-height-change': [height: number]
  'open-price-cards': []
}>()

const botStore = useBotStore()
// 复用图表已订阅的实时行情；切换交易对时只读取新标的，未到数据则显示占位。
const marketQuote = computed<PriceData | null>(() =>
  botStore.prices[props.symbol.replace(/\//g, '').trim().toUpperCase()] ?? null
)

// 指标选择独立于交易对、主图周期和右侧面板，查看其他行情时保留当前副图。
const indicators = ref<readonly KlineIndicator[]>(DEFAULT_KLINE_INDICATORS)
const atIndicatorLimit = computed(() => indicators.value.length >= MAX_KLINE_INDICATORS)
</script>

<style scoped>
.indicator-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
  padding: 3px;
  border: 1px solid color-mix(in srgb, var(--border-color) 45%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--bg-card) 12%, transparent);
}
.indicator-buttons button {
  border: 1px solid color-mix(in srgb, var(--el-border-color) 55%, transparent);
  border-radius: 4px;
  padding: 3px 6px;
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  font-size: 11px;
  line-height: 16px;
  cursor: pointer;
}
.indicator-buttons button:not(:disabled):hover,
.indicator-buttons button[aria-pressed="true"] {
  border-color: var(--el-color-primary);
}
.indicator-buttons button[aria-pressed="true"] {
  background: color-mix(in srgb, var(--el-color-primary) 26%, transparent);
}
.indicator-buttons button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
@media (max-width: 480px) {
  .indicator-buttons button { padding-inline: 4px; }
}
</style>

// ==================== 共享已开启图层的盘口，不创建网络订阅 ====================
import { shallowReactive } from 'vue'
import type { OrderBookSnapshot } from '../../types/order-book'

/** 每个图表独立持有自己的槽位，卸载时不会误删另一个图表的数据。 */
interface VisibleDepth { symbol: string; status: string; book: OrderBookSnapshot | null }
export const visibleDepth = shallowReactive(new Map<symbol, VisibleDepth>())
export const depthSymbol = (symbol: string) => symbol.toUpperCase().replace(/:USDT$/, '').replace('/', '')

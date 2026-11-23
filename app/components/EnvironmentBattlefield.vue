<!-- ==================== 多空战场：共享图表盘口的增挂动画 ==================== -->
<template>
  <section ref="surface" class="battlefield" aria-label="多空盘口战场">
    <header title="当前可见盘口对称价区内，买卖挂单金额各占总挂单额的比例">
      <b class="buy">买 {{ buyPct==null?'—':buyPct.toFixed(1)+'%' }}</b>
      <select v-model.number="speed" class="speed" aria-label="部队动画速度" title="只调整动画速度，不影响盘口刷新">
        <option v-for="rate in speeds" :key="rate" :value="rate">{{ rate }}×</option>
      </select>
      <b class="sell">卖 {{ buyPct==null?'—':(100-buyPct).toFixed(1)+'%' }}</b>
    </header>
    <div v-if="!depth" class="waiting" role="status">{{ message }}</div>
    <template v-else>
      <svg :viewBox="`0 0 ${width} 150`" role="img" aria-label="战线按买卖挂单金额占比划分，部队和墙格表示盘口变化">
        <rect :width="width" height="150" class="sell" opacity=".14"/>
        <path :d="buyArea" fill="var(--bg-card)"/>
        <path :d="buyArea" class="buy" opacity=".14"/>
        <path :transform="`scale(${width/420} 1)`" d="M0 45H420 M0 68H420 M0 100H420 M0 140H420 M100 30L0 150 M165 30L125 150 M255 30L295 150 M320 30L420 150" fill="none" stroke="currentColor" opacity=".09"/>
        <path :d="frontier" class="frontier-line" :class="line>=width/2?'buy':'sell'" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
        <g v-for="bid in [true,false]" :key="String(bid)" :class="bid?'buy':'sell'" :transform="bid?'translate(12 43)':`translate(${width-12} 43) scale(-1 1)`">
          <path d="M0 73L2 20H14L17 73Z M2 20v-6h3v4h3v-4h3v4h3v-4h2v6Z M6 14V0h1v14Z M7 0l13 3-13 4Z"/>
          <rect v-for="n in Math.round(10*(bid?depth.share:1-depth.share))" :key="n" x="22" :y="73-n*6" width="5" height="4" rx="1"/>
        </g>
        <g v-for="m in actors" :key="m.id" :class="m.bid?'buy':'sell'">
          <g v-if="progress(m)<1" :transform="pose(m)">
            <template v-if="m.amount<10000">
              <circle cy="-9" r="2.5"/><path d="M0-6v7m0-1l-3 5m3-5 3 5m-2-9 8-4" fill="none" stroke="currentColor" stroke-width="2"/>
            </template>
            <template v-else-if="m.amount<50000">
              <path d="M-16-2l5-5 13 1 5-7 4-1 4 6-6 1-4 8H-8l-5 5 2-7Z"/><circle cx="-1" cy="-13" r="3"/>
              <path :d="`M-8 0l${stride(m)} 8M4 0l${-stride(m)} 8M-2-9l-2 7M0-8l20-5`" fill="none" stroke="currentColor" stroke-width="2"/>
            </template>
            <template v-else>
              <path d="M-17-3h30l4 4-5 6h-24l-6-6Z M-8-4l3-7H6l5 7Z"/><path d="M4-8l18-3" stroke="currentColor" stroke-width="3"/>
              <circle v-for="x in [-10,-3,4,11]" :key="x" :cx="x" cy="2" r="2" fill="var(--bg-card)"/>
              <path v-if="m.amount>=500000" d="M-9-5v-16l12 3-11 4" stroke="currentColor"/>
            </template>
          </g>
          <circle v-if="m.amount>=50000 && progress(m)>.65 && progress(m)<1" :cx="shotX(m)" :cy="m.y-8-8*Math.sin(Math.PI*(progress(m)-.65)/.35)" r="2.8"/>
          <g v-if="progress(m)>=1" :opacity="Math.max(0,1-(progress(m)-1)*2)">
            <circle :cx="frontAt(m.y)" :cy="m.y" :r="3+(progress(m)-1)*24" fill="none" stroke="currentColor"/>
            <text :x="frontAt(m.y)+(m.bid?-5:5)" :y="m.y-6-(progress(m)-1)*32" :text-anchor="m.bid?'end':'start'">+{{ amountText(m.amount) }}</text>
          </g>
        </g>
      </svg>
    </template>
    <footer>
      <span class="buy" title="可见买盘挂单额（USDT）">{{ depth?amountText(depth.buy):'—' }}</span>
      <span class="net" title="（买挂单额－卖挂单额）÷ 总挂单额；正值偏买，负值偏卖">盘口不平衡率 <b :class="imbalance==null || imbalance===0?'':imbalance>0?'buy':'sell'">{{ imbalance==null?'—':(imbalance>0?'+':'')+imbalance.toFixed(2)+'%' }}</b></span>
      <span class="sell" title="可见卖盘挂单额（USDT）">{{ depth?amountText(depth.sell):'—' }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { depthSymbol, visibleDepth } from '../composables/useVisibleDepth'
import { battleAdvances, battleLine, battleDepth, deploymentProfile } from '../utils/battle-depth'

/** 动画绑定一次真实的价格档增量，时间和纵深仅影响其绘制。 */
interface Advance { id:number; bid:boolean; amount:number; y:number; spawnFraction:number; born:number }
const props=defineProps<{symbol:string}>()
const feed=computed(()=>{
  const matches=[...visibleDepth.values()].filter(s=>s.symbol===depthSymbol(props.symbol))
  return matches.find(s=>s.status==='live' && s.book) ?? matches[0]
})
const depth=shallowRef<ReturnType<typeof battleDepth>>(null)
const imbalance=computed(()=>depth.value?.imbalancePercent??null)
const actors=shallowRef<Advance[]>([])
const clock=ref(0)
// 显示倍速以旧 0.25× 为基准；分离时钟系数以保留步态、炮弹和飘字的相对节奏。
const baseRate=0.25
const speeds=[0.25,0.5,1,2,3] as const
const speed=ref<number>(1)
const clockRate=computed(()=>speed.value*baseRate)
const speedKey='battlefield-animation-speed-v2'
let lastFrame=0
watch(speed,rate=>{try{localStorage.setItem(speedKey,String(rate))}catch{/* 存储不可用时仍允许本次调速。 */}})
// 分界、顶部占比和底部金额均来自同一帧可见订单簿。
const buyPct=computed(()=>depth.value?100*depth.value.share:null)
const surface=ref<HTMLElement|null>(null), width=ref(420)
let sizeObserver:ResizeObserver|undefined
const line=computed(()=>battleLine((buyPct.value??0)/100)*width.value/420)
// 等距折点的内部偏移总和为零，折线不改变红绿面积占比；到画布边缘时收窄起伏。
const offsets=[0,3,-2,-6,1,5,2,-4,-1,4,-2,0]
// 十个内部折点均匀采样一整周期，让微波沿战线流动而不改变两侧面积。
const movingOffsets=computed(()=>{
  const phase=clock.value*(2*Math.PI/4000)
  return offsets.map((base,i)=>reduced||i===0||i===offsets.length-1?base:
    base+2*Math.sin(2*Math.PI*(i-1)/(offsets.length-2)-phase))
})
/** 按纵坐标插值得到真实边界，底色、部队终点和命中提示共用同一条线。 */
function frontAt(y:number){
  const i=Math.max(0,Math.min(1,y/150))*(offsets.length-1), j=Math.floor(i)
  const points=movingOffsets.value, a=points[j]!, b=points[Math.min(j+1,points.length-1)]!
  const u=i-j
  // 三次缓动与下方贝塞尔路径一致，转角处切线连续，命中点仍贴在边界上。
  return line.value+(a+(b-a)*u*u*(3-2*u))*Math.min(1,line.value/8,(width.value-line.value)/8)
}
const knotStep=150/(offsets.length-1)
const frontier=computed(()=>offsets.map((_,i)=>{
  const y=knotStep*i, x=frontAt(y)
  if(!i)return `M${x} 0`
  return `C${frontAt(y-knotStep)} ${y-2*knotStep/3} ${x} ${y-knotStep/3} ${x} ${y}`
}).join(' '))
const buyArea=computed(()=>`${frontier.value} L0 150 L0 0 Z`)
const message=computed(()=>!feed.value?'开启图表的「盘口挂单」后，这里会显示战场。'
  :feed.value.status==='capacity'?'盘口连接已满，请在图表盘口处重试。'
  :feed.value.status==='disconnected'?'盘口连接中断，等待恢复。':'等待有效盘口快照…')
let baseline:ReturnType<typeof battleDepth>=null, id=0, raf=0, reduced=false
// 两侧独立限频；慢放时同步拉开出场间隔，避免单位在屏幕上堆积。
const spawnSlots=new Map<boolean,{last:number; credit:number}>()
const amountText=(v:number)=>v>=1e4?`${Number((v/1e4).toFixed(2))}万`:v.toLocaleString('zh-CN',{maximumFractionDigits:2})
const progress=(m:Advance)=>Math.max(0,(clock.value-m.born)/1500)
const stride=(m:Advance)=>3*Math.sin((clock.value-m.born)/65)
const target=(m:Advance)=>Math.max(0,Math.min(width.value,frontAt(m.y)+(m.amount>=50000?(m.bid?-24:24):0)))
const position=(m:Advance)=>{
  const edge=m.bid?0:width.value, stop=target(m)
  const start=edge+(stop-edge)*m.spawnFraction
  return start+(stop-start)*Math.min(1,progress(m))
}
const pose=(m:Advance)=>`translate(${position(m)} ${m.y}) scale(${m.bid?1:-1} 1)`
const shotX=(m:Advance)=>position(m)+(frontAt(m.y)-position(m))*(progress(m)-.65)/.35
/** 断线、暂停推送或重新同步时清空基准，不把恢复后的存量画成增量。 */
function reset(){baseline=null;depth.value=null;actors.value=[];spawnSlots.clear()}
watch(feed,(s,old)=>{
  if(!s?.book || s.status!=='live' || Date.now()-s.book.updatedAt>10000){reset();return}
  const next=battleDepth(s.book)
  if(!next){reset();return}
  if(!baseline || old?.book?.coverage?.lower!==s.book.coverage?.lower || old?.book?.coverage?.upper!==s.book.coverage?.upper) {
    baseline=null;actors.value=[];spawnSlots.clear()
  }
  const now=clock.value
  // 留出画布底边的数据区，避免移动单位与金额文字重叠。
  // 只在真实增挂触发时抽取一次出生坐标；避开上下数字，不在重绘或调速时重新抽取。
  const candidates=battleAdvances(baseline,next)
  const realNow=performance.now()
  const selected=[true,false].flatMap(bid=>{
    const slot=spawnSlots.get(bid)
    const {interval,strongestShare}=deploymentProfile(next,bid,speed.value)
    if(slot && realNow-slot.last<interval)return []
    const side=candidates.filter(m=>m.bid===bid)
    if(!side[0])return []
    // 有两种候选时按累计权重轮换，优势方更常展示大额增挂；没有候选绝不补造。
    let credit=slot?.credit??0.5
    let move=side[0]
    if(side[1]){
      credit+=strongestShare
      if(credit>=1)credit-=1
      else move=side[1]
    }
    spawnSlots.set(bid,{last:realNow,credit})
    return [move]
  })
  const additions=selected.map(m=>({...m,id:++id,born:now,
    y:36+Math.random()*77,spawnFraction:0.08+Math.random()*0.34}))
  // 慢速时在途单位更多，按倍速调整上限，避免尚未抵达的单位被新一帧挤掉。
  if(additions.length&&!reduced) actors.value=[...actors.value,...additions].slice(-Math.ceil(24/clockRate.value))
  baseline=next;depth.value=next
},{immediate:true})
/** 没有可用盘口时不驱动渲染；恢复后从新的基准帧开始。 */
function tick(now:number){
  raf=requestAnimationFrame(tick)
  const elapsed=now-lastFrame
  if(elapsed<32)return
  lastFrame=now
  if(!depth.value)return
  if(Date.now()-depth.value.time>10000){reset();return}
  // 行军、马步、炮弹和飘字共用动画时钟；中途换速不会让在途单位跳位，盘口过期仍按真实时间判断。
  clock.value+=elapsed*clockRate.value
  if(actors.value.some(m=>progress(m)>=1.5))actors.value=actors.value.filter(m=>progress(m)<1.5)
}
onMounted(()=>{
  // 纵向坐标保持 150，横向按底栏实测宽高比扩展；不拉伸骑兵和坦克。
  sizeObserver=new ResizeObserver(([entry])=>{
    if(entry && entry.contentRect.height>0)width.value=150*entry.contentRect.width/entry.contentRect.height
  })
  if(surface.value)sizeObserver.observe(surface.value)
  try{
    const current=localStorage.getItem(speedKey)
    // 旧偏好按实际速度换算，例如旧 0.25× → 新 1×，而非继续套用旧数字。
    const saved=current===null?Number(localStorage.getItem('battlefield-animation-speed'))/baseRate:Number(current)
    // 原 4× 已移除，保留快档偏好并回落到最接近的 3×。
    if(saved===4)speed.value=3
    else if(speeds.some(rate=>rate===saved))speed.value=saved
  }catch{/* 无本地偏好时使用标准速度。 */}
  reduced=matchMedia('(prefers-reduced-motion: reduce)').matches
  lastFrame=performance.now();raf=requestAnimationFrame(tick)
})
onBeforeUnmount(()=>{sizeObserver?.disconnect();cancelAnimationFrame(raf)})
</script>

<style scoped>
.battlefield{height:100%;overflow:hidden;background:var(--bg-hover)}
.battlefield{position:relative}
header,footer{display:flex;align-items:center;justify-content:space-between;padding:4px 9px;gap:6px}
/* 占比叠在战场两角，不再为标题单独占行，也不拦截画布上的指针。 */
header{position:absolute;inset:0 0 auto;z-index:1;pointer-events:none;text-shadow:0 1px 2px var(--bg-card)}
.speed{pointer-events:auto;border:0;border-radius:4px;background:transparent;color:var(--text-secondary);opacity:.6;font:inherit;font-size:11px;cursor:pointer}
.speed:hover,.speed:focus-visible{opacity:1;background:var(--bg-card)}
.speed option{background:var(--bg-card);color:var(--text-primary)}
header,footer{font-variant-numeric:tabular-nums}
footer{position:absolute;inset:auto 0 0;z-index:1;display:grid;grid-template-columns:1fr auto 1fr;pointer-events:none;text-shadow:0 1px 2px var(--bg-card)}footer span:last-child{text-align:right}
footer,.waiting{font-size:12px;color:var(--text-secondary)}
@container environment-detail (max-width:360px){footer{padding-inline:5px;gap:2px;font-size:11px}}
.waiting{height:100%;display:grid;place-items:center;text-align:center}
svg{display:block;width:100%;height:100%;background:var(--bg-card)}
.buy{color:var(--el-color-success);fill:currentColor}.sell{color:var(--el-color-danger);fill:currentColor}
.battlefield .frontier-line{fill:none;opacity:.68;filter:drop-shadow(0 0 1.2px currentColor)}
text{font:600 12px system-ui;paint-order:stroke;stroke:var(--bg-card);stroke-width:2.5px}
</style>

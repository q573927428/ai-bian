// ==================== 盘口战场快照差分回归 ====================
import test from 'node:test'
import assert from 'node:assert/strict'
import { battleDepth, battleAdvances, battleLine, deploymentProfile } from '../app/utils/battle-depth.ts'

test('出兵优势跟随挂单金额反转，均衡恢复基准，慢放不改变选兵权重',()=>{
  const book={buy:70000,sell:30000}
  const neutral=deploymentProfile({buy:50000,sell:50000},true,1), buy=deploymentProfile(book,true,1), sell=deploymentProfile(book,false,1)
  assert.deepEqual(neutral,{interval:1350,strongestShare:.5})
  assert.ok(buy.interval<neutral.interval && sell.interval>neutral.interval)
  assert.ok(buy.strongestShare>sell.strongestShare)
  assert.deepEqual(buy,deploymentProfile({buy:30000,sell:70000},false,1))
  assert.deepEqual(deploymentProfile(book,true,.25),{...buy,interval:buy.interval*4})
})

test('战线不放大；占比和不平衡率均按挂单金额而非挂单数量',()=>{
  assert.deepEqual([0,.25,.5,.75,1].map(battleLine),[0,105,210,315,420])
  const d=book(1000,1)
  assert.equal(d.share,99.9/200)
  assert.ok(Math.abs(d.imbalancePercent+0.1)<1e-9)
  assert.ok(battleLine(d.share)<210)
})

test('轻微盘口噪声不抢优势，55:45 的出兵适度倾斜且不提高总体预算',()=>{
  const profile=(buy,bid)=>deploymentProfile({buy,sell:100-buy},bid,1)
  assert.deepEqual(profile(51,true),profile(50,false))
  const left=profile(55,true),right=profile(55,false)
  assert.ok(right.interval/left.interval>1.35 && right.interval/left.interval<1.5)
  assert.ok(left.strongestShare>.55 && left.strongestShare<.6)
  assert.ok(right.strongestShare>.4 && right.strongestShare<.45)
  assert.ok(Math.abs(1/left.interval+1/right.interval-2/1350)<1e-12)
})

const book = (updatedAt, size, extra={}) => battleDepth({symbol:'BTCUSDT',status:'live',updatedAt,
  coverage:{lower:90,upper:110},bids:[[99.9,size],[98,1000]],asks:[[100.1,1]],...extra})
test('只取对称近价档，首次、重复帧和减挂均不出兵',()=>{
  const a=book(1000,2)
  assert.equal(a.buy,199.8)
  for(const [prev,next] of [[null,a],[a,a],[a,book(1500,1)],[a,book(12000,3)]]){
    assert.deepEqual(battleAdvances(prev,next),[])
  }
})
test('仅出现真实同价档增挂；新进入可见窗口的存量不出兵',()=>{
  const a=book(1000,2),b=book(1500,4)
  assert.deepEqual(battleAdvances(a,b),[{bid:true,amount:199.8,price:99.9}])
  assert.deepEqual(battleAdvances({...a,lower:99.95},b),[])
  assert.equal(book(2000,4,{status:'stale'}),null)
})

test('每侧保留最大增挂，优先补不同兵种；同兵种时取次大，不虚构小单',()=>{
  const prev=book(1000,2)
  const next={...prev,time:1500,bids:new Map([[99.8,600000],[99.7,80000],[99.6,10000]]),
    asks:new Map([[100.2,90000],[100.3,50000],[100.4,70000]])}
  assert.deepEqual(battleAdvances(prev,next).map(m=>[m.bid,m.amount]),
    [[true,600000],[true,10000],[false,90000],[false,70000]])
  next.bids.set(99.6,9999)
  assert.equal(battleAdvances(prev,next)[1].amount,9999)
})

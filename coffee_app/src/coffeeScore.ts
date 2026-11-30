import type {Coffee,Shot} from './api'

function day(value?:string|null){
 if(!value)return null
 const dateOnly=/^\d{4}-\d{2}-\d{2}$/.test(value)?value+'T12:00:00Z':/^\d{1,2} [A-Za-z]+ \d{4}$/.test(value)?value+' 12:00:00 UTC':value
 const time=Date.parse(dateOnly)
 return Number.isNaN(time)?null:Math.floor(time/86400000)
}

// Rule-of-thumb freshness windows in active days: lighter roasts rest longer
// and keep longer. Unknown roast levels use the medium window.
const ROAST_WINDOWS:Record<string,[number,number]>={light:[10,35],medium_light:[10,35],medium:[7,28],medium_dark:[4,21],dark:[4,21]}
export function roastWindowDays(coffee:Pick<Coffee,'roast_level'>):[number,number]{return ROAST_WINDOWS[coffee.roast_level||'']||ROAST_WINDOWS.medium}
const AGE_HALF_LIFE=14
// Each 3 days outside the coffee's freshness window halves a brew's weight.
const WINDOW_HALF_LIFE=3
// A brew outside the window that rates below the owner's usual explains itself:
// too fresh or past peak, not necessarily a weak bean. Its weight is halved again.
const OUT_OF_WINDOW_LOW_FACTOR=.5
// Evidence is shrunk toward the owner's typical in-window rating, worth this many
// in-window brews, so one off-window rating cannot define a bean.
const PRIOR_WEIGHT=1
const DEFAULT_PRIOR=3.5
const PEAK_SHARE=.25
// Older brews of the same bean fade so taste can drift, but are never dropped.
const RECENCY_HALF_LIFE=180

export function coffeeAgeDays(coffee:Coffee,asOf:string){
 const roast=day(coffee.roast_date),current=day(asOf)
 if(roast==null||current==null||current<roast)return null
 if(coffee.bag_g&&coffee.bag_g>(coffee.frozen_g||0)&&!coffee.source_coffee_id)return current-roast
 const freeze=day(coffee.freeze_date)
 if(freeze==null||freeze<roast||current<freeze)return current-roast
 const thaw=day(coffee.thaw_date)
 if(thaw!=null&&thaw<freeze)return null
 return freeze-roast+(thaw!=null&&current>=thaw?current-thaw:0)
}

export function coffeeScore(shots:Shot[],coffee:Coffee,coffees:Coffee[]=[coffee]){
 // Score the bean, not one bag: every bag and thaw of it shares the evidence.
 const bagId=coffee.source_coffee_id||coffee.id
 const group=coffees.filter(row=>coffee.bean_id?row.bean_id===coffee.bean_id:row.id===bagId||row.source_coffee_id===bagId)
 const byId=new Map(group.map(row=>[row.id,row]))
 const rated=shots.filter(shot=>byId.has(shot.coffee_id)&&shot.status==='logged'&&shot.rating!=null&&Number.isFinite(shot.rating)&&shot.rating>=1&&shot.rating<=5&&!shot.choked&&!['adjust','bad','choked'].includes(shot.outcome||''))
  .map(shot=>({shot,day:day(shot.date),age:coffeeAgeDays(byId.get(shot.coffee_id)!,shot.date)}))
  .sort((a,b)=>(b.day??-Infinity)-(a.day??-Infinity)||(Date.parse(b.shot.recorded_at||'')||0)-(Date.parse(a.shot.recorded_at||'')||0)||(a.shot.id||'').localeCompare(b.shot.id||''))
 if(!rated.length)return {score:null,count:0,inWindow:0}
 const latest=rated[0]
 const outside=(shot:Shot,age:number|null)=>{if(age==null)return null;const [start,end]=roastWindowDays(byId.get(shot.coffee_id)!);return Math.max(start-age,age-end,0)}
 // The owner's typical rating for coffees brewed inside their window.
 const all=new Map(coffees.map(row=>[row.id,row]));all.set(coffee.id,coffee)
 const typical=shots.flatMap(shot=>{const row=all.get(shot.coffee_id);if(!row||shot.status!=='logged'||shot.rating==null||!Number.isFinite(shot.rating)||shot.rating<1||shot.rating>5||shot.choked||['adjust','bad','choked'].includes(shot.outcome||''))return []
  const age=coffeeAgeDays(row,shot.date),[start,end]=roastWindowDays(row);return age!=null&&age>=start&&age<=end?[shot.rating]:[]})
 const prior=typical.length>=3?typical.reduce((sum,rating)=>sum+rating,0)/typical.length:DEFAULT_PRIOR
 const entries=rated.map(({shot,day:shotDay,age})=>{
  // Across batches, the age can reset after thawing. Compare both directions:
  // a months-later batch at day 12 should still learn from earlier day-12 brews.
  // Missing roast dates fall back to elapsed brew days; undated shots are neutral.
  const gap=age!=null&&latest.age!=null?Math.abs(latest.age-age):latest.day!=null&&shotDay!=null?Math.max(0,latest.day-shotDay):0
  const elapsed=latest.day!=null&&shotDay!=null?Math.max(0,latest.day-shotDay):0
  const out=outside(shot,age)
  const window=out==null?-Math.log2(.6):out/WINDOW_HALF_LIFE+(out>0&&shot.rating!<prior?-Math.log2(OUT_OF_WINDOW_LOW_FACTOR):0)
  return {rating:shot.rating!,relative:gap/AGE_HALF_LIFE+elapsed/RECENCY_HALF_LIFE,window,inWindow:out===0,weight:0}
 })
 // Age and calendar gaps are relative, so normalize them: even very old bags keep
 // a finite score. The freshness window is absolute: off-window evidence stays small.
 const minimumRelative=entries.reduce((minimum,entry)=>Math.min(minimum,entry.relative),Infinity)
 entries.forEach(entry=>{entry.weight=Math.pow(2,minimumRelative-entry.relative-entry.window)})
 const weight=entries.reduce((sum,entry)=>sum+entry.weight,0)+PRIOR_WEIGHT
 const mean=(entries.reduce((sum,entry)=>sum+entry.rating*entry.weight,0)+prior*PRIOR_WEIGHT)/weight
 // Better shots add a small lift proportional to their evidence weight. One
 // lucky or out-of-window high rating no longer gets a fixed 25% peak bonus.
 const peakLift=entries.reduce((sum,entry)=>sum+Math.max(0,entry.rating-mean)*entry.weight,0)/weight
 return {score:(mean+PEAK_SHARE*peakLift).toFixed(1),count:entries.length,inWindow:entries.filter(entry=>entry.inWindow).length}
}

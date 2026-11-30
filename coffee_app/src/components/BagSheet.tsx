import {useEffect,useRef,useState} from 'react'
import {api,today} from '../api'
import type {Bean,Coffee,Shot} from '../api'
import './BagSheet.css'

// One small sheet for every bag action: a plain list of the bean's bags,
// add a bag (new or existing coffee), take some out of the freezer, or edit
// any bag's dates.
export type BagSheetMode=
 |{kind:'bag';beanId:string}
 |{kind:'add';beanId?:string}
 |{kind:'out';bag:Coffee}
 |{kind:'edit';bag:Coffee}

type Props={mode:BagSheetMode|null;beans:Bean[];coffees:Coffee[];shots:Shot[];onClose:()=>void;onSaved:(selectId?:string)=>Promise<void>;onMode:(mode:BagSheetMode)=>void;archived?:boolean}
type OutDate={row?:Coffee;date:string;removed?:boolean}
const NEW='new'
const dateValue=(value='')=>{if(/^\d{4}-\d{2}-\d{2}$/.test(value))return value;const time=Date.parse(value);if(Number.isNaN(time))return '';const d=new Date(time);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}
const label=(value='')=>{const v=dateValue(value);return v?new Date(v+'T12:00:00').toLocaleDateString(undefined,{day:'numeric',month:'short'}):''}
const levels=[['','Roast level'],['light','Light'],['medium_light','Medium-light'],['medium','Medium'],['medium_dark','Medium-dark'],['dark','Dark']]
const newestFirst=(a:string,b:string)=>b.localeCompare(a)

export default function BagSheet({mode,beans,coffees,shots,onClose,onSaved,onMode,archived}:Props){
 const dialog=useRef<HTMLDialogElement>(null)
 const [beanId,setBeanId]=useState(NEW),[name,setName]=useState(''),[brand,setBrand]=useState(''),[level,setLevel]=useState('')
 const [roasted,setRoasted]=useState(''),[frozen,setFrozen]=useState(false),[frozenOn,setFrozenOn]=useState(''),[outOn,setOutOn]=useState('')
 const [outs,setOuts]=useState<OutDate[]>([])
 const [busy,setBusy]=useState(false),[error,setError]=useState('')
 const outsOf=(bag:Coffee)=>coffees.filter(row=>row.source_coffee_id===bag.id).sort((a,b)=>newestFirst(dateValue(a.thaw_date),dateValue(b.thaw_date)))
 const logged=(id:string)=>shots.filter(shot=>shot.coffee_id===id&&shot.status==='logged').length
 useEffect(()=>{
  if(!mode){dialog.current?.open&&dialog.current.close();return}
  setError('')
  if(mode.kind==='add'){setBeanId(mode.beanId||NEW);setName('');setBrand('');setLevel('');setRoasted('');setFrozen(false);setFrozenOn('')}
  if(mode.kind==='out')setOutOn(today())
  if(mode.kind==='edit'){setRoasted(dateValue(mode.bag.roast_date));setFrozen(!!mode.bag.freeze_date);setFrozenOn(dateValue(mode.bag.freeze_date));setOuts(outsOf(mode.bag).map(row=>({row,date:dateValue(row.thaw_date)})))}
  if(!dialog.current?.open)dialog.current?.showModal()
 },[mode])
 if(!mode)return <dialog ref={dialog} className="bag-sheet" aria-label="Bag" onClose={onClose}/>
 const backTo:BagSheetMode|undefined=mode.kind==='out'||mode.kind==='edit'?{kind:'bag',beanId:mode.bag.bean_id||''}:undefined
 const title=mode.kind==='add'?'Add a bag':mode.kind==='out'?'Took some out':mode.kind==='edit'?'Edit bag':'Bag details'
 async function run(action:()=>Promise<string|undefined>,next?:BagSheetMode){
  if(busy)return;setBusy(true);setError('')
  try{const id=await action();await onSaved(id);next?onMode(next):onClose()}catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 const save=()=>run(async()=>{
  if(mode.kind==='out'){
   const bag=mode.bag
   const saved=await api('/coffees','POST',{...bag,id:undefined,revision:0,source_coffee_id:bag.id,thaw_date:outOn,current:undefined,created_at:undefined})
   return saved.id
  }
  if(mode.kind==='edit'){
   const {bag}=mode,freeze=frozen?frozenOn:'',shared={roast_date:roasted,freeze_date:freeze}
   await api('/coffees/'+bag.id,'PUT',{...bag,...shared})
   for(const out of outs){
    if(out.row&&out.removed)await api(`/coffees/${out.row.id}?revision=${out.row.revision}`,'DELETE')
    else if(out.row)await api('/coffees/'+out.row.id,'PUT',{...out.row,...shared,thaw_date:out.date})
    else if(out.date&&!out.removed)await api('/coffees','POST',{...bag,id:undefined,revision:0,source_coffee_id:bag.id,...shared,thaw_date:out.date,current:undefined,created_at:undefined})
   }
   return undefined
  }
  let bean:Bean|undefined=beans.find(row=>row.id===beanId)
  if(beanId===NEW){
   if(!name.trim())throw new Error('Enter the coffee name.')
   bean=await api('/beans','POST',{name:name.trim(),brand:brand.trim(),roast_level:level,record_kind:'bean',revision:0})
  }
  if(!bean)throw new Error('Choose a coffee.')
  const saved=await api('/coffees','POST',{...bean,id:undefined,revision:0,archived:false,bean_id:bean.id,source_coffee_id:'',roast_date:roasted,freeze_date:frozen?frozenOn:'',thaw_date:''})
  return saved.id
 },backTo)
 async function remove(){
  if(!mode||mode.kind!=='edit')return
  const {bag}=mode,count=[bag,...outsOf(bag)].reduce((sum,row)=>sum+logged(row.id),0)
  // A deleted bag takes its shots out of the logbook, so a bag with shots stays.
  if(count){setError(`This bag has ${count} logged shot${count===1?'':'s'}, so it can't be deleted. Edit its dates instead.`);return}
  if(!window.confirm('Delete this bag?'))return
  await run(async()=>{await api(`/coffees/${bag.id}?revision=${bag.revision}`,'DELETE');return undefined},backTo)
 }
 const bags=(id:string)=>coffees.filter(row=>row.bean_id===id&&!row.source_coffee_id).length
 const list=mode.kind==='bag'?coffees.filter(row=>row.bean_id===mode.beanId&&!row.source_coffee_id).sort((a,b)=>newestFirst(dateValue(a.roast_date),dateValue(b.roast_date))):[]
 const setOut=(index:number,change:Partial<OutDate>)=>setOuts(rows=>rows.map((row,i)=>i===index?{...row,...change}:row))
 return <dialog ref={dialog} className="bag-sheet" aria-labelledby="bag-sheet-title" onClose={onClose} onCancel={e=>{if(busy)e.preventDefault()}}>
  <div className="dialog-header"><h2 id="bag-sheet-title">{title}</h2><button type="button" disabled={busy} aria-label="Close" onClick={onClose}>×</button></div>
  {error&&<p role="alert" className="error">{error}</p>}
  {mode.kind==='bag'?<div className="bag-list">
   {list.map((bag,index)=>{const dates=outsOf(bag).map(row=>label(row.thaw_date)).filter(Boolean)
    return <div className="bag-row" key={bag.id}>
     <button type="button" className="bag-row-main" onClick={()=>onMode({kind:'edit',bag})}>
      <span>Roasted {label(bag.roast_date)||'date not set'}</span>
      <small>{bag.freeze_date?`Frozen ${label(bag.freeze_date)}${dates.length?` · Out ${dates.join(', ')}`:''}`:'Room temp'}</small>
     </button>
     {index===0&&bag.freeze_date&&<button type="button" className="bag-row-out" disabled={archived} onClick={()=>onMode({kind:'out',bag})}>Took some out</button>}
    </div>})}
   {!list.length&&<p className="bag-hint">No bags yet.</p>}
   <button type="button" className="bag-option" onClick={()=>onMode({kind:'add',beanId:mode.beanId})}><span>+ Add a bag</span></button>
  </div>:<form className="bag-form" onSubmit={e=>{e.preventDefault();save()}}>
   {mode.kind==='add'&&<fieldset className="bag-field"><legend>Which coffee</legend>
    {beans.filter(bean=>!bean.archived).map(bean=><button type="button" key={bean.id} className="bag-option" aria-pressed={beanId===bean.id} onClick={()=>setBeanId(bean.id)}><span>{[bean.brand,bean.name].filter(Boolean).join(' ')}</span><small>{bags(bean.id)} bag{bags(bean.id)===1?'':'s'}</small></button>)}
    <button type="button" className="bag-option" aria-pressed={beanId===NEW} onClick={()=>setBeanId(NEW)}><span>+ New coffee</span></button>
    {beanId===NEW&&<div className="bag-new">
     <input placeholder="Name, for example Finca La Esperanza" value={name} autoFocus onChange={e=>setName(e.target.value)}/>
     <input placeholder="Roaster or brand" value={brand} onChange={e=>setBrand(e.target.value)}/>
     <select aria-label="Roast level" value={level} onChange={e=>setLevel(e.target.value)}>{levels.map(([value,text])=><option key={value} value={value}>{text}</option>)}</select>
    </div>}
   </fieldset>}
   {mode.kind==='out'?<>
    <label className="bag-field">Out of the freezer on<input type="date" value={outOn} onChange={e=>setOutOn(e.target.value)}/></label>
    <p className="bag-hint">Freshness counts from this date. Time in the freezer doesn't age the coffee.</p>
   </>:<>
    <label className="bag-field">Roasted on<input type="date" value={roasted} onChange={e=>setRoasted(e.target.value)}/></label>
    <fieldset className="bag-field"><legend>Storage</legend>
     <div className="bag-seg"><button type="button" aria-pressed={!frozen} onClick={()=>setFrozen(false)}>Room temp</button><button type="button" aria-pressed={frozen} onClick={()=>{setFrozen(true);setFrozenOn(frozenOn||roasted||today())}}>Freezer</button></div>
    </fieldset>
    {frozen&&<label className="bag-field">Frozen on<input type="date" value={frozenOn} onChange={e=>setFrozenOn(e.target.value)}/></label>}
    {mode.kind==='edit'&&frozen&&<fieldset className="bag-field"><legend>Out of the freezer</legend>
     {outs.map((out,index)=>!out.removed&&<div className="bag-out" key={index}><input type="date" value={out.date} onChange={e=>setOut(index,{date:e.target.value})}/><button type="button" aria-label="Remove date" onClick={()=>{const count=out.row?logged(out.row.id):0;if(count)setError(`${count} logged shot${count===1?'':'s'} belong to this date, so it can't be removed. Change the date instead.`);else setOut(index,{removed:true})}}>×</button></div>)}
     <button type="button" className="bag-add-date" onClick={()=>setOuts(rows=>[{date:today()},...rows])}>+ Add date</button>
    </fieldset>}
   </>}
   <div className="bag-actions">
    <button className="primary save" disabled={busy}>{busy?'Saving…':mode.kind==='add'?'Add bag':'Save'}</button>
    {backTo&&<button type="button" disabled={busy} onClick={()=>onMode(backTo)}>Cancel</button>}
    {mode.kind==='edit'&&<button type="button" className="bag-delete" disabled={busy} onClick={remove}>Delete bag</button>}
   </div>
  </form>}
 </dialog>
}

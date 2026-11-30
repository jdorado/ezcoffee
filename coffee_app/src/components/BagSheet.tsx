import {useEffect,useRef,useState} from 'react'
import {api,today} from '../api'
import type {Bean,Coffee} from '../api'
import './BagSheet.css'

// One small sheet for every bag action: add a bag (new or existing coffee),
// take some out of the freezer, or fix a bag's dates.
export type BagSheetMode=
 |{kind:'add';beanId?:string}
 |{kind:'out';bag:Coffee}
 |{kind:'edit';bag:Coffee;out?:Coffee}
 |{kind:'bag';bag:Coffee;out?:Coffee}

type Props={mode:BagSheetMode|null;beans:Bean[];coffees:Coffee[];onClose:()=>void;onSaved:(selectId?:string)=>Promise<void>;onMode:(mode:BagSheetMode)=>void;archived?:boolean}
const NEW='new'
const dateValue=(value='')=>{if(/^\d{4}-\d{2}-\d{2}$/.test(value))return value;const time=Date.parse(value);if(Number.isNaN(time))return '';const d=new Date(time);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}
const levels=[['','Roast level'],['light','Light'],['medium_light','Medium-light'],['medium','Medium'],['medium_dark','Medium-dark'],['dark','Dark']]

export default function BagSheet({mode,beans,coffees,onClose,onSaved,onMode,archived}:Props){
 const dialog=useRef<HTMLDialogElement>(null)
 const [beanId,setBeanId]=useState(NEW),[name,setName]=useState(''),[brand,setBrand]=useState(''),[level,setLevel]=useState('')
 const [roasted,setRoasted]=useState(''),[frozen,setFrozen]=useState(false),[frozenOn,setFrozenOn]=useState(''),[outOn,setOutOn]=useState('')
 const [busy,setBusy]=useState(false),[error,setError]=useState('')
 useEffect(()=>{
  if(!mode){dialog.current?.open&&dialog.current.close();return}
  setError('')
  if(mode.kind==='add'){setBeanId(mode.beanId||NEW);setName('');setBrand('');setLevel('');setRoasted('');setFrozen(false);setFrozenOn('')}
  if(mode.kind==='out')setOutOn(today())
  if(mode.kind==='edit'){setRoasted(dateValue(mode.bag.roast_date));setFrozen(!!mode.bag.freeze_date);setFrozenOn(dateValue(mode.bag.freeze_date));setOutOn(dateValue(mode.out?.thaw_date))}
  if(!dialog.current?.open)dialog.current?.showModal()
 },[mode])
 if(!mode)return <dialog ref={dialog} className="bag-sheet" aria-label="Bag" onClose={onClose}/>
 const title=mode.kind==='add'?'Add a bag':mode.kind==='out'?'Took some out':mode.kind==='edit'?'Edit bag':'Bag details'
 async function run(action:()=>Promise<string|undefined>){
  if(busy)return;setBusy(true);setError('')
  try{const id=await action();await onSaved(id);onClose()}catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 function validDates(){
  if(!roasted)throw new Error('Enter the roast date.')
  if(frozen&&!frozenOn)throw new Error('Enter the freeze date.')
 }
 const save=()=>run(async()=>{
  if(mode.kind==='out'){
   if(!outOn)throw new Error('Enter the date it came out.')
   const bag=mode.bag
   const saved=await api('/coffees','POST',{...bag,id:undefined,revision:0,source_coffee_id:bag.id,thaw_date:outOn,current:undefined,created_at:undefined})
   return saved.id
  }
  validDates()
  if(mode.kind==='edit'){
   const {bag,out}=mode
   await api('/coffees/'+bag.id,'PUT',{...bag,roast_date:roasted,freeze_date:frozen?frozenOn:''})
   if(out&&outOn)await api('/coffees/'+out.id,'PUT',{...out,roast_date:roasted,freeze_date:frozen?frozenOn:'',thaw_date:outOn})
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
 })
 async function remove(){
  if(!mode||mode.kind!=='edit'||!window.confirm('Delete this bag? Its shots will leave the visible logbook.'))return
  const {bag}=mode
  await run(async()=>{await api(`/coffees/${bag.id}?revision=${bag.revision}`,'DELETE');return undefined})
 }
 const label=(value='')=>value?new Date(dateValue(value)+'T12:00:00').toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'}):''
 const bags=(id:string)=>coffees.filter(row=>row.bean_id===id&&!row.source_coffee_id).length
 return <dialog ref={dialog} className="bag-sheet" aria-labelledby="bag-sheet-title" onClose={onClose} onCancel={e=>{if(busy)e.preventDefault()}}>
  <div className="dialog-header"><h2 id="bag-sheet-title">{title}</h2><button type="button" disabled={busy} aria-label="Close" onClick={onClose}>×</button></div>
  {error&&<p role="alert" className="error">{error}</p>}
  {mode.kind==='bag'?<div className="bag-card">
   <div className="bag-card-title">Roasted {label(mode.bag.roast_date)}{mode.bag.freeze_date&&<span className="bag-card-pill">Frozen</span>}</div>
   <small>{mode.bag.freeze_date?`Frozen ${label(mode.bag.freeze_date)} · ${mode.out?.thaw_date?`Last out of the freezer ${label(mode.out.thaw_date)}`:'Not taken out yet'}`:'Room temperature'}</small>
   <div className="bag-card-actions">{mode.bag.freeze_date&&<button type="button" className="bag-card-main" disabled={archived} onClick={()=>onMode({kind:'out',bag:mode.bag})}>Took some out</button>}<button type="button" onClick={()=>onMode({kind:'add',beanId:mode.bag.bean_id})}>+ Add a bag</button><button type="button" className="bag-card-quiet" onClick={()=>onMode({kind:'edit',bag:mode.bag,out:mode.out})}>Edit</button></div>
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
    <p className="bag-hint">Roasted {dateValue(mode.bag.roast_date)}, frozen {dateValue(mode.bag.freeze_date)}.</p>
    <label className="bag-field">Out of the freezer on<input type="date" value={outOn} onChange={e=>setOutOn(e.target.value)}/></label>
    <p className="bag-hint">Freshness counts from this date. Time in the freezer doesn't age the coffee.</p>
   </>:<>
    <label className="bag-field">Roasted on<input type="date" value={roasted} onChange={e=>setRoasted(e.target.value)}/></label>
    <fieldset className="bag-field"><legend>Storage</legend>
     <div className="bag-seg"><button type="button" aria-pressed={!frozen} onClick={()=>setFrozen(false)}>Room temp</button><button type="button" aria-pressed={frozen} onClick={()=>{setFrozen(true);setFrozenOn(frozenOn||roasted||today())}}>Freezer</button></div>
    </fieldset>
    {frozen&&<label className="bag-field">Frozen on<input type="date" value={frozenOn} onChange={e=>setFrozenOn(e.target.value)}/></label>}
    {mode.kind==='edit'&&mode.out&&<label className="bag-field">Last out of the freezer<input type="date" value={outOn} onChange={e=>setOutOn(e.target.value)}/></label>}
   </>}
   <div className="bag-actions">
    <button className="primary save" disabled={busy}>{busy?'Saving…':mode.kind==='add'?'Add bag':'Save'}</button>
    {mode.kind==='edit'&&<button type="button" className="bag-delete" disabled={busy} onClick={remove}>Delete bag</button>}
   </div>
  </form>}
 </dialog>
}

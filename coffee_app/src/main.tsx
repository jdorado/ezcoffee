import {Fragment,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import type {PointerEvent as ReactPointerEvent} from 'react'
import {api,ApiError,blankShot,today} from './api'
import {copyCoffeeContext} from './copyContext'
import type {BrewProfile,Bean,ChatIntent,Coffee,Shot,Message,RecipeProposal,RecipeVariant,TrackedField} from './api'
import ChatComposer from './components/chat/ChatComposer'
import ThinkingCounter from './components/chat/ThinkingCounter'
import {marked} from 'marked'
import DOMPurify from 'dompurify'
import Icon from './components/ui/Icon'
import CoffeeMarker,{coffeeMarkers} from './components/CoffeeMarker'
import './style.css'
import BagSheet,{type BagSheetMode} from './components/BagSheet'
import LoadingLogbook from './components/LoadingLogbook'
import ShotMetrics from './components/ShotMetrics'
import PlanMetrics from './components/PlanMetrics'
import {usePlanAutosave} from './usePlanAutosave'
import ShotRating from './components/ShotRating'
import RecipeComparison,{paperVariants} from './components/RecipeComparison'
import StarRating from './components/StarRating'
import {inlineShotPatch,plannedEditorFields,loggedEditorFields,plannedStopAt} from './shotEditing'
import type {InlineShotEdit,ShotMetric,EditableShotField} from './shotEditing'
import {profile} from './profile'
import {fallbackProfile} from './profileSettings'
import ProfileView from './components/ProfileView'
import {coffeeAgeDays,coffeeScore,roastWindowDays} from './coffeeScore'
import {coffeeBagId,coffeePickerRows,initialCoffeeSelection} from './coffeePicker'
import {readSnapshot,writeSnapshot} from './stateSnapshot'
import {coffeeHistoryIds,coffeeMessages} from './coffeeHistory'
const balances={sour:'Sour',slightly_sour:'Slightly sour',balanced:'Balanced',slightly_bitter:'Slightly bitter',bitter:'Bitter / burnt'} as const
const bodies={light:'Light',medium:'Medium',full:'Full'} as const
const textures={smooth:'Smooth',grainy:'Grainy',gritty:'Gritty'} as const
declare const process:{env:{BUILD_TIME?:string;APP_VERSION?:string}}
const buildTime=process.env.BUILD_TIME||''
function lastCoffee(){try{return localStorage.getItem('coffee.selected')||''}catch{return ''}}

const outcomes={unrated:'Unrated',good:'Well brewed',adjust:'Needs adjustment',bad:'Failed',choked:'Choked'} as const
const beanProcesses={washed:'Washed',natural:'Natural',honey:'Honey',anaerobic:'Anaerobic',wet_hulled:'Wet hulled',other:'Other'} as const
const beanRoastLevels={light:'Light roast',medium_light:'Medium-light roast',medium:'Medium roast',medium_dark:'Medium-dark roast',dark:'Dark roast'} as const
const commonOrigins=['Ethiopia','Colombia','Brazil','Guatemala','Costa Rica','Kenya','Panama','Honduras','Peru','El Salvador','Rwanda','Burundi','Mexico','Nicaragua','Bolivia','Ecuador','Indonesia','India','Vietnam','Yemen','Tanzania','Uganda','Papua New Guinea','Jamaica'] as const
function beanSummary(coffee:Coffee){const process=beanProcesses[coffee.process as keyof typeof beanProcesses],roast=beanRoastLevels[coffee.roast_level as keyof typeof beanRoastLevels],origin=coffee.single_origin==='blend'?'Blend':coffee.single_origin==='single_origin'?'Single origin':'';return [coffee.origin,coffee.variety,process,roast,origin,coffee.decaf?'Decaf':''].filter(Boolean).join(' · ')}
function coffeeDisplayName(coffee:Coffee){return [coffee.brand?.trim(),coffee.name.trim()].filter(Boolean).join(' ')}
function coffeeBatchLabel(coffee:Coffee){return coffee.thaw_date?'Thawed '+roastDateLabel(coffee.thaw_date):coffee.freeze_date?'Frozen '+roastDateLabel(coffee.freeze_date):'Roasted '+roastDateLabel(coffee.roast_date)}
// Only pre-filled text fields are muted. Pickers and toggles keep their
// normal button styling while still defaulting to the planned shot.
const planRecipeFields=['dose','grind','water_temp_c','water_g','ice_g','bloom_seconds','basket','target_yield_g','target_yield_max_g'] as const
function planSuggestions(plan:Shot){return planRecipeFields.filter(field=>plan[field]!=null&&plan[field]!=='')}
function dateInput(value:string){if(/^\d{4}-\d{2}-\d{2}$/.test(value))return value;const match=value.match(/^(\d{1,2}) (January|February|March|April|May|June|July|August|September|October|November|December) (\d{4})$/i);if(!match)return '';const month=['january','february','march','april','may','june','july','august','september','october','november','december'].indexOf(match[2].toLowerCase())+1;return match[3]+'-'+String(month).padStart(2,'0')+'-'+match[1].padStart(2,'0')}
function roastDateLabel(value:string){const iso=dateInput(value);return iso?new Date(iso+'T12:00:00').toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'}):value||'Unknown'}
function roastWindow(coffee:Coffee){const [start,end]=roastWindowDays(coffee),iso=dateInput(coffee.roast_date);if(!iso)return {state:'unknown',label:'Roast date unknown'};const age=Math.floor((new Date(today()+'T12:00:00').valueOf()-new Date(iso+'T12:00:00').valueOf())/86400000);if(age<0)return {state:'unknown',label:'Roast date ahead'};if(age<start)return {state:'resting',label:`Resting · ${start-age}d to go`};if(age<=end)return {state:'optimal',label:`Optimal · ${end+1-age}d left`};return {state:'past',label:`Past peak · day ${age}`}}
function coffeeWindow(coffee:Coffee){if(!coffee.freeze_date||coffee.bag_g&&coffee.bag_g>(coffee.frozen_g||0)&&!coffee.source_coffee_id)return roastWindow(coffee);const [start,end]=roastWindowDays(coffee),age=coffeeAgeDays(coffee,today());if(age==null)return {state:'unknown',label:'Freshness unknown'};if(!coffee.thaw_date)return {state:'unknown',label:`Frozen · ~${age} active days`};if(age<start)return {state:'resting',label:`Resting · ~${start-age} active days to go`};if(age<=end)return {state:'optimal',label:`Optimal · ~${end+1-age} active days left`};return {state:'past',label:'Past peak'}}
function RoastWindow({coffee}:{coffee:Coffee}){
 const window=coffeeWindow(coffee),age=coffeeAgeDays(coffee,today()),frozen=window.label.startsWith('Frozen')
 const status=frozen?'Frozen':({resting:'Resting',optimal:'Optimal',past:'Past peak',unknown:'Unknown'} as const)[window.state as 'resting'|'optimal'|'past'|'unknown']
 const opened=dateInput(coffee.thaw_date||'')
 const openedLabel=opened?new Date(opened+'T12:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric'}):''
 return <div className={'freshness-detail '+window.state} title={window.label}><strong className="freshness-status">{window.state==='optimal'?<svg className="freshness-leaf" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M16.5 3.5c-7-1-12 2-12 7a5 5 0 0 0 5 5c5 0 8-5 7-12Z"/><path d="m3 17 9-9M7 13v-4m0 4h4"/></svg>:<i aria-hidden="true"/>}{status}</strong><div className="freshness-meta">{age!=null&&<span>{age} active {age===1?'day':'days'}</span>}{openedLabel&&<span title={'Opened '+roastDateLabel(coffee.thaw_date||'')}>Opened {openedLabel}</span>}</div></div>
}
function dripThrough(s:Shot){return s.stop_yield_g!=null&&s.yield_g!=null&&s.yield_g>s.stop_yield_g?(s.yield_g-s.stop_yield_g).toFixed(1):null}
function shotTime(s:Shot){const value=s.date&&new Date(s.date.length===10?s.date+'T12:00:00':s.date).valueOf();return typeof value==='number'&&!Number.isNaN(value)?value:null}
function formatShotDate(s:Shot){const value=shotTime(s);return value==null?'Date not recorded':new Date(value).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})+(s.recorded_at?' · '+new Date(s.recorded_at).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'}):'')}
function originalOrder(s:Shot){const match=s.id?.match(/^import-(\d+)$/);return match?Number(match[1]):null}
function newestFirst(rows:Shot[]){return [...rows].sort((a,b)=>{const aTime=shotTime(a),bTime=shotTime(b);if(aTime!=null&&bTime!=null)return bTime-aTime||(Date.parse(b.recorded_at||'')||0)-(Date.parse(a.recorded_at||'')||0);if(aTime!=null)return -1;if(bTime!=null)return 1;const aOrder=originalOrder(a),bOrder=originalOrder(b);if(aOrder!=null&&bOrder!=null)return aOrder-bOrder;if(aOrder!=null)return -1;if(bOrder!=null)return 1;return 0})}
function filterShots(shots:Shot[],coffeeIds:Set<string>,paper:string,result:string){const rows=newestFirst(shots.filter(s=>{const choked=!!s.choked||s.outcome==='choked';return coffeeIds.has(s.coffee_id)&&s.status==='logged'&&(paper==='all'||s.paper===paper)&&(result==='all'||(result==='locked'?s.locked:result==='top'?(s.rating??0)>=4:result==='choked'?choked:s.outcome===result&&!choked))}));return result==='top'?rows.sort((a,b)=>(b.rating??0)-(a.rating??0)):rows}
function emphasizeCoffeeValues(text:string){return text.split(/(`[^`]*`|\*\*[^*]+\*\*)/g).map(part=>part.startsWith('`')||/^\*\*[^*]+\*\*$/.test(part)?part:part
 .replace(/\b(?:1\s*:\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?(?:\s*[–-]\s*\d+(?:\.\d+)?)?\s*(?:g|s|°C|bar|ml))\b/gi,'**$&**')
 .replace(/\b(?:grind|PID|setting)\s*:?\s*(?:\d+(?:\.\d+)?|I{1,3}|0)\b/gi,'**$&**')).join('')}
const brewValuePattern='(?:1\\s*:\\s*\\d+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?(?:\\s*[–-]\\s*\\d+(?:\\.\\d+)?)?\\s*(?:g|s|°C|bar|ml)|(?:grind|PID|setting)\\s*:?\\s*(?:\\d+(?:\\.\\d+)?|I{1,3}|0)|\\d+(?:\\.\\d+)?|I{1,3}|0)'
function stripProseBold(text:string){return text.split(/(`[^`]*`)/g).map(part=>{if(part.startsWith('`'))return part;const kept:string[]=[];let tmp=part.replace(new RegExp('\\*\\*('+brewValuePattern+')\\*\\*','gi'),match=>{kept.push(match);return 'EZBOLDKEEP'+(kept.length-1)+'X'});tmp=tmp.replace(/\*\*([^*]+?)\*\*/g,'$1');return tmp.replace(/EZBOLDKEEP(\d+)X/g,(_,index)=>kept[Number(index)])}).join('')}
function balanceBold(text:string){const cleaned=stripProseBold(text);const parts=cleaned.split(/(`[^`]*`)/g);let marks=0;for(const part of parts){if(part.startsWith('`'))continue;const found=part.match(/\*\*/g);if(found)marks+=found.length}if(marks%2===0)return parts.join('');const firstText=parts.find(part=>!part.startsWith('`')&&part.trim()!=='');if(firstText?.trimStart().startsWith('**')){for(let index=0;index<parts.length;index++){if(parts[index].startsWith('`'))continue;const stray=parts[index].indexOf('**');if(stray!==-1){parts[index]=parts[index].slice(0,stray)+parts[index].slice(stray+2);break}}}else{for(let index=parts.length-1;index>=0;index--){if(parts[index].startsWith('`'))continue;const stray=parts[index].lastIndexOf('**');if(stray!==-1){parts[index]=parts[index].slice(0,stray)+parts[index].slice(stray+2);break}}}return parts.join('')}

export default function App({onLogout,snapshotOwner}:{onLogout?:()=>void;snapshotOwner?:string}){
 // The last synced state paints the first screen at once; refresh() then replaces it with the server's.
 const [snapshot]=useState(()=>snapshotOwner?readSnapshot(snapshotOwner,buildTime):null)
 const grindEdited=useRef(false)
 const inlineSavingRef=useRef(false)
 const [inlineEdit,setInlineEdit]=useState<InlineShotEdit|null>(null),[inlineSaving,setInlineSaving]=useState(false),[inlineError,setInlineError]=useState('')
 const [paperFilter,setPaperFilter]=useState('all')
 const [resultFilter,setResultFilter]=useState('all')
 const [beans,setBeans]=useState<Bean[]>(snapshot?.beans||[])
 const [coffees,setCoffees]=useState<Coffee[]>(snapshot?.coffees||[]),[shots,setShots]=useState<Shot[]>(snapshot?.shots||[]),[messages,setMessages]=useState<Message[]>(snapshot?.messages||[])
 const [brewProfile,setBrewProfile]=useState<BrewProfile>(snapshot?.profile||fallbackProfile)
 const [chatEnabled,setChatEnabled]=useState(snapshot?.capabilities?.chat??profile.chatEnabled)
 const [recipeOptionsEnabled,setRecipeOptionsEnabled]=useState(false)
 const [planEditingReady,setPlanEditingReady]=useState(false)
 const [nextGuidance,setNextGuidance]=useState('')
 const [selected,setSelected]=useState(()=>snapshot?initialCoffeeSelection(snapshot.coffees,lastCoffee()):lastCoffee()),[tab,setTab]=useState('shots'),[chatOpen,setChatOpen]=useState(false),[draft,setDraft]=useState<Shot|null>(null)
 const beanMessages=useMemo(()=>coffeeMessages(messages,coffees,selected),[messages,coffees,selected])
 // Closed chat never delays opening the logbook with Markdown work.
 const renderedMessages=useMemo(()=>chatOpen?beanMessages.map(m=>({...m,html:m.role==='assistant'?DOMPurify.sanitize(marked.parse(balanceBold(emphasizeCoffeeValues(stripProseBold(m.text))),{async:false}) as string):null as string|null})):[],[beanMessages,chatOpen])
 // Fields still holding a suggested next-shot value render muted until edited.
 const [suggested,setSuggested]=useState<Set<string>>(()=>new Set())
 const [bagMode,setBagMode]=useState<BagSheetMode|null>(null)
 const [coffeeDraft,setCoffeeDraft]=useState<Partial<Coffee>|null>(null),[input,setInput]=useState(''),[error,setError]=useState(''),[loading,setLoading]=useState(!snapshot),[saving,setSaving]=useState(false)
 const [job,setJob]=useState<string|null>(null),[sending,setSending]=useState(false),[retrying,setRetrying]=useState<string|null>(null)
 const sendingRef=useRef(false),choosingRecipeRef=useRef(false)
 const generatingRef=useRef(false)
 const [jobCoffeeId,setJobCoffeeId]=useState<string|null>(null)
 const [jobProgress,setJobProgress]=useState('Reviewing shots'),[planNotice,setPlanNotice]=useState<{coffeeId:string;text:string;viewReply?:boolean}|null>(null)
 const [recipeProposals,setRecipeProposals]=useState<Record<string,RecipeProposal>>({})
 const stateReads=useRef({started:0,applied:0})
 const [choosingRecipe,setChoosingRecipe]=useState(false)
 const [copyingContext,setCopyingContext]=useState(false),[copyNotice,setCopyNotice]=useState('')
 const copyingContextRef=useRef(false)
 const [locking,setLocking]=useState<Set<string>>(()=>new Set())
 const [chatMaximized,setChatMaximized]=useState(false),[chatHeight,setChatHeight]=useState<number|null>(null)
 const messagesView=useRef<HTMLDivElement>(null),dialog=useRef<HTMLDialogElement>(null),coffeePicker=useRef<HTMLDetailsElement>(null)
 const chatSheetRef=useRef<HTMLElement>(null),chatDrag=useRef<{startY:number;startHeight:number;shellHeight:number;pointerId:number}|null>(null)
 const planAutosave=usePlanAutosave(
  (id,patch)=>api('/shots/'+encodeURIComponent(id),'PUT',patch),
  saved=>setShots(rows=>rows.map(row=>row.id===saved.id&&row.revision<=saved.revision?saved:row)),
  refresh,
 )
 async function refresh(){
  const read=++stateReads.current.started,state=await api('/state')
  if(read<stateReads.current.applied)return state
  stateReads.current.applied=read
  if(snapshotOwner)setTimeout(()=>writeSnapshot(snapshotOwner,buildTime,state),0)
  setBeans(state.beans||[]);setCoffees(state.coffees)
  setShots(rows=>{const known=new Map(rows.map(row=>[row.id,row]));return state.shots.map((row:Shot)=>{const current=known.get(row.id);return current&&current.revision>row.revision?current:row})})
  setMessages(state.messages);setBrewProfile(state.profile||fallbackProfile)
  setChatEnabled(state.capabilities?.chat??profile.chatEnabled)
  setRecipeOptionsEnabled(state.capabilities?.plan_variants===true);setPlanEditingReady(true)
  setSelected(prev=>initialCoffeeSelection(state.coffees,prev))
  if(state.recipe_proposals!==undefined)setRecipeProposals(state.recipe_proposals)
  if(state.active_job){setJob(state.active_job.id);setJobCoffeeId(state.active_job.coffee_id??null);setJobProgress(state.active_job.phase==='saving'?'Saving plan':'Reviewing shots')}
  setLoading(false)
  return state
 }
 useEffect(()=>{if(!loading)try{localStorage.setItem('coffee.selected',selected)}catch{}},[selected,loading])
 async function copyContext(coffeeId:string){if(copyingContextRef.current)return;copyingContextRef.current=true;setCopyingContext(true);setCopyNotice('');setError('');try{await copyCoffeeContext(coffeeId);setCopyNotice('Context copied. Paste it into another LLM.')}catch(e){setError('Could not copy context. '+(e as Error).message)}finally{copyingContextRef.current=false;setCopyingContext(false)}}
 useEffect(()=>{setCopyNotice('')},[selected])
 async function removeRecord(){const row=draft||coffeeDraft;if(!row?.id)return;const kind=draft?'shot':'coffee';if(!window.confirm(kind==='coffee'?`Delete ${coffeeDisplayName(coffeeDraft as Coffee)} and remove all its shots from your logbook?`:'Delete this shot?'))return;setSaving(true);setError('');try{await api(`/${kind==='coffee'?'coffees':'shots'}/${row.id}?revision=${row.revision}`,'DELETE');setDraft(null);setCoffeeDraft(null);await refresh()}catch(e){setError((e as Error).message)}finally{setSaving(false)}}
 useEffect(()=>{const dismiss=(event:MouseEvent)=>{document.querySelectorAll<HTMLDetailsElement>('.compact-menu[open]').forEach(menu=>{if(!menu.contains(event.target as Node))menu.open=false})};const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')document.querySelectorAll<HTMLDetailsElement>('.compact-menu[open]').forEach(menu=>{menu.open=false;menu.querySelector<HTMLElement>('summary')?.focus()})};document.addEventListener('click',dismiss);document.addEventListener('keydown',escape);return()=>{document.removeEventListener('click',dismiss);document.removeEventListener('keydown',escape)}},[])
 useEffect(()=>{refresh().catch(e=>{setError(snapshot?'Showing your last saved logbook; could not sync it. '+e.message:e.message);setLoading(false)})},[])
 useEffect(()=>{if(draft||coffeeDraft)dialog.current?.showModal();else dialog.current?.close()},[!!draft,!!coffeeDraft])
 useEffect(()=>{setInlineEdit(null);setInlineError('')},[selected])
 useLayoutEffect(()=>{const list=messagesView.current;if(list)list.scrollTop=list.scrollHeight},[messages,job,chatOpen,selected])
 useEffect(()=>{if(!chatOpen)return;const close=(event:KeyboardEvent)=>{if(event.key==='Escape')setChatOpen(false)};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close)},[chatOpen])
 function chatShellHeight(){return chatSheetRef.current?.parentElement?.clientHeight||window.innerHeight}
 function clampChatHeight(value:number){const shell=chatShellHeight();return Math.min(Math.max(value,320),shell)}
 function startChatResize(event:ReactPointerEvent){const sheet=chatSheetRef.current;if(!sheet)return;event.preventDefault();const startHeight=chatMaximized?chatShellHeight():sheet.getBoundingClientRect().height;chatDrag.current={startY:event.clientY,startHeight,shellHeight:chatShellHeight(),pointerId:event.pointerId};(event.currentTarget as Element).setPointerCapture?.(event.pointerId)}
 function moveChatResize(event:ReactPointerEvent){const drag=chatDrag.current;if(!drag||drag.pointerId!==event.pointerId)return;event.preventDefault();const next=clampChatHeight(drag.startHeight+(drag.startY-event.clientY));if(next>=drag.shellHeight-2){setChatHeight(null);setChatMaximized(true)}else{if(chatMaximized)setChatMaximized(false);setChatHeight(next)}}
 function endChatResize(event:ReactPointerEvent){if(chatDrag.current?.pointerId===event.pointerId)chatDrag.current=null}
 function toggleChatMaximized(){if(!chatMaximized){const sheet=chatSheetRef.current;if(sheet&&chatHeight==null)setChatHeight(sheet.getBoundingClientRect().height)}setChatMaximized(open=>!open)}
 useEffect(()=>{if(!chatOpen){setChatMaximized(false);setChatHeight(null)}},[chatOpen])
 useEffect(()=>{
  const viewport=window.visualViewport,root=document.documentElement
  let frame=0,baseline=Math.max(window.innerHeight,root.clientHeight)
  const timers=new Set<number>()
  const update=()=>{
   frame=0
   const focused=document.activeElement?.matches('input,textarea,[contenteditable="true"]')
   const inset=viewport?Math.max(0,baseline-viewport.height-viewport.offsetTop):0
   // AIFit: retain keyboard geometry through transient iOS focus loss.
   const keyboard=!!viewport&&(!!focused||inset>120)
   if(!keyboard)baseline=Math.max(window.innerHeight,root.clientHeight)
   root.style.setProperty('--app-height',`${viewport?.height||window.innerHeight}px`)
   root.style.setProperty('--app-offset-top',`${viewport?.offsetTop||0}px`)
   root.toggleAttribute('data-keyboard-open',!!viewport&&inset>120)
   // Do not fight Safari while it is aligning a focused field.
   if(!keyboard&&(window.scrollY||window.scrollX))window.scrollTo(0,0)
  }
  const soon=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(update)}
  const settled=()=>{soon();for(const delay of [80,260]){const id=window.setTimeout(()=>{timers.delete(id);soon()},delay);timers.add(id)}}
  const orient=()=>{baseline=Math.max(window.innerHeight,root.clientHeight);settled()}
  update()
  viewport?.addEventListener('resize',soon);viewport?.addEventListener('scroll',soon)
  window.addEventListener('pageshow',settled);window.addEventListener('resize',soon);window.addEventListener('focusin',settled);window.addEventListener('focusout',settled);window.addEventListener('orientationchange',orient)
  return()=>{
   cancelAnimationFrame(frame);timers.forEach(clearTimeout)
   viewport?.removeEventListener('resize',soon);viewport?.removeEventListener('scroll',soon)
   window.removeEventListener('pageshow',settled);window.removeEventListener('resize',soon);window.removeEventListener('focusin',settled);window.removeEventListener('focusout',settled);window.removeEventListener('orientationchange',orient)
  }
 },[])
 useEffect(()=>{
  if(!job)return
  let stopped=false,timer:number|undefined
  const poll=async()=>{
   try{
    const result=await api('/chat/'+encodeURIComponent(job))
    if(stopped)return
    setJobProgress(result.phase==='saving'?'Saving plan':'Reviewing shots')
    if(result.status==='complete'||result.status==='failed'){
     const state=await refresh()
     if(stopped)return
     if(result.intent==='plan_variants'){
      if(result.status==='complete'){
       // During rollout an older API can still return options only by polling.
       // Once /state supports comparisons, never override its validated result.
       if(state.recipe_proposals===undefined&&!state.active_job&&result.recipe_options){
        setRecipeProposals(current=>({...current,[result.coffee_id]:{jobId:job,options:result.recipe_options,base:result.plan_base??null}}))
       }
       if(!state.active_job)setPlanNotice(null)
      }else if(!state.active_job)setPlanNotice({coffeeId:result.coffee_id,text:'Could not generate both recipes. Try again.',viewReply:true})
     }else if(result.intent==='plan'){
      const saved=result.saved_plan,confirmed=saved&&state.shots.some((s:Shot)=>s.id===saved.id&&s.revision>=saved.revision&&s.status==='planned'&&s.coffee_id===result.coffee_id)
      setPlanNotice({coffeeId:result.coffee_id,text:result.status==='failed'?'Plan could not be generated. Open chat to retry.':confirmed?'Plan updated':'Could not confirm the saved plan. Open chat for details.',viewReply:true})
     }
     setJob(current=>current===job?null:current)
     if(result.status==='failed'&&result.intent!=='plan_variants')setError(result.error||'Chat failed')
     return
    }
   }catch(e){if(!stopped)setError((e as Error).message)}
   if(!stopped)timer=window.setTimeout(poll,1500)
  }
  poll()
  return()=>{stopped=true;window.clearTimeout(timer)}
 },[job])
 const byRating=(a:Coffee,b:Coffee)=>Number(coffeeScore(shots,b,coffees).score)-Number(coffeeScore(shots,a,coffees).score)
 const activeCoffees=coffeePickerRows(coffees).sort(byRating), archivedCoffees=coffeePickerRows(coffees,true).sort(byRating), coffee=coffees.find(c=>c.id===selected), effectivePaperFilter=tracked('paper')?paperFilter:'all'
 const effectiveResultFilter=brewProfile.brew_method==='filter'&&resultFilter==='choked'?'all':resultFilter
 const hasFilters=effectivePaperFilter!=='all'||effectiveResultFilter!=='all', quickOnly=(effectiveResultFilter==='locked'||effectiveResultFilter==='good'||effectiveResultFilter==='top')&&effectivePaperFilter==='all', menuFiltered=hasFilters&&!quickOnly
 const historyIds=coffeeHistoryIds(coffees,selected),loggedHistory=shots.filter(s=>historyIds.has(s.coffee_id)&&s.status==='logged')
 const visible=filterShots(shots,historyIds,effectivePaperFilter,effectiveResultFilter)
 const savedPlan=newestFirst(shots.filter(s=>s.coffee_id===selected&&s.status==='planned')).sort((a,b)=>(b.updated_at||'').localeCompare(a.updated_at||''))[0]
 const planSave=savedPlan?.id?planAutosave.status[savedPlan.id]:undefined
 const nextPlan=planSave&&savedPlan?{...savedPlan,...planSave.patch}:savedPlan
 const planSaveBusy=!!(planSave?.saving||planSave?.recovering)
 const candidate=recipeProposals[selected]
 const recipeProposal=chatEnabled&&tracked('paper')&&candidate&&
  (candidate.base?savedPlan?.id===candidate.base.id&&savedPlan.revision===candidate.base.revision:!savedPlan)?candidate:undefined
 const planningBusy=!!(job||sending||retrying||choosingRecipe)

 const score=coffee?coffeeScore(shots,coffee,coffees):{score:null,count:0}
 function changeInlineEdit(edit:InlineShotEdit|null){setInlineEdit(edit);setInlineError('')}
 async function saveInlineShot(edit=inlineEdit){
  if(!edit?.shot.id||inlineSavingRef.current)return
  inlineSavingRef.current=true;setInlineEdit(edit);setInlineSaving(true);setInlineError('')
  try{const saved:Shot=await api('/shots/'+edit.shot.id,'PUT',inlineShotPatch(edit));setShots(rows=>rows.map(row=>row.id===saved.id&&row.revision<=saved.revision?saved:row));setInlineEdit(null)}catch(error){setInlineError((error as Error).message)}finally{inlineSavingRef.current=false;setInlineSaving(false)}
 }
 async function reloadInlineShot(){setInlineSaving(true);try{await refresh();changeInlineEdit(null)}catch(error){setInlineError((error as Error).message)}finally{setInlineSaving(false)}}
 async function saveShot(){if(!draft)return;setSaving(true);setError('');try{await api(draft.id?'/shots/'+draft.id:'/shots',draft.id?'PUT':'POST',draft);setDraft(null);await refresh()}catch(e){setError((e as Error).message)}finally{setSaving(false)}}
 async function ensureBean():Promise<Bean>{
  if(!coffeeDraft?.name?.trim())throw new Error('Enter the bean name first.')
  const bag=coffeeDraft.source_coffee_id?coffees.find(row=>row.id===coffeeDraft.source_coffee_id):coffeeDraft
  const id=coffeeDraft.bean_id||(coffeeDraft.record_kind==='bean'?coffeeDraft.id:bag?.id?'bean:'+bag.id:undefined),existing=beans.find(bean=>bean.id===id)
  const saved=await api(id?'/beans/'+id:'/beans',id?'PUT':'POST',{...coffeeDraft,name:coffeeDraft.name.trim(),record_kind:'bean',archived:existing?.archived||false,revision:existing?.revision||0})
  setBeans(rows=>[...rows.filter(row=>row.id!==saved.id),saved]);setCoffeeDraft(d=>d?{...d,...saved,bean_id:saved.id}:d);return saved
 }
 async function saveCoffee(){if(!coffeeDraft)return;setSaving(true);setError('');try{await ensureBean();await refresh();setCoffeeDraft(null)}catch(e){setError((e as Error).message)}finally{setSaving(false)}}
 async function saveProfile(){setSaving(true);setError('');try{const saved=await api('/profile','PUT',brewProfile);setBrewProfile(saved)}catch(e){setError((e as Error).message)}finally{setSaving(false)}}
 async function setCoffeeArchived(row:Coffee,archived:boolean){setSaving(true);setError('');try{const saved=await api('/coffees/'+row.id,'PUT',{...row,archived});setCoffeeDraft(null);await refresh();if(!archived)setSelected(saved.id)}catch(e){setError((e as Error).message)}finally{setSaving(false)}}
 async function toggleLocked(shot:Shot){if(!shot.id||locking.has(shot.id))return;setLocking(current=>new Set(current).add(shot.id!));setError('');try{const saved=await api('/shots/'+shot.id,'PUT',{coffee_id:shot.coffee_id,revision:shot.revision,locked:!shot.locked});setShots(rows=>rows.map(row=>row.id===saved.id?saved:row))}catch(e){setError((e as Error).message)}finally{setLocking(current=>{const next=new Set(current);next.delete(shot.id!);return next})}}
  async function postChat(text:string,coffeeId:string|null,intent:ChatIntent='chat'){
   if(sendingRef.current)return false
   const id=crypto.randomUUID()
   sendingRef.current=true;setSending(true);setError('')
   setMessages(current=>[...current,{id:id+'-user',coffee_id:coffeeId,role:'user',text,intent}])
   try{
    const result=await api('/chat','POST',{id,message:text,coffee_id:coffeeId,shot_date:today(),intent})
    setJobProgress('Reviewing shots');setJob(result.id);setJobCoffeeId(result.coffee_id??coffeeId)
    try{await refresh()}catch(e){setError((e as Error).message)}
    return true
   }catch(e){
    setMessages(current=>current.filter(m=>m.id!==id+'-user'));setError((e as Error).message)
    return false
   }finally{sendingRef.current=false;setSending(false)}
  }
  async function send(){const text=input.trim();if(!text||job||sending||retrying)return;setInput('');if(!await postChat(text,selected||null))setInput(text)}
  async function retryMessage(message:Message){if(!message.retryable||job||sending||retrying)return;const jobId=message.id.replace(/-assistant-failed$/,'').replace(/-user$/,'');if(!jobId)return;setRetrying(jobId);setError('');try{const result=await api('/chat/'+encodeURIComponent(jobId)+'/retry','POST');setJob(result.id);setJobCoffeeId(result.coffee_id??message.coffee_id??null);await refresh()}catch(e){setError((e as Error).message)}finally{setRetrying(null)}}
  async function resendMessage(message:Message){const text=message.text.trim();if(!text||job||sending||retrying)return;await postChat(text,message.coffee_id||null,message.intent)}
  async function triageNextShot(){
   if(!selected||planningBusy||planSaveBusy||sendingRef.current||choosingRecipeRef.current||generatingRef.current)return
   generatingRef.current=true
   try{
    setPlanNotice(null)
    const guidance=nextGuidance.trim(),compare=tracked('paper')
    // The new frontend can arrive before the API during a deployment.
    if(compare&&!recipeOptionsEnabled){
     const state=await refresh()
     if(state.active_job)return
     if(!state.capabilities?.plan_variants){
      setPlanNotice({coffeeId:selected,text:'Recipe comparison is temporarily unavailable. Try again shortly.'})
      return
     }
    }
    const request=compare
     ? `Suggest my next ${brewWord} for this coffee with and without a paper filter.`
     : `Plan my next ${brewWord} for this coffee and save it as the planned shot.`
    await postChat(request+(guidance?' '+guidance:''),selected,compare?'plan_variants':'plan')
   }catch(e){setPlanNotice({coffeeId:selected,text:(e as Error).message})}
   finally{generatingRef.current=false}
  }
  async function chooseRecipe(variant:RecipeVariant){
   if(!recipeProposal||planningBusy||planSaveBusy||choosingRecipeRef.current||sendingRef.current)return
   choosingRecipeRef.current=true;setChoosingRecipe(true);setPlanNotice(null);setError('')
   try{
    const saved:Shot=await api('/chat/'+encodeURIComponent(recipeProposal.jobId)+'/plan','POST',{variant})
    setShots(rows=>rows.some(row=>row.id===saved.id)
     ? rows.map(row=>row.id===saved.id&&row.revision<=saved.revision?saved:row)
     : [...rows,saved])
    discardRecipe(selected,recipeProposal.jobId)
    setPlanNotice({coffeeId:selected,text:'Plan saved.'})
   }catch(e){
    if(e instanceof ApiError&&e.status===409){
     discardRecipe(selected,recipeProposal.jobId)
     try{await refresh()}catch{}
     discardRecipe(selected,recipeProposal.jobId)
    }
    setPlanNotice({coffeeId:selected,text:(e as Error).message})
   }
   finally{choosingRecipeRef.current=false;setChoosingRecipe(false)}
  }
 function discardRecipe(coffeeId:string,jobId:string){
  setRecipeProposals(current=>{
   if(current[coffeeId]?.jobId!==jobId)return current
   const next={...current};delete next[coffeeId];return next
  })
 }
 function clearSuggested(...keys:string[]){setSuggested(current=>{if(!keys.some(key=>current.has(key)))return current;const next=new Set(current);keys.forEach(key=>next.delete(key));return next})}
 function repeat(s:Shot){grindEdited.current=false;setSuggested(new Set());setDraft({...blankShot(selected),dose:s.dose,grind:s.grind,paper:s.paper,temp:s.temp,water_temp_c:s.water_temp_c??null,water_g:s.water_g??null,ice_g:s.ice_g??null,bloom_seconds:s.bloom_seconds??null,basket:s.basket,puck_screen:s.puck_screen,target_yield_g:s.target_yield_g??null,target_yield_max_g:s.target_yield_max_g??null,date:today()})}
 function planExtras(plan:Shot){const extras:Partial<Shot>={};if(tracked('stop_yield_g')){const stop=plan.stop_yield_g??plan.target_yield_g;if(stop!=null)extras.stop_yield_g=stop}if(tracked('pressure')&&plan.pressure)extras.pressure=plan.pressure;return extras}
 function newShot(){grindEdited.current=false;if(nextPlan){repeat(nextPlan);const extras=planExtras(nextPlan);if(Object.keys(extras).length)setDraft(d=>d?{...d,...extras}:d);setSuggested(new Set([...planSuggestions(nextPlan),...Object.keys(extras)]));return}const last=newestFirst(loggedHistory)[0];if(last)repeat(last);else setDraft(blankShot(selected))}
 function shotForEdit(s:Shot){return s.status==='planned'?{...s,status:'logged',date:today()}:s}
 function openShot(s:Shot){grindEdited.current=false;if(s.status==='planned'){const extras=planExtras(s);setSuggested(new Set([...planSuggestions(s),...Object.keys(extras)]));setDraft({...shotForEdit(s),...extras})}else{setSuggested(new Set());setDraft(shotForEdit(s))}}
 function openPlan(s:Shot){grindEdited.current=false;setSuggested(new Set());setError('');setDraft({...s,target_yield_g:plannedStopAt(s),target_yield_max_g:null,stop_yield_g:null})}
 function changeSetting(d:Shot,key:'paper'|'temp',value:string){const next={...d,[key]:value};if(key==='paper'&&!d.id&&!grindEdited.current){const match=newestFirst(shots.filter(s=>coffeeHistoryIds(coffees,d.coffee_id).has(s.coffee_id)&&s.status==='logged'&&s.paper===value&&value!=='unknown'&&s.grind.trim()!==''))[0];next.grind=match?.grind??''}return next}
 function field(key:keyof Shot,label:string,type='text'){return <label key={key}>{label}<input className={suggested.has(key)?'suggested':''} type={type} inputMode={type==='number'||key==='grind'?'decimal':undefined} enterKeyHint="next" onFocus={e=>{if(type==='number'||key==='grind')e.currentTarget.select()}} onKeyDown={e=>{if(e.key!=='Enter')return;e.preventDefault();const inputs=Array.from(e.currentTarget.form?.querySelectorAll<HTMLInputElement>('input:not([readonly]):not([disabled]), textarea, select')||[]);const next=inputs[inputs.indexOf(e.currentTarget)+1];if(next){const details=next.closest('details');if(details)details.open=true;next.focus()}else e.currentTarget.blur()}} step={type==='number'?'any':undefined} min={type==='number'?0:undefined} value={String(draft?.[key]??'')} onChange={e=>{if(key==='grind')grindEdited.current=true;clearSuggested(key);setDraft(d=>d?{...d,[key]:type==='number'?(e.target.value===''?null:Number(e.target.value)):e.target.value}:d)}}/></label>}
 function selectField(key:keyof Shot,label:string,options:string[]){return <label key={key}>{label}<select value={String(draft?.[key]??'')} onChange={e=>setDraft(d=>d?{...d,[key]:e.target.value}:d)}>{options.map(v=><option key={v} value={v}>{v||'Unknown'}</option>)}</select></label>}
 function tapField(key:'paper'|'temp',label:string,options:string[][]){return <fieldset className="tap-picker"><legend>{label}</legend>{options.map(([value,text])=><button type="button" key={value} aria-pressed={draft?.[key]===value} onClick={()=>{if(!draft)return;const next=changeSetting(draft,key,draft[key]===value?(key==='paper'?'unknown':''):value);if(next.grind!==draft.grind)clearSuggested('grind');setDraft(next)}}>{text}</button>)}</fieldset>}
 function puckScreenField(){return <fieldset key="puck_screen" className="setting-check"><legend>Puck screen</legend><label><input type="checkbox" checked={draft?.puck_screen==='yes'} onChange={e=>setDraft(d=>d?{...d,puck_screen:e.target.checked?'yes':'no'}:d)}/><span>Use puck screen</span></label></fieldset>}
 function mouthfeelField(key:'body'|'texture',label:string,options:Record<string,string>){return <fieldset className="taste-picker feedback-row"><legend>{label}</legend><div>{Object.entries(options).map(([value,text])=><button type="button" key={value} aria-pressed={draft?.[key]===value} onClick={()=>setDraft(d=>d?{...d,[key]:d[key]===value?'':value}:d)}>{text}</button>)}</div></fieldset>}
 function beanOriginField(){return <label>Origin<input list="common-origins" value={coffeeDraft?.origin||''} placeholder="Ethiopia, Yirgacheffe" onChange={e=>setCoffeeDraft(d=>d?{...d,origin:e.target.value}:d)}/><datalist id="common-origins">{commonOrigins.map(origin=><option key={origin} value={origin}/>)}</datalist></label>}
 function beanTextField(key:'variety',label:string,placeholder:string){return <label key={key}>{label}<input value={coffeeDraft?.[key]||''} placeholder={placeholder} onChange={e=>setCoffeeDraft(d=>d?{...d,[key]:e.target.value}:d)}/></label>}
 function beanSelectField(key:'process'|'roast_level',label:string,options:string[][]){return <label key={key}>{label}<select value={coffeeDraft?.[key]||''} onChange={e=>setCoffeeDraft(d=>d?{...d,[key]:e.target.value}:d)}>{options.map(([value,text])=><option key={value} value={value}>{text}</option>)}</select></label>}
 function beanChoiceField(key:'single_origin',label:string,options:string[][]){return <fieldset key={key} className="tap-picker"><legend>{label}</legend>{options.map(([value,text])=><button type="button" key={value} aria-pressed={coffeeDraft?.[key]===value} onClick={()=>setCoffeeDraft(d=>d?{...d,[key]:d[key]===value?'':value}:d)}>{text}</button>)}</fieldset>}
 function decafField(){return <fieldset key="decaf" className="setting-check"><legend>Decaf</legend><label><input type="checkbox" checked={!!coffeeDraft?.decaf} onChange={e=>setCoffeeDraft(d=>d?{...d,decaf:e.target.checked}:d)}/><span>Decaf beans</span></label></fieldset>}
 function tracked(key:TrackedField){return brewProfile.tracked_fields.includes(key)}
 const isFilter=brewProfile.brew_method==='filter',brewWord=isFilter?'brew':'shot',brewWordTitle=isFilter?'Brew':'Shot'
 const quickFields:TrackedField[]=!isFilter&&draft?.status==='logged'?(['grind','yield_g','seconds'] as TrackedField[]).filter(tracked):[]
 const editorFields=draft?.status==='planned'?plannedEditorFields(brewProfile.tracked_fields):loggedEditorFields(brewProfile.tracked_fields)
 const otherFields=editorFields.filter(key=>!['taste_balance','rating','taste'].includes(key)&&!quickFields.includes(key))

 function ratio(s:Shot){const water=isFilter?s.water_g:s.yield_g,dose=s.dose;return dose!=null&&Number.isFinite(dose)&&dose>0&&water!=null&&Number.isFinite(water)&&water>0?'1 : '+(water/dose).toFixed(2):'Ratio —'}
 function coffeeContextName(coffeeId?:string|null){const row=coffees.find(row=>row.id===coffeeId);return row?coffeeDisplayName(row):'General coffee chat'}
 function metric(s:Shot,key:TrackedField):[string|number|null,string,string]|null{switch(key){case'dose':return[s.dose,'g','COFFEE'];case'water_g':return[s.water_g??null,'g','WATER'];case'ice_g':return[s.ice_g??null,'g','ICE'];case'water_temp_c':return[s.water_temp_c??null,'°C','WATER TEMP'];case'yield_g':return s.status==='planned'?null:[s.yield_g,'g','OUT'];case'seconds':return[s.seconds,'s','BREW TIME'];case'bloom_seconds':return[s.bloom_seconds??null,'s','BLOOM'];case'grind':return[s.grind||null,'','GRIND'];case'target_yield_g':return s.status==='planned'?[plannedStopAt(s),'g','STOP AT']:null;case'temp':return s.status==='planned'?[s.temp||null,'','PID']:null;case'ratio':return[ratio(s).replace('Ratio ',''),'','RATIO'];default:return null}}
 function cardMetrics(s:Shot):ShotMetric[]{const fields:TrackedField[]=s.status==='planned'?(isFilter?plannedEditorFields(brewProfile.tracked_fields):['dose','grind','target_yield_g','temp']):brewProfile.tracked_fields;return fields.flatMap(key=>{const item=metric(s,key);if(!item)return [];const [value,unit,label]=item;return [{field:key==='ratio'?null:key as EditableShotField,value,unit,label,note:key==='yield_g'&&tracked('stop_yield_g')&&s.stop_yield_g!=null?`stop ${s.stop_yield_g} g`:undefined}]}).slice(0,4)}
 function renderShotMetrics(s:Shot,metrics:ShotMetric[],className=''){return <ShotMetrics shot={s} metrics={metrics} edit={inlineEdit} onEdit={changeInlineEdit} onSave={saveInlineShot} onReload={reloadInlineShot} saving={inlineSaving} error={inlineError} disabled={!!(draft||coffeeDraft)||s.status==='planned'&&!!(job||sending||retrying)} className={className}/>}
 function trackingField(key:TrackedField){switch(key){case'water_temp_c':return field(key,'Water temperature · °C','number');case'water_g':return field(key,'Water quantity · g','number');case'ice_g':return field(key,'Ice quantity · g','number');case'dose':return field(key,'Coffee · g','number');case'grind':return field(key,'Grind size');case'seconds':return field(key,'Brew time · s','number');case'bloom_seconds':return field(key,'Bloom time · s','number');case'yield_g':return field(key,'Out · g','number');case'stop_yield_g':return field(key,'Stop at · g','number');case'target_yield_g':return field(key,'Stop at · g','number');case'first_drip':return field(key,'First drip · s','number');case'pressure':return field(key,'Pressure · bar');case'basket':return field(key,'Basket');case'puck_screen':return puckScreenField();case'paper':return tapField(key,'Paper filter',[['yes','Paper'],['no','No paper']]);case'temp':return tapField(key,brewProfile.equipment_preset==='lelit_mara_x'?'Mara X PID':'Temperature setting',[['0','0'],['I','I'],['II','II']]);case'ratio':{const value=draft?ratio(draft):'Ratio —';return <label key={key}>Coffee-to-water ratio<input readOnly value={value==='Ratio —'?'Add coffee and water quantities':value} /></label>}default:return null}}
 if(loading)return <LoadingLogbook/>
 return <div className="app-shell">
  <header className="app-top-bar">
   <a className="brand" href="#" aria-label="ezcoffee home" onClick={e=>{e.preventDefault();setTab('shots')}}><img className="brand-logo" src="/ezcoffee-logo-header.png" alt="ezcoffee"/></a>
   <nav aria-label="Primary">{['shots','profile'].map(t=><button key={t} aria-pressed={tab===t} className={tab===t?'active':''} onClick={()=>{setTab(t);setChatOpen(false)}}><Icon name={t==='profile'?'bean':'cup'}/>{t==='profile'?'Profile':isFilter?'Brews':'Shots'}</button>)}</nav>
  </header>
  {copyNotice&&<div role="status" className="context-notice">{copyNotice}</div>}
  {error&&<div role="alert" className="error">{error}<button onClick={()=>setError('')} aria-label="Dismiss error">×</button></div>}
  {tab==='profile'?<ProfileView value={brewProfile} onChange={setBrewProfile} onSave={saveProfile} onLogout={onLogout} saving={saving}/>:tab==='shots'?<main className="shots-view">
   <div className="heading">
    <div><div className="eyebrow">{isFilter?'FILTER COFFEE LOGBOOK':'ESPRESSO LOGBOOK'}</div><h1>{isFilter?'Brews':'Shots'}</h1></div>
     <div className="shot-heading-actions"><button className="primary" disabled={!coffee||coffee.archived||choosingRecipe} onClick={newShot}><Icon name="plus"/>Log {brewWord}</button></div>
   </div>
   <section className="coffee-panel" aria-label="Selected coffee">
    <div className="coffee-selection">
     <div className="coffee-title-row"><label>COFFEE</label>{coffee&&<details className="compact-menu bag-menu"><summary aria-label="Coffee actions"><Icon name="more"/></summary><div className="compact-menu-panel" onClick={e=>{if((e.target as HTMLElement).closest('button'))e.currentTarget.closest('details')?.removeAttribute('open')}}><button type="button" className="text-button coffee-details" disabled={copyingContext} onClick={()=>copyContext(coffee.id)}>{copyingContext?'Copying…':'Copy context'}</button><button className="text-button coffee-details" onClick={()=>setCoffeeDraft(coffee)}>Bean details <Icon name="arrow"/></button><button type="button" className="text-button coffee-details" disabled={saving} onClick={()=>setCoffeeArchived(coffee,!coffee.archived)}>{(coffee.archived?'Restore ':'Archive ')+'coffee'}</button><button className="text-button coffee-details" onClick={()=>setBagMode({kind:'add'})}><Icon name="plus"/>Add coffee</button></div></details>}</div>
     <details className="coffee-picker" ref={coffeePicker}>
      <summary aria-label="Choose coffee"><span className="coffee-current-name">{coffee?coffeeDisplayName(coffee):'Choose coffee'}</span>{coffee?.tag_color&&<CoffeeMarker value={coffee.tag_color}/>}<span className="picker-chevron" aria-hidden="true">⌄</span></summary>
      <div className="coffee-options">
       {activeCoffees.map(c=>{const rowScore=coffeeScore(shots,c,coffees);return <button key={c.id} type="button" aria-pressed={selected===c.id} onClick={()=>{setSelected(c.id);coffeePicker.current?.removeAttribute('open')}}><span className="coffee-option-name">{coffeeDisplayName(c)}</span>{c.tag_color&&<CoffeeMarker value={c.tag_color}/>}<span className="coffee-option-rating">{selected===c.id?'On the bar · ':''}{coffeeBatchLabel(c)} · {rowScore.score?`★ ${rowScore.score}`:'No score'}</span></button>})}
       {beans.filter(bean=>!coffees.some(row=>row.bean_id===bean.id)).map(bean=><button type="button" key={bean.id} onClick={()=>{setBagMode({kind:'add',beanId:bean.id});coffeePicker.current?.removeAttribute('open')}}><span>{bean.brand} {bean.name}</span><span>No bags · Add bag</span></button>)}
       {!!archivedCoffees.length&&<details className="archived-coffees"><summary>Archived coffees ({archivedCoffees.length})</summary>{archivedCoffees.map(c=>{const rowScore=coffeeScore(shots,c,coffees);return <div key={c.id}><button type="button" onClick={()=>{setSelected(c.id);coffeePicker.current?.removeAttribute('open')}}><span className="coffee-option-name">{coffeeDisplayName(c)}</span>{c.tag_color&&<CoffeeMarker value={c.tag_color}/>}<span className="coffee-option-rating">{coffeeBatchLabel(c)} · {rowScore.score?`★ ${rowScore.score}`:'No score'}</span></button><button type="button" className="restore-coffee" onClick={()=>setCoffeeArchived(c,false)}>Restore</button></div>})}</details>}
      </div>
     </details>
     {coffee&&<>
      <div className="coffee-descriptor">{coffee.archived&&<span className="archived-badge">Archived</span>}{beanSummary(coffee)||'Bean details not set'}</div>
      {(()=>{const bag=coffees.find(row=>row.id===coffeeBagId(coffee))||coffee,out=coffee.source_coffee_id?coffee:undefined,frozen=!!bag.freeze_date
       return <div className="bag-card"><div className="bag-card-head"><div><div className="bag-card-title">Bag · roasted {roastDateLabel(bag.roast_date)}{frozen&&<span className="bag-card-pill">Frozen</span>}</div><small>{frozen?`Frozen ${roastDateLabel(bag.freeze_date||'')} · ${out?.thaw_date?`Last out of the freezer ${roastDateLabel(out?.thaw_date||'')}`:'Not taken out yet'}`:'Room temperature'}</small></div></div>
        <div className="bag-card-actions">{frozen&&<button type="button" className="bag-card-main" disabled={coffee.archived} onClick={()=>setBagMode({kind:'out',bag})}>Took some out</button>}<button type="button" onClick={()=>setBagMode({kind:'add',beanId:bag.bean_id})}>+ Add a bag</button><button type="button" className="bag-card-quiet" onClick={()=>setBagMode({kind:'edit',bag,out})}>Edit</button></div></div>})()}
      <div className="coffee-facts">
       <div><span>ROASTED</span><strong>{roastDateLabel(coffee.roast_date)}</strong>{coffee.freeze_date&&<small>Frozen {roastDateLabel(coffee.freeze_date)}</small>}</div>
       <div><span>FRESHNESS</span><RoastWindow coffee={coffee}/></div>
       <div><span>{`${brewWord.toUpperCase()}S LOGGED`}</span><strong>{loggedHistory.length}</strong></div>
       <div><span title="Rated brews from this bag and its batches. Similar effective coffee ages and brews in the estimated freshness window count more; frozen days are paused. Stronger ratings add a small lift according to their weight. Adjustment, failed, choked and planned brews are excluded.">BEAN SCORE</span><strong className={score.score?'bean-score':undefined}>{score.score?`★ ${score.score}/5`:'—'}</strong><small>{score.count?`${score.count} scored ${brewWord}${score.count===1?'':'s'}`:'No scored brews yet'}</small></div>
      </div>
     </>}
    </div>
    {!coffee&&<button className="add-coffee" aria-label="Add coffee" title="Add coffee" onClick={()=>setCoffeeDraft({name:'',roast_date:'',notes:'',revision:0})}><Icon name="plus"/><span>Add coffee</span></button>}
   </section>
   {(chatEnabled||nextPlan)&&<section className={'next-plan-card'+((sending||job)?' loading':'')} aria-label={`Planned next ${brewWord}`}>
    <div className="next-plan-head">
     <div><span className="eyebrow">NEXT {brewWord.toUpperCase()}</span><h2>{nextPlan?'Ready to brew':'Choose the next move'}</h2></div>
     <div className="next-plan-actions">
      {nextPlan&&<button type="button" className="next-plan-generate" disabled={!planEditingReady||!!inlineEdit||inlineSaving||planningBusy||planSaveBusy} onClick={()=>openPlan(nextPlan)}>Edit plan <Icon name="edit"/></button>}
      {chatEnabled&&<button type="button" className="next-plan-generate" disabled={!!inlineEdit||inlineSaving||planningBusy||planSaveBusy||!coffee||coffee.archived} onClick={triageNextShot}>{sending?'Starting…':job?jobProgress+'…':nextPlan||recipeProposal?'Regenerate':'Generate'} <Icon name="arrow"/></button>}
     </div>
    </div>
    {nextPlan?<div className="next-plan-body">
     {tracked('paper')&&(nextPlan.paper==='yes'||nextPlan.paper==='no')&&<span className="plan-paper">{paperVariants[nextPlan.paper==='yes'?'with_paper':'without_paper']}</span>}
     <PlanMetrics key={nextPlan.id+':'+!!planSave?.recovering} shot={nextPlan} metrics={cardMetrics(nextPlan)}
      disabled={!planEditingReady||planningBusy||!!planSave?.recovering||!!(draft||coffeeDraft)}
      onChange={patch=>planAutosave.change(savedPlan,patch)}/>
     {planSave?.saving&&<span className="plan-save-status" role="status">Saving plan…</span>}
     {planSave?.error&&<p className="plan-save-status" role="alert">{planSave.error}</p>}
    </div>:!recipeProposal&&<p>{loggedHistory.length===0?`Generate a starting recipe from your other coffees, or log a ${brewWord} first.`:tracked('paper')?'Compare recipes with and without a paper filter.':'Chat picks one focused change from your recent shots and best recipes.'}</p>}
    {recipeProposal&&<div className="recipe-options"><RecipeComparison options={recipeProposal.options} disabled={planningBusy||planSaveBusy||!!inlineEdit||inlineSaving||!!coffee?.archived} onChoose={chooseRecipe}/></div>}
    {chatEnabled&&planNotice?.coffeeId===selected&&<p className="plan-notice" role="status">{planNotice.text}{planNotice.viewReply&&<button type="button" className="text-button" onClick={()=>setChatOpen(true)}>View reply <Icon name="arrow"/></button>}</p>}
    {chatEnabled&&<div className="next-plan-controls"><input aria-label={`Guidance for the next ${brewWord}`} maxLength={500} value={nextGuidance} placeholder="Optional: today it tasted thin; make it sweeter…" onChange={e=>setNextGuidance(e.target.value)}/></div>}
   </section>}
   <div className="logbook-toolbar">
    <span className="filter-count" role="status">{visible.length} {brewWord}{visible.length===1?'':'s'}{effectiveResultFilter==='top'?' · highest rated first':''}</span>
    <div className="quick-filters" role="group" aria-label="Quick filters">{([{value:'locked',label:'Locked',icon:'lock' as const},{value:'good',label:'Well brewed',icon:'check' as const},...(tracked('rating')?[{value:'top',label:'Top rated',title:'Rated 4 or higher',icon:'star' as const}]:[])]).map(item=><button type="button" key={item.value} className="quick-filter" data-filter={item.value} aria-pressed={effectiveResultFilter===item.value} title={'title' in item?item.title:item.label} onClick={()=>setResultFilter(effectiveResultFilter===item.value?'all':item.value)}><Icon name={item.icon}/><span>{item.label}</span></button>)}</div>
    {menuFiltered&&<button type="button" className="text-button" onClick={()=>{setPaperFilter('all');setResultFilter('all')}}>Reset</button>}
    <details className="compact-menu filter-menu"><summary className={menuFiltered?'is-filtered':''}><Icon name="filter"/>Filters{menuFiltered&&<span className="filter-badge">{Number(effectiveResultFilter!=='all')+Number(effectivePaperFilter!=='all')}</span>}</summary><div className="compact-menu-panel logbook-filters" aria-label="Logbook filters">
     <label>Show<select value={effectiveResultFilter} onChange={e=>setResultFilter(e.target.value)}><option value="all">All {brewWord}s</option><option value="good">Well brewed</option><option value="top">Top rated · 4–5 ★</option><option value="locked">Locked recipes</option><option value="adjust">Needs adjustment</option><option value="bad">Failed</option>{!isFilter&&<option value="choked">Choked</option>}</select></label>
     {tracked('paper')&&<label>Paper<select value={effectivePaperFilter} onChange={e=>setPaperFilter(e.target.value)}><option value="all">Any paper setting</option><option value="yes">With paper</option><option value="no">Without paper</option></select></label>}
     <button type="button" className="primary" onClick={e=>e.currentTarget.closest('details')?.removeAttribute('open')}>Done <Icon name="check"/></button>
    </div></details>
   </div>
   {hasFilters&&!visible.length&&<p className="list-order">No matching {brewWord}s. <button className="text-button" onClick={()=>{setPaperFilter('all');setResultFilter('all')}}>Show all</button></p>}
   <div className="shot-list">{visible.map((s,index)=>{const metrics=cardMetrics(s);return <article className={'shot-card'+(s.locked?' locked':'')} data-brew-method={brewProfile.brew_method} key={s.id}>
    <div className="shot-top"><span className="shot-index">{String(visible.length-index).padStart(2,'0')}</span><span className="shot-date">{formatShotDate(s)}</span>{(s.source||s.status==='planned')&&<span className="record-badge">{s.source?'Original record':'Next test'}</span>}{tracked('taste_balance')&&s.taste_balance&&<span className={'shot-feedback balance-'+s.taste_balance}>{balances[s.taste_balance]}</span>}{tracked('rating')&&<ShotRating shot={s} edit={inlineEdit} onEdit={changeInlineEdit} onSave={saveInlineShot} onReload={reloadInlineShot} saving={inlineSaving} error={inlineError}/>}{s.status==='logged'&&<button type="button" className="lock-shot" aria-pressed={!!s.locked} aria-label={s.locked?`Unlock this dialed-in ${brewWord}`:`Lock this dialed-in ${brewWord}`} title={s.locked?'Unlock':'Mark as dialed in'} disabled={locking.has(s.id||'')||inlineEdit?.shot.id===s.id||inlineSaving} onClick={()=>toggleLocked(s)}><Icon name="lock"/>{s.locked?'Locked':'Lock'}</button>}<button className="text-button recipe-button" disabled={coffee?.archived||!!inlineEdit||inlineSaving} onClick={()=>repeat(s)}>Use recipe <Icon name="arrow"/></button></div>
    <div className="shot-body">
     <div className="shot-measurements">{renderShotMetrics(s,metrics)}
     <div className="shot-settings">{!metrics.some(({label})=>label==='RATIO')&&<span className="ratio" aria-label={isFilter?'Coffee-to-water ratio':'Dose-to-yield ratio'}>{ratio(s)}</span>}<span className="shot-setting-badges">{s.status==='logged'&&s.outcome&&s.outcome!=='unrated'&&<span className={'setting-badge shot-outcome '+s.outcome}>{s.choked?'Choked':outcomes[s.outcome]}</span>}{tracked('paper')&&<span className={'setting-badge paper-'+(s.paper==='yes'?'yes':s.paper==='no'?'no':'unknown')}>{s.paper==='yes'?'Paper':s.paper==='no'?'No paper':'Paper ?'}</span>}{tracked('temp')&&<span className="setting-badge temp-badge" data-temp={s.temp||'unknown'}>PID <strong>{s.temp||'—'}</strong></span>}</span>{tracked('stop_yield_g')&&dripThrough(s)&&<span className="drip-through">+{dripThrough(s)} g drip</span>}{tracked('pressure')&&s.pressure&&<span>{s.pressure}</span>}</div><button type="button" className="edit-indicator" disabled={!!inlineEdit||inlineSaving} onClick={()=>openShot(s)} aria-label={`Edit ${brewWord} ${s.id}`} title="Edit all details"><Icon name="edit"/></button></div>
     {isFilter&&tracked('taste')&&(s.body||s.texture)&&<div className="shot-mouthfeel" aria-label="Mouthfeel">{s.body&&<span>{bodies[s.body]} body</span>}{s.texture&&<span>{textures[s.texture]} texture</span>}</div>}
     {tracked('taste')&&s.taste&&<p className="taste"><span>{s.source?'ORIGINAL NOTE':'NOTE'}</span>{s.taste}</p>}
    </div>
    {s.source&&<details className="original-record"><summary>View original logbook row</summary><p>{s.source}</p></details>}
   </article>})}{!visible.length&&!hasFilters&&<div className="empty"><Icon name="cup"/><h2>A fresh page.</h2><p>{coffee?(chatEnabled?`Log a ${brewWord} or ask chat to plan the next one.`:`Log a ${brewWord} to start dialing in this coffee.`):'Add your first coffee to start your journal.'}</p>{<button className="text-button" onClick={()=>coffee?newShot():setCoffeeDraft({name:'',revision:0})}>{coffee?`Log your first ${brewWord}`:'Add coffee'} <Icon name="arrow"/></button>}</div>}</div>
   <footer className="journal-footer"><span>ezcoffee</span><span>{brewProfile.equipment_name}</span></footer>
  </main>:null}
   {!loading&&tab==='shots'&&chatEnabled&&<><button type="button" className={'chat-bubble'+(chatOpen?' open':'')+((job||retrying)?' busy':'')} aria-label={chatOpen?'Close coffee chat':job||retrying?'Open coffee chat, response in progress':'Open coffee chat'} aria-expanded={chatOpen} aria-controls="coffee-chat-sheet" onClick={()=>setChatOpen(open=>!open)}><Icon name={chatOpen?'close':'chat'}/><span>{chatOpen?'Close':job||retrying?'Working':'Ask'}</span></button>{chatOpen&&<><button type="button" className="chat-scrim" aria-label="Close coffee chat" onClick={()=>setChatOpen(false)}/><aside id="coffee-chat-sheet" ref={chatSheetRef} className={'chat-sheet'+(chatMaximized?' maximized':'')} role="dialog" aria-modal="true" aria-labelledby="coffee-chat-title" style={chatMaximized||chatHeight==null?undefined:{height:chatHeight}}><div className="chat-resize-grip" role="separator" aria-orientation="horizontal" aria-label="Resize chat" aria-valuemin={320} aria-valuemax={chatShellHeight()} aria-valuenow={Math.round(chatMaximized?chatShellHeight():(chatHeight??480))} aria-controls="coffee-chat-sheet" tabIndex={0} onPointerDown={startChatResize} onPointerMove={moveChatResize} onPointerUp={endChatResize} onPointerCancel={endChatResize} onDoubleClick={toggleChatMaximized} onKeyDown={e=>{if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();const sheet=chatSheetRef.current;const base=chatHeight??sheet?.getBoundingClientRect().height??480;setChatMaximized(false);setChatHeight(clampChatHeight(base+(e.key==='ArrowUp'?40:-40)))}if(e.key==='Enter'||e.key===' '){e.preventDefault();toggleChatMaximized()}}}><span className="chat-sheet-handle" aria-hidden="true"/></div><div className="chat-heading"><div><div className="eyebrow">BARISTA ON CALL</div><h1 id="coffee-chat-title">Chat</h1></div><div className="chat-heading-actions"><button type="button" aria-label={chatMaximized?'Restore chat size':'Maximize chat'} aria-pressed={chatMaximized} title={chatMaximized?'Restore':'Maximize'} onClick={toggleChatMaximized}><Icon name={chatMaximized?'shrink':'expand'}/></button><button type="button" aria-label="Close coffee chat" onClick={()=>setChatOpen(false)}><Icon name="close"/></button></div></div><div className="messages" ref={messagesView}>{!beanMessages.length&&<div className="chat-welcome"><span className="welcome-icon"><Icon name="cup"/></span><h2>Your coffee, in conversation.</h2><p>Compare your last shots, work out what to change, or tell me what you just brewed.</p>{['Show my recent shots.','What should I brew next?','Help me log a shot.'].map(q=><button key={q} onClick={()=>setInput(q)}>{q} ↗</button>)}</div>}{renderedMessages.map((m,index)=>{const contextCoffee=coffees.find(row=>row.id===m.coffee_id);return <Fragment key={m.id}>{(index===0||renderedMessages[index-1].coffee_id!==m.coffee_id)&&<div className="chat-context"><span>Conversation about</span><strong>{coffeeContextName(m.coffee_id)}</strong>{contextCoffee?.tag_color&&<CoffeeMarker value={contextCoffee.tag_color}/>}</div>}<div className={'message '+m.role+(m.failed?' failed':'')}><small>{m.role==='user'?'You':<><Icon name="cup"/>Your barista</>}</small>{m.role==='assistant'?<div className="markdown" dangerouslySetInnerHTML={{__html:m.html||''}}/>:<div>{m.text}</div>}{m.failed&&m.reason&&<p className="message-reason">{m.reason}</p>}{m.failed&&m.retryable&&<button type="button" className="message-retry" aria-label="Retry message" title="Retry message" disabled={!!job||!!retrying||sending} onClick={()=>retryMessage(m)}><Icon name="retry"/></button>}{m.failed&&!m.retryable&&m.role==='user'&&<button type="button" className="text-button message-resend" disabled={!!job||!!retrying||sending} onClick={()=>resendMessage(m)}>Send again <Icon name="arrow"/></button>}</div></Fragment>})}{(!beanMessages.length)&&<div className="chat-context"><span>Conversation about</span><strong>{coffee?coffeeDisplayName(coffee):'No coffee selected'}</strong>{coffee?.tag_color&&<CoffeeMarker value={coffee.tag_color}/>}</div>}{(job||retrying)&&(jobCoffeeId?historyIds.has(jobCoffeeId):!selected)&&<ThinkingCounter label="Working" statusText={jobProgress}/>}</div><ChatComposer value={input} onChange={setInput} onSend={send} busy={!!job||sending||!!retrying}/></aside></>}</>}
  <div className="build-version" title={buildTime}>Build {buildTime?new Date(buildTime).toLocaleString(undefined,{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}):'development'}</div>
  <BagSheet mode={bagMode} beans={beans} coffees={coffees} onClose={()=>setBagMode(null)} onSaved={async id=>{await refresh();if(id)setSelected(id)}}/>
  <dialog ref={dialog} aria-labelledby="entry-dialog-title" onCancel={e=>{if(saving)e.preventDefault();else{setDraft(null);setCoffeeDraft(null)}}}>
   <div className="dialog-header"><div><div className="eyebrow">{draft?'THE BREW DETAILS':'ON THE BAR'}</div><h2 id="entry-dialog-title">{draft?(draft.status==='planned'?`Edit planned ${brewWord}`:draft.id?`Edit ${brewWord}`:`Log ${brewWord}`):(coffeeDraft?.id?'Bean details':'Add beans')}</h2></div><button disabled={saving} aria-label="Close details" onClick={()=>{setDraft(null);setCoffeeDraft(null)}}><Icon name="close"/></button></div>
   {error&&<p role="alert" className="error">{error}</p>}
   <form onSubmit={e=>{e.preventDefault();draft?saveShot():saveCoffee()}}>{draft?<>
    {quickFields.length>0&&<fieldset className="quick-entry"><legend>The essentials</legend><div className="quick-entry-grid">{quickFields.map(trackingField)}</div></fieldset>}
    {quickFields.length>0&&otherFields.length>0?<section className="recipe-settings" aria-label="Recipe and equipment"><h3>Recipe & equipment</h3><div className="form-grid tracked-fields">{otherFields.map(trackingField)}</div></section>:<div className="form-grid tracked-fields">{otherFields.map(trackingField)}</div>}
    {draft.status==='logged'&&<fieldset className="taste-picker feedback-row"><legend>Brew result</legend><div>{Object.entries(outcomes).filter(([value])=>!isFilter||value!=='choked').map(([value,label])=><button type="button" key={value} aria-pressed={(draft.choked?'choked':draft.outcome||'unrated')===value} onClick={()=>setDraft({...draft,outcome:value as Shot['outcome'],choked:value==='choked'})}>{label}</button>)}</div></fieldset>}
    {draft.status==='logged'&&tracked('taste_balance')&&<fieldset className="taste-picker feedback-row"><legend>Taste balance</legend><div>{Object.entries(balances).map(([value,label])=><button key={value} type="button" aria-pressed={draft.taste_balance===value} onClick={()=>setDraft({...draft,taste_balance:draft.taste_balance===value?'':value as Shot['taste_balance']})}>{label}</button>)}</div></fieldset>}
    {isFilter&&draft.status==='logged'&&tracked('taste')&&<div className="mouthfeel-fields">{mouthfeelField('body','Body · fullness',bodies)}{mouthfeelField('texture','Texture · graininess',textures)}</div>}
    {draft.status==='logged'&&tracked('rating')&&<fieldset className="taste-picker feedback-row rating-picker"><legend>Enjoyment · how much you liked it</legend><StarRating value={draft.rating??null} clearable onChange={rating=>setDraft({...draft,rating})}/></fieldset>}
    {tracked('taste')&&<label>Taste / note{isFilter?<textarea rows={2} value={draft.taste} placeholder="Flavours, mouthfeel, anything you noticed…" onChange={e=>setDraft({...draft,taste:e.target.value})}/>:<input value={draft.taste} placeholder="Sweet, bitter, thin…" onChange={e=>setDraft({...draft,taste:e.target.value})}/>}</label>}
    <details className="more-settings"><summary>Entry details</summary><div className="form-grid">{field('date',brewWordTitle+' date','date')}{draft.status!=='planned'&&selectField('status','Entry type',['logged','planned'])}</div>{draft.source&&<details><summary>Original logbook entry</summary><p>{draft.source}</p></details>}</details>
    </>:coffeeDraft&&<><label>Coffee name<input required value={coffeeDraft.name||''} onChange={e=>setCoffeeDraft({...coffeeDraft,name:e.target.value})}/></label><label>Coffee brand<input value={coffeeDraft.brand||''} placeholder="Roaster or brand" onChange={e=>setCoffeeDraft({...coffeeDraft,brand:e.target.value})}/></label><fieldset className="marker-picker"><legend>Canister marker</legend><div><button type="button" className="marker-clear" aria-label="No canister marker" aria-pressed={!coffeeDraft.tag_color} onClick={()=>setCoffeeDraft({...coffeeDraft,tag_color:''})}>×</button>{coffeeMarkers.map(marker=><button type="button" key={marker.value} className="marker-choice" aria-label={marker.label+' canister marker'} title={marker.label} aria-pressed={coffeeDraft.tag_color===marker.value} onClick={()=>setCoffeeDraft({...coffeeDraft,tag_color:marker.value})}><CoffeeMarker value={marker.value} decorative/></button>)}</div></fieldset><details className="bean-attributes"><summary>Bean attributes & notes</summary><div className="form-grid">{beanOriginField()}{beanTextField('variety','Variety','Heirloom, Gesha…')}{beanSelectField('process','Process',[['','Not set'],['washed','Washed'],['natural','Natural'],['honey','Honey'],['anaerobic','Anaerobic'],['wet_hulled','Wet hulled'],['other','Other']])}{beanSelectField('roast_level','Roast level',[['','Not set'],['light','Light'],['medium_light','Medium-light'],['medium','Medium'],['medium_dark','Medium-dark'],['dark','Dark']])}</div><div className="brew-switches">{beanChoiceField('single_origin','Single origin or blend',[['single_origin','Single origin'],['blend','Blend']])}{decafField()}</div><label>Notes<textarea rows={5} value={coffeeDraft.notes||''} onChange={e=>setCoffeeDraft({...coffeeDraft,notes:e.target.value})}/></label></details></>}<div className="form-actions"><button type="button" className="keyboard-dismiss" onClick={()=>{if(document.activeElement instanceof HTMLElement)document.activeElement.blur()}}>Hide keyboard</button><button className="primary save" disabled={saving}><Icon name="check"/>{saving?'Saving…':'Save '+(draft?(draft.status==='planned'?'plan':brewWord):coffeeDraft?.source_coffee_id&&!coffeeDraft.id?'batch':'coffee')}</button></div></form>
   {draft?.id&&<button type="button" className="delete-record" disabled={saving} onClick={removeRecord}>Delete {brewWord}</button>}
  </dialog>
 </div>
}

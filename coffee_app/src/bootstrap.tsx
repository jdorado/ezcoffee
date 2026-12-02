import {createRoot} from 'react-dom/client'
import {lazy,Suspense} from 'react'
import App from './main'
import {api} from './api'
import LoadingLogbook from './components/LoadingLogbook'
import {captureInstallPrompt} from './installApp'
import {clearSnapshot} from './stateSnapshot'
import './style.css'
// The sign-in SDK is most of the bundle; a device that signed in before opens on the API's own cookie and never loads it.
const PrivyGate=lazy(()=>import('./PrivyGate'))
captureInstallPrompt()
const root=createRoot(document.getElementById('app')!)
const gate=(signOutFirst=false)=>root.render(<Suspense fallback={<LoadingLogbook/>}><PrivyGate signOutFirst={signOutFirst}/></Suspense>)
api('/device/me').then(me=>me.account_id as string,()=>null).then(owner=>{
 if(!owner)return gate()
 root.render(<App snapshotOwner={owner} onLogout={async()=>{clearSnapshot();await api('/device/session','DELETE').catch(()=>undefined);gate(true)}}/>)
})

if(process.env.NODE_ENV==='production' && 'serviceWorker' in navigator){
 window.addEventListener('load',()=>{
  navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'})
   .catch(error=>console.warn('App installation support is unavailable',error))
 })
}

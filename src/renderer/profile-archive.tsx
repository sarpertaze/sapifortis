import {useEffect,useState,useRef} from 'react';
import {archiveParts,archivePassword,type Part,type ArchiveStatus} from '../shared/profile-archive';
import {call} from './api';
import {useLocale} from './ui';
import {archiveLabel} from './archive-copy';
import {syncLabels} from './local-version-copy';
import './profile-archive.css';

type Mode='save'|'restore'|'sync'|'link'|'change'|'update';
export function ProfileArchivePanel({profile}:{profile:string}){
  const {locale,t:base}=useLocale();
  const t=syncLabels(locale,base);
  const label=(key:string)=>archiveLabel(locale,key);
  const partName=(p:Part)=>({bookmarks:t('Bookmarks and folders'),history:t('History'),zoom:t('Site zoom'),
    passwords:t('Passwords'),addresses:t('Form information'),tabs:label('tabs'),settings:label('settings'),
    notes:label('notes'),pdf:label('pdf'),extensions:label('extensions')})[p];
  const paneKeys=['dock','split','ai','research'];
  const paneName=(k:string)=>JSON.stringify(['pane-size',profile,k,null]);
  function layout(){
    const sizes:Record<string,number>={};
    for(const k of paneKeys){
      const n=Number(localStorage.getItem(paneName(k)));
      if(Number.isInteger(n)&&n>=280&&n<=16384)sizes[k]=n;
    }
    return sizes;
  }
  const [state,setState]=useState<ArchiveStatus>();
  const [mode,setMode]=useState<Mode>();
  const [version,setVersion]=useState<string>();
  const [parts,choose]=useState<Part[]>([]);
  const [pass,password]=useState('');
  const [next,newPassword]=useState('');
  const [drive,setDrive]=useState<ArchiveStatus['drive']>();
  const [repeat,again]=useState('');
  const [remember,trust]=useState(false);
  const [busy,wait]=useState(false);
  const [error,fail]=useState('');
  const [choice,resolve]=useState('');
  const serial=useRef(0);
  const when=(n?:number)=>n?new Date(n).toLocaleString(locale,{dateStyle:'short',timeStyle:'short'}):t('None yet');
  function reset(){
    password('');newPassword('');again('');setDrive(undefined);resolve('');setVersion(undefined);setMode(undefined);
  }
  async function run(op:string,extra:Record<string,unknown>={}){
    const request=++serial.current;
    wait(true);fail('');
    try{
      const result=await call<ArchiveStatus>('sync.archive',{profile,op,layout:layout(),...extra});
      if(request!==serial.current)return;
      if(result.error && !result.versions){
        fail(result.error==='cancelled'?'':result.error);
        if(op==='apply'){reset();setState(old=>old&&({...old,preview:undefined}));}
        return;
      }
      if(result.layout)for(const k of paneKeys){
        const n=result.layout[k];
        if(Number.isInteger(n)&&n>=280&&n<=16384)localStorage.setItem(paneName(k),String(n));
      }
      setState(result);
      if(!result.preview){
        choose(result.parts);
        reset();trust(!!result.trusted);
        if(result.drive){
          setDrive(result.drive);setMode(result.drive.exists?'link':'save');trust(false);
        }
      }
    }catch{if(request===serial.current)fail('busy');}
    finally{if(request===serial.current)wait(false);}
  }
  useEffect(()=>{void run('status');return ()=>{serial.current++;};},[profile]);
  const preview=state?.preview;
  const conflict=preview?.items.some(i=>i.conflicts);
  const start=(target:Mode,id?:string)=>{
    reset();setMode(target);setVersion(id);fail('');
    setState(old=>old&&({...old,done:undefined,extensions:undefined}));
    trust(target==='save'||target==='link'?false:!!state?.trusted);
    choose(target==='save'||target==='update'?state?.parts??[]:archiveParts.filter(p=>!['passwords','addresses','pdf'].includes(p)||state?.parts.includes(p)));
  };
  const repeatRequired=mode==='save'||mode==='change';
  const repeated=mode==='change'?next:pass;
  const problem=error||state?.error;
  const messages:Record<string,string>={
    busy:t('The folder is busy. Wait for the desktop app and try again.'),
    consent:t('Verify your identity in Windows to continue.'),changed:t('The data changed. Review it again.'),
    quota:t('Check the available space on this PC and in your cloud storage.'),conflict:t('Review the conflicting versions below.')
  };
  return <section className="profile-backup" aria-busy={busy}>
    <header><strong>{label('title')}</strong><span>7z · {label('manual')}</span></header>
    {problem&&<div role="alert">{messages[problem]??label(problem)}</div>}
    {state?.done&&<div role="status">{label(state.done)}</div>}
    {state?.pdfSaved&&<button type="button" onClick={()=>void run('show',{pdf:true})}>{label('pdfSaved')}</button>}
    {!!state?.extensions?.length&&<details><summary>{label('extensions')}</summary>{state.extensions.map((n,i)=><p key={i}>{n}</p>)}</details>}
    {busy&&<div role="status">{t('Working…')}</div>}
    <fieldset disabled={busy}>
    {!mode&&<>
      <small dir="auto">{state?.file||t('Storage location')} · {when(state?.saved)}</small>
      {!state?.file&&<small>{label('driveHint')}</small>}
      <div className="archive-actions">
        {state?.file?<button type="button" className="primary" onClick={()=>state.trusted?
          void run('update',{parts:state.parts,reuse:true}):start('update')}>{label('update')}</button>:
          <button type="button" className="primary" disabled={!state} onClick={()=>start('save')}>{label('save')}</button>}
        {!state?.file&&<button type="button" disabled={!state} onClick={()=>start('link')}>{label('link')}</button>}
        {!state?.file&&<button type="button" disabled={!state} onClick={()=>void run('drive')}>{label('drive')}</button>}
        <button type="button" disabled={!state} onClick={()=>start('restore')}>{label('restore')}</button>
        {state?.file&&<button type="button" onClick={()=>start('sync')}>{label('sync')}</button>}
      </div>
      {state?.file&&<small>{label('replace')}</small>}
      <details>
        <summary>{label('options')}</summary>
        <p>{label('where')}</p>
        <div className="archive-actions">
          {state?.file&&<>
            <button type="button" onClick={()=>start('change')}>{label('change')}</button>
            <button type="button" onClick={()=>start('update')}>{label('update')} · {label('options')}</button>
            <button type="button" onClick={()=>start('link')}>{label('link')}</button>
            <button type="button" onClick={()=>start('save')}>{label('save')}</button>
            <button type="button" onClick={()=>void run('drive')}>{label('drive')}</button>
            <button type="button" onClick={()=>start('restore','other')}>{label('other')}</button>
          </>}
          {state?.folder&&<button type="button" onClick={()=>void run('show')}>{t('Open folder')}</button>}
          {state?.trusted&&<button type="button" onClick={()=>void run('forget')}>{label('forget')}</button>}
        </div>
        <label>{label('zoomDefault')}
          <select value={state?.zoomDefault??100} onChange={e=>void run('zoomDefault',{level:Number(e.target.value)})}>
            {[50,60,70,75,80,90,100,110,120,125,130,140,150,175,200,225,250].map(level=><option key={level} value={level}>{level}%</option>)}
          </select>
        </label>
        <p>{label('auto')}</p>
        <label>{t('Automatic local save')}
          <select value={state?.auto??5} onChange={e=>void run('interval',{minutes:Number(e.target.value)})}>
            {[0,1,5,15,30].map(n=><option key={n} value={n}>{n?new Intl.NumberFormat(locale,{style:'unit',unit:'minute',unitDisplay:'long'}).format(n):t('Off')}</option>)}
          </select>
        </label>
        {!!state?.devices?.length&&<p>{label('devices')} · {state.devices.map(d=>d.slice(0,8)).join(', ')}</p>}
      </details>
      {!!state?.versions?.length&&<details>
        <summary>{t('Local versions')} · {state.versions.length}</summary>
        <div className="archive-actions">
          <button type="button" onClick={()=>void run('show',{local:true})}>{t('Open folder')}</button>
          {state.versions.map(v=><button type="button" key={v.id} onClick={()=>start('restore',v.id)}>{when(v.time)}</button>)}
        </div>
      </details>}
    </>}
    {mode&&!preview&&<>
      <strong>{label(mode)}</strong>
      {drive?<><small dir="auto">{drive.file}</small><small>{label('where')}</small></>:
        mode==='save'?<small>{label('where')}</small>:
        mode!=='link'&&!version&&state?.file?<small dir="auto">{state.file}</small>:null}
      {mode==='update'&&<small>{label('replace')}</small>}
      {mode==='change'&&<small>{label('rotateNote')}</small>}
      <label>{label('password')}<input type="password" value={pass} autoComplete="off" spellCheck={false}
        onChange={e=>password(e.target.value)} /></label>
      <small data-error={!!pass&&!archivePassword(pass)}>{label('length')}</small>
      {mode==='change'&&<label>{label('next')}<input type="password" value={next} autoComplete="new-password"
        onChange={e=>newPassword(e.target.value)}/></label>}
      {repeatRequired&&<>
        <label>{label('repeat')}<input type="password" value={repeat} autoComplete="new-password" onChange={e=>again(e.target.value)}/></label>
        {!!repeat&&repeated!==repeat&&<small role="alert">{label('mismatch')}</small>}
      </>}
      {mode!=='restore'&&mode!=='sync'&&<>
        <label className="check"><input type="checkbox" checked={remember} onChange={e=>trust(e.target.checked)}/>{label('trust')}</label>
      </>}
      {mode!=='link'&&mode!=='change'&&<details open={mode!=='save'}>
        <summary>{label('options')} · {parts.length}</summary>
        {archiveParts.map(p=><label key={p} className="check">
          <input type="checkbox" value={p} checked={parts.includes(p)} onChange={e=>choose(e.target.checked?[...parts,p]:parts.filter(k=>k!==p))}/>{partName(p)}
        </label>)}
      </details>}
      <div className="archive-actions">
        <button type="button" disabled={!parts.length||!archivePassword(pass)||(repeatRequired&&(!archivePassword(repeated)||repeated!==repeat))}
          className="primary" onClick={()=>void run(mode,{password:pass,next,repeat,parts,trust:remember,version,other:version==='other',drive:drive?.token})}>
          {label(mode==='restore'||mode==='sync'?'preview':mode)}</button>
        <button type="button" onClick={()=>{reset();fail('');}}>{t('Cancel')}</button>
      </div>
    </>}
    {preview&&<>
      <strong>{t('Preview restore')} {preview.time?when(preview.time):''}</strong>
      <p>{label(preview.mode==='sync'?'merge':'warning')}</p>
      {preview.items.map(i=><div key={i.part}><strong>{partName(i.part)}</strong>
        <small>{t('{local} local · {incoming} incoming · {removed} removals · {conflicts} conflicts',
          {local:i.here,incoming:i.there,removed:i.removed,conflicts:i.conflicts})}</small></div>)}
      {conflict&&<div className="archive-actions">{['local','remote'].map(k=>
        <button key={k} type="button" aria-pressed={choice===k} onClick={()=>resolve(k)}>{t(k==='local'?'Keep local versions':'Keep folder versions')}</button>)}</div>}
      <div className="archive-actions"><button type="button" className="primary" disabled={conflict&&!choice}
        onClick={()=>void run('apply',{password:pass,token:preview.token,choice})}>{label(preview.mode)}</button>
        <button type="button" onClick={()=>void run('cancel')}>{t('Cancel')}</button>
      </div>
    </>}
    </fieldset>
  </section>;
}

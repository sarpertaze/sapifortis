import {useEffect,useRef,useState} from 'react';
import {archivePassword,profileActions,type ArchiveStatus,type ProfileAction} from '../shared/profile-archive';
import {call} from './api';
import {useLocale} from './ui';
import {archiveLabel} from './archive-copy';
import './profile-archive.css';

export function DefaultPageZoom({profile}:{profile:string}){
  const {locale}=useLocale();
  const [zoom,setZoom]=useState<number>();
  const [failed,fail]=useState(false);
  async function change(level?:number){
    try{
      const r=await call<ArchiveStatus>('profile.file',{profile,op:level?'setZoom':'readZoom',level});
      if(!r.zoomDefault)throw Error();
      setZoom(r.zoomDefault);fail(false);
    }catch{fail(true);}
  }
  useEffect(()=>{void change();},[profile]);
  return <label className="form-row">{archiveLabel(locale,'zoomDefault')}
    <select value={zoom??100} disabled={!zoom} onChange={e=>void change(Number(e.target.value))}>
      {[50,60,70,75,80,90,100,110,120,125,130,140,150,175,200,225,250].map(n=><option key={n} value={n}>{n}%</option>)}
    </select>
    {failed&&<small role="alert">{archiveLabel(locale,'restricted')}</small>}
  </label>;
}

const glyphs={
  create:'M6 3h8l4 4v14H6z M14 3v5h4 M9 14h6 M12 11v6',
  update:'M20 10a8 8 0 1 0-1 6 M20 4v6h-6',
  delete:'M4 6h16 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7',
  upload:'M12 16V3 M7 8l5-5 5 5 M4 15v5h16v-5',
  download:'M12 3v13 M7 11l5 5 5-5 M4 15v5h16v-5'
};
export function ProfileArchivePanel({profile,openUrl}:{profile:string;openUrl:(url:string)=>void}){
  const {locale,t}=useLocale();
  const label=(key:string)=>archiveLabel(locale,key);
  const [state,set]=useState<ArchiveStatus>({});
  const [action,choose]=useState<ProfileAction>();
  const [busy,wait]=useState(false);
  const [password,enter]=useState(''),[repeat,again]=useState('');
  const [remember,trust]=useState(false);
  const [passwords,secrets]=useState(false),[addresses,forms]=useState(false);
  const serial=useRef(0);
  const paneKeys=['dock','split','ai','research'];
  const key=(k:string)=>JSON.stringify(['pane-size',profile,k,null]);
  function clear(){enter('');again('');trust(false);secrets(false);forms(false);}
  async function run(op:ProfileAction|'status'|'cancel'|'web',submit=false,select=false){
    const seq=++serial.current;
    if(!submit)clear();
    choose(op==='status'||op==='cancel'||op==='web'?undefined:op);
    wait(true);
    try{
      const layout=Object.fromEntries(paneKeys.map(k=>[k,Number(localStorage.getItem(key(k)))]));
      const result=await call<ArchiveStatus>('profile.file',{profile,op,layout,select,
        ...(submit?{password,repeat,remember,passwords,addresses,token:state.token}:{})});
      if(seq!==serial.current)return;
      if(result.layout)for(const k of paneKeys){
        const n=result.layout[k];
        if(Number.isInteger(n)&&n>=280&&n<=16384)localStorage.setItem(key(k),String(n));
      }
      if(result.error){
        const retry=result.error==='invalid'&&op==='download';
        set(old=>({file:old.file,saved:old.saved,trusted:old.trusted,error:result.error,prompt:retry?'password':undefined}));
        clear();return;
      }
      if(op==='web'&&result.done==='webReady'){
        openUrl('https://drive.google.com/drive/my-drive');
        return;
      }
      set(result);
      if(!result.prompt){clear();choose(undefined);}
    }catch{if(seq===serial.current){clear();set(old=>({file:old.file,saved:old.saved,error:'storage'}));}}
    finally{if(seq===serial.current)wait(false);}
  }
  useEffect(()=>{void run('status');return ()=>{serial.current++;};},[profile]);
  const prompt=state.prompt;
  const creating=action==='create';
  const select=prompt==='selectDrive';
  const needPass=prompt==='password';
  const invalid=needPass&&(!archivePassword(password)||(creating&&password!==repeat));
  return <section className="profile-backup" aria-busy={busy}>
    <header><strong>{label('title')}</strong>
      <small title={state.file} dir="auto">{state.file?'Sapifortis-Profil.7z':label('empty')}
      {state.file&&state.saved?' · '+new Date(state.saved).toLocaleString(locale,{dateStyle:'short',timeStyle:'short'}):''}</small>
    </header>
    <div className="file-actions">
      {profileActions.map(op=>{
        const button=<button type="button" key={op} data-profile-action={op}
          className={(state.file?'update':'create')===op?'primary':''}
          disabled={busy||!!prompt||(op==='create'?!!state.file:op!=='download'&&!state.file)}
          onClick={()=>void run(op)}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={glyphs[op]}/></svg>
          {label(op)}
        </button>;
        if(op!=='upload')return button;
        return <div key={op} className="drive-methods" role="group" aria-label={label('upload')}>
          {button}
          <button type="button" data-drive-web="" title={label('webHint')} aria-label={label('webHint')}
            disabled={busy||!state.file||(!!prompt&&!(select&&action==='upload'))} onClick={()=>void run('web')}>
            {label('driveWeb')}<span aria-hidden="true">↗</span>
          </button>
        </div>;
      })}
    </div>
    {busy?<small role="status">{label('working')}</small>:state.error?
      <small role="alert">{label(state.error==='missing'?'empty':state.error==='exists'?'changed':state.error)}</small>:
      state.done&&<small role="status" title={state.drive}>{label(state.done)}</small>}
    {action&&prompt&&<form onSubmit={event=>{event.preventDefault();if(!busy&&!invalid)void run(action,true,select);}}>
      {needPass?<fieldset disabled={busy}>
        <label>{label('password')}<input type="password" autoFocus autoComplete="off" value={password} onChange={e=>enter(e.target.value)}/></label>
        <small>{label('length')}</small>
        {creating&&<>
          <label>{label('repeat')}<input type="password" autoComplete="new-password" value={repeat} onChange={e=>again(e.target.value)}/></label>
          {repeat&&repeat!==password&&<small role="alert">{label('mismatch')}</small>}
          <label><input type="checkbox" checked={passwords} onChange={e=>secrets(e.target.checked)}/>{label('passwords')}</label>
          <label><input type="checkbox" checked={addresses} onChange={e=>forms(e.target.checked)}/>{label('addresses')}</label>
        </>}
        <label><input type="checkbox" checked={remember} onChange={e=>trust(e.target.checked)}/>{label('trust')}</label>
      </fieldset>:<>
        <strong>{label(prompt==='delete'?'deleteAsk':prompt)}</strong>
        {state.target&&<small dir="auto">{state.target}</small>}
      </>}
      <div className="file-confirm">
        <button type="button" disabled={busy} onClick={()=>void run('cancel')}>{t('Cancel')}</button>
        <button type="submit" className={action==='delete'?'remove-file':'primary'} disabled={busy||invalid}>{label(select?'folder':action)}</button>
      </div>
    </form>}
    {!busy&&state.error==='noDriveFile'&&<button type="button" onClick={()=>void run('download',false,true)}>{label('folder')}</button>}
  </section>;
}

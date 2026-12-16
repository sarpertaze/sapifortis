import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Preferences } from "./api";
import { FlightWallpaper } from "./flight-wallpaper";
import { Scene } from "./scenes";
import { Disclosure, SectionVisible } from "./disclosure";
import { Field, useLocale } from "./ui";
import "./wallpaper.css";

type Choice = Preferences["wallpaperScene"];
const names = {flow:"Harmonic Flow", cipher:"Cipher Rain", molecules:"Molecular Symphony", space:"Interstellar Voyage"};
const labels = {
  en: ["Personal image", "Choose image", "Remove image", "Choose a still PNG, JPEG or WebP image up to 20 MB.", "Could not save the image."],
  tr: ["Kişisel resim", "Resim seç", "Resmi kaldır", "En fazla 20 MB boyutunda sabit bir PNG, JPEG veya WebP resmi seçin.", "Resim kaydedilemedi."],
  sv: ["Egen bild", "Välj bild", "Ta bort bilden", "Välj en stillbild i PNG, JPEG eller WebP på högst 20 MB.", "Bilden kunde inte sparas."],
};

// Keep image bytes in the shell origin, outside preference broadcasts and website storage.
function picture(profile: string, value?: Blob | null) {
  return new Promise<Blob | undefined>((resolve,reject)=>{
    const request=indexedDB.open("sapifortis-home-images",1);
    request.onupgradeneeded=()=>request.result.createObjectStore("pictures");
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result;
      const tx=db.transaction("pictures",value===undefined?"readonly":"readwrite");
      const store=tx.objectStore("pictures");
      const op=value===undefined?store.get(profile):value===null?store.delete(profile):store.put(value,profile);
      tx.oncomplete=()=>resolve(op.result instanceof Blob ? op.result : undefined);
      tx.onabort=()=>reject(tx.error);
      db.close();
    };
  });
}

async function still(file:File) {
  if (file.size>20_000_000 || !["image/jpeg","image/png","image/webp"].includes(file.type)) throw Error();
  const bytes=new Uint8Array(await file.arrayBuffer());
  const tag=(at:number)=>String.fromCharCode(...bytes.slice(at,at+4));
  const view=new DataView(bytes.buffer);
  if (bytes[0]===137 && tag(1)==="PNG\r") {
    for(let p=8;p+8<bytes.length;p+=12+view.getUint32(p)) if(tag(p+4)==="acTL") throw Error();
  } else if(tag(0)==="RIFF" && tag(8)==="WEBP") {
    if(tag(12)==="VP8X" && (bytes[20]&2)) throw Error();
  } else if(bytes[0]!==255 || bytes[1]!==216 || bytes[2]!==255) throw Error();
  const image=await createImageBitmap(file);
  try {
    const scale=Math.min(1,3840/image.width,2160/image.height);
    const canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.round(image.width*scale));
    canvas.height=Math.max(1,Math.round(image.height*scale));
    canvas.getContext("2d")!.drawImage(image,0,0,canvas.width,canvas.height);
    return await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(),"image/webp",.93));
  } finally {image.close();}
}

function useImage(profile:string) {
  const [url,setUrl]=useState("");
  const [rev,refresh]=useState(0);
  useEffect(()=>{
    let active=true, object="";
    setUrl("");
    if(profile) void picture(profile).then(blob=>{
      if(active && blob) {object=URL.createObjectURL(blob);setUrl(object);}
    }).catch(()=>{});
    return ()=>{active=false;if(object) URL.revokeObjectURL(object);};
  },[profile,rev]);
  return [url,()=>refresh(r=>r+1)] as const;
}

export function Wallpaper({prefs,profile,privateMode}:{prefs:Preferences;profile:string;privateMode:boolean}) {
  const scene=prefs.wallpaperScene;
  const [url]=useImage(scene==="image"&&!privateMode?profile:"");
  const wrap=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    for(const animation of wrap.current?.getAnimations({subtree:true}) ?? [])
      animation.playbackRate=prefs.wallpaperSpeed/100;
  },[scene,prefs.wallpaperSpeed,url]);
  const filter=prefs.wallpaperBrightness===100 && prefs.wallpaperSaturation===100 ? undefined :
    `brightness(${prefs.wallpaperBrightness}%) saturate(${prefs.wallpaperSaturation}%)`;
  return <div ref={wrap} className="scene-wrap" data-paused={prefs.wallpaperPaused} style={{filter}}>
    {scene==="image" && url ? <img className="matrix-wallpaper personal-picture" src={url} alt="" draggable={false}
      style={{objectFit:prefs.wallpaperFit==="center"?"none":prefs.wallpaperFit,
        objectPosition:`${prefs.wallpaperX}% ${prefs.wallpaperY}%`,filter:`blur(${prefs.wallpaperBlur}px)`}}/> :
      !scene || scene==="flow" || scene==="image" ? <FlightWallpaper/> : <Scene scene={scene} speed={prefs.wallpaperSpeed} paused={prefs.wallpaperPaused}/>}
  </div>;
}

export function WallpaperPicker({profile,privateMode,prefs,change}:{profile:string;privateMode:boolean;prefs:Preferences;change:(v:Partial<Preferences>)=>void}) {
  const {locale,t}=useLocale();
  const visible=useContext(SectionVisible);
  const text=locale==="tr"?["Yerleşim","Ekranı doldur","Sığdır","Ortala","Bulanıklık","Animasyonu duraklat","Arka planı sıfırla","Minimal ana ekranda arka plan gizlenir."]:
    locale==="sv"?["Placering","Fyll","Anpassa","Centrera","Oskärpa","Pausa animationen","Återställ bakgrund","Bakgrunden döljs på den minimalistiska startsidan."]:
    ["Position","Fill","Fit","Center","Blur","Pause animation","Reset background","Minimal Home hides the background."];
  const advanced=locale==="tr"?["Gelişmiş ayarlar","Parlaklık","Doygunluk","Yatay odak","Dikey odak","Animasyon hızı"]:
    locale==="sv"?["Avancerade inställningar","Ljusstyrka","Mättnad","Vågrätt fokus","Lodrätt fokus","Animationshastighet"]:
    ["Advanced settings","Brightness","Saturation","Horizontal focus","Vertical focus","Animation speed"];
  function slider(key:"wallpaperBrightness"|"wallpaperSaturation"|"wallpaperX"|"wallpaperY",index:number,min:number,max:number) {
    return <Field label={`${advanced[index]} · ${prefs[key]}%`}><input type="range" min={min} max={max}
      value={prefs[key]} onChange={e=>change({[key]:Number(e.target.value)})}/></Field>;
  }
  const l=labels[locale==="sv" || locale==="tr"?locale:"en"];
  const input=useRef<HTMLInputElement>(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [url,refresh]=useImage(privateMode || !visible?"":profile);
  function choose(scene:Choice) {
    change({wallpaperScene:scene,wallpaper:true,wallpaperOpacity:prefs.wallpaperOpacity || 24});
  }
  async function save(file:File|null) {
    if(!profile || privateMode || busy) return;
    setBusy(true);setError("");
    try {
      let image: Blob|null=null;
      if(file) try {image=await still(file);} catch {setError(l[3]);return;}
      await picture(profile,image);
      refresh();
      if(file) choose("image");
      else if(prefs.wallpaperScene==="image") choose("cipher");
    } catch {setError(l[4]);} finally {setBusy(false);}
  }
  return <>
    <label className="check"><input type="checkbox" checked={prefs.wallpaper} onChange={e=>change({wallpaper:e.target.checked})}/>{t("Show wallpaper")}</label>
    {prefs.minimalHome && <small>{text[7]}</small>}
    {prefs.wallpaper && <div className="wall-editor">
    <div className="wall-preview" aria-hidden="true">
      {visible && <Wallpaper key={url} prefs={prefs} profile={profile} privateMode={privateMode}/>}
      <div className="wall-mini">Sapifortis<span/></div>
    </div>
    <div className="wallpaper-picker">
    {Object.entries(names).map(([k,name])=><button type="button" key={k} disabled={busy}
      aria-pressed={prefs.wallpaper && prefs.wallpaperScene===k} onClick={()=>choose(k as Choice)}>
      <span className="wall-thumb" aria-hidden="true">
        {visible && <span className="wall-sample" data-paused={prefs.wallpaperPaused}>{k==="flow"?<FlightWallpaper/>:<Scene scene={k} sample speed={prefs.wallpaperSpeed} paused={prefs.wallpaperPaused}/>}</span>}
      </span>{name}</button>)}
    {!privateMode && profile && <>
      {url && <button type="button" disabled={busy} aria-pressed={prefs.wallpaper && prefs.wallpaperScene==="image"} onClick={()=>choose("image")}><img alt="" src={url}/>{l[0]}</button>}
      <input type="file" ref={input} hidden accept="image/jpeg,image/png,image/webp" onChange={e=>{
        const file=e.target.files?.[0];e.target.value="";if(file) void save(file);
      }}/>
      <button type="button" disabled={busy} title={l[3]} onClick={()=>input.current?.click()}>＋ {l[1]}</button>
      {url && <button type="button" disabled={busy} onClick={()=>void save(null)}>{l[2]}</button>}
      {error && <small role="alert">{error}</small>}
    </>}
    </div>
    <div className="wall-controls">
      <Field label={`${t("Wallpaper opacity")} · ${prefs.wallpaperOpacity}%`}>
        <input type="range" min={0} max={60} value={prefs.wallpaperOpacity} onChange={e=>change({wallpaperOpacity:Number(e.target.value)})}/>
      </Field>
      {prefs.wallpaperScene==="image" && !privateMode ? <>
        <Field label={text[0]}><select value={prefs.wallpaperFit} onChange={e=>change({wallpaperFit:e.target.value as Preferences["wallpaperFit"]})}>
          {["cover","contain","center"].map((fit,i)=><option key={fit} value={fit}>{text[1+i]}</option>)}
        </select></Field>
        <Field label={`${text[4]} · ${prefs.wallpaperBlur} px`}><input type="range" min="0" max="16" value={prefs.wallpaperBlur} onChange={e=>change({wallpaperBlur:Number(e.target.value)})}/></Field>
      </> : <label className="check"><input type="checkbox" checked={prefs.wallpaperPaused} onChange={e=>change({wallpaperPaused:e.target.checked})}/>{text[5]}</label>}
      <button type="button" className="link-button" onClick={()=>change({wallpaperScene:"cipher",wallpaperOpacity:24,wallpaperFit:"cover",wallpaperBlur:0,wallpaperPaused:false,wallpaperBrightness:100,wallpaperSaturation:100,wallpaperX:50,wallpaperY:50,wallpaperSpeed:100})}>{text[6]}</button>
    </div>
    <Disclosure className="wall-advanced" sectionId="wallpaper-advanced" title={advanced[0]} level={3} initial={false}>
      <div className="wall-controls">
        {slider("wallpaperBrightness",1,50,150)}
        {slider("wallpaperSaturation",2,0,200)}
        {prefs.wallpaperScene==="image" && !privateMode ? <>
          {slider("wallpaperX",3,0,100)}{slider("wallpaperY",4,0,100)}
        </> : <Field label={advanced[5]}><select value={prefs.wallpaperSpeed} onChange={e=>change({wallpaperSpeed:Number(e.target.value)})}>
          {[100,125,200].map(n=><option key={n} value={n}>{n/100}×</option>)}
        </select></Field>}
      </div>
    </Disclosure>
    </div>}
  </>;
}

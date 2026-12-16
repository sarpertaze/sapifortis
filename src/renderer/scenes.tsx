import { createContext, memo, useContext, useEffect, useId, useRef, useState } from "react";

const list = (size: number) => Array.from({ length: size }, (_, i) => i);
const words = ["SAPIENTIA", "VIS", "LIBERTAS", "SAPIFORTIS", "VERITAS", "RATIO", "LUX", "ARS", "SCIENTIA", "VIRTUS"];
const math = [
  <><b>EINSTEIN</b>G<sub>μν</sub> + Λg<sub>μν</sub> = (8πG/c<sup>4</sup>)T<sub>μν</sub></>,
  <><b>NAVIER–STOKES</b>∂<sub>t</sub>u + (u · ∇)u = νΔu − ∇p<br/>3D · global smoothness?</>,
  <><b>QUANTUM MECHANICS</b>iℏ ∂<sub>t</sub>ψ = [−ℏ²Δ/(2m) + V]ψ</>,
  <><b>RIEMANN</b>ζ(ρ) = 0, 0 &lt; Re(ρ) &lt; 1<br/>⇒ Re(ρ) = ½ ?</>,
  <><b>COMPLEXITY</b>P = NP ?</>,
  <><b>DIRAC</b>(iℏγ<sup>μ</sup>∂<sub>μ</sub> − mc) ψ = 0</>,
];
const glyphs = "∫1010ΩΞΣ∂∆010λπ√∞θβαδ∇≡∈⟨⟩◇";
function Cipher({id}:{id:string}) {
  // Repeat a single strip per depth. Only the strip transform advances between frames.
  return <div className="matrix-wallpaper scene cipher" aria-hidden="true">
    {[5,2.5,2,1.25].map((seconds,layer)=>{
      const key=id+"rain"+layer;
      const size=[11,13,15,17][layer];
      const ink=["var(--accent)","var(--digital)","var(--digital)","var(--spark)"][layer];
      return <svg key={key} className="rain-plane" style={{animationDuration:seconds+"s",opacity:[.37,.7,.95,.82][layer]}}>
        <defs>
          <linearGradient id={key+"ink"} x2="0" y2="1">
            <stop stopColor={ink} stopOpacity="0"/>
            <stop offset=".66" stopColor={ink} stopOpacity=".56"/>
            <stop offset=".94" stopColor={ink}/>
            <stop offset="1" stopColor="var(--text)"/>
          </linearGradient>
          <radialGradient id={key+"light"}>
            <stop stopColor={ink} stopOpacity=".8"/><stop offset="1" stopColor={ink} stopOpacity="0"/>
          </radialGradient>
          <pattern id={key} width="1440" height="544" patternUnits="userSpaceOnUse">
            {list(20).map(i=>{
              const seed=(i*127+layer*251+13)**2;
              const x=i*72+layer*17+10;
              const y=seed%541;
              const length=9+seed%17;
              const chars=list(length).map(j=>glyphs[(seed+j*31+j*j*7+j*i)%glyphs.length]);
              const head=(length-1)*size;
              return [y,y-544].map(top=><g key={i+"-"+top} transform={`translate(${x} ${top})`} fontSize={size} fontFamily="Consolas,monospace" textAnchor="middle">
                <text fill={`url(#${key}ink)`} x={chars.map(()=>0).join(" ")} y={chars.map((_,n)=>n*size).join(" ")}
                  >{chars.join("")}</text>
                <ellipse cy={head-5} rx="10" ry="17" fill={`url(#${key}light)`}/>
                <text y={head} fill="var(--text)" fontWeight="bold">{chars[length-1]}</text>
              </g>);
            })}
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${key})`}/>
      </svg>;
    })}
    {[words[0],math[0],words[1],words[2],math[1],words[3],math[2],words[4],
      words[5],math[3],words[6],words[7],math[4],words[8],math[5],words[9]].map((phrase,i)=>
        <span className="cipher-message" key={i} data-formula={typeof phrase !== "string" || undefined} style={{textAlign:i<8?"left":"right", top:(i===6||i===14?83:i===4||i===12?53:8+((i*3)%8)*11.4)+"%",
          [i<8?"left":"right"]:(2+(i*7)%5)+"%",animationDelay:`-${((i%8)*2.5+Math.floor(i/8)*1.25+Math.floor(i%8/4)*1.25+1)%10}s`}}>
          {phrase}
        </span>)}
  </div>;
}


export const SceneMotion = createContext(false);

function Film({name, speed, paused, sample}: {name:string;speed:number;paused:boolean;sample:boolean}) {
  const enabled = useContext(SceneMotion);
  const video = useRef<HTMLVideoElement>(null);
  const [hover, setHover] = useState(false);
  const play = enabled && !paused && (!sample || hover);
  const path = "/assets/backgrounds/" + name;
  useEffect(() => {
    const button = sample && video.current?.closest("button");
    if (!button) return;
    const sync = () => setHover(button.matches(":hover,:focus-visible"));
    const events = ["pointerenter", "pointerleave", "focus", "blur"];
    events.forEach(event => button.addEventListener(event, sync));
    sync();
    return () => events.forEach(event => button.removeEventListener(event, sync));
  }, [sample]);
  useEffect(() => {
    const player = video.current;
    if (!player) return;
    player.defaultPlaybackRate = player.playbackRate = speed / 100;
    if (play) void player.play().catch(() => { /* Keep the poster if playback is unavailable. */ });
    else player.pause();
    return () => player.pause();
  }, [play, speed]);
  return <video ref={video} className="scene-film" aria-hidden="true" muted playsInline loop
    disablePictureInPicture disableRemotePlayback preload="none" poster={path+".png"} src={path+".webm"} />;
}

export const Scene = memo(function Scene({scene, speed=100, paused=false, sample=false}:
  {scene:string;speed?:number;paused?:boolean;sample?:boolean}) {
  const id=useId().replace(/[^a-z0-9]/gi,"");
  if(scene==="cipher") return <Cipher id={id}/>;
  return <Film key={scene} name={scene==="molecules"?"Molecular-Depth-Wide":"Glass-Drift"}
    speed={speed} paused={paused} sample={sample}/>;
});

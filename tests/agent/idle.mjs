import {launchBrowser,prepareSapifortis} from '../../benchmarks/browser.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {once} from 'node:events';
const server=createServer((req,res)=>res.end('<title>Idle</title>'));
server.listen(0,'127.0.0.1');
await once(server,'listening');
const url='http://127.0.0.1:'+server.address().port+'/';
const sample=pid=>JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
  '$main=Get-Process -Id '+pid+'; $broker=Get-CimInstance Win32_Process -Filter "ParentProcessId='+pid+' AND Name=\'SapifortisMCP.exe\'"; $child=if ($broker){Get-Process -Id $broker.ProcessId}; [pscustomobject]@{mainBytes=$main.PrivateMemorySize64;brokerBytes=$child.PrivateMemorySize64;brokerCPU=$child.CPU}|ConvertTo-Json -Compress'],
  {encoding:'utf8',windowsHide:true}));
try {
  for(const [i,exe] of process.argv.slice(2).entries()){
    const browser=await launchBrowser('sapifortis',exe,url,{headless:true});
    try {
      const {invoke}=await prepareSapifortis(browser,{x:0,y:120,width:1024,height:550},url);
      await delay(2000);
      console.log(i?'candidate off':'baseline',sample(browser.child.pid));
      if(i){
        await invoke('agent.control',{action:'enable'});
        await delay(1200);
        const before=sample(browser.child.pid);
        await delay(3000);
        const after=sample(browser.child.pid);
        console.log('candidate waiting',JSON.stringify({before,after}));
        await invoke('agent.control',{action:'disable'});
        await delay(1200);
        console.log('disabled again',sample(browser.child.pid));
      }
    } finally { await browser.close(); }
  }
} finally {server.close();}

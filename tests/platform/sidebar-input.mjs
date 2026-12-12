// Runs inside the signed-out sidebar fixture, or against a disposable browser's CDP session.
export async function probeInput(send) {
  const page = async expression => {
    const response = await send('Runtime.evaluate', {expression,returnByValue:true});
    if (response.exceptionDetails) throw Error('Test page evaluation failed');
    return response.result.value;
  };
  await page(`(() => {
    document.body.innerHTML='<textarea style="position:fixed;left:0;top:0;width:310px;height:70px"></textarea><div style="position:fixed;top:90px;left:0;width:360px;height:120px;overflow:auto"><p style="height:800px;margin:0">Test</p></div>';
    const q=document.querySelector('textarea'), box=document.querySelector('div');
    window.probe={q,box,clicked:0,doubled:0,drag:[],moves:[],keys:0,enter:0};
    q.onkeydown=e=>{if(e.isTrusted && e.key==='Enter'){e.preventDefault();probe.enter++}};
    q.oninput=e=>{if(e.isTrusted)probe.keys++};
    box.onclick=e=>{if(e.isTrusted)probe.clicked++};
    box.ondblclick=e=>{if(e.isTrusted)probe.doubled++};
    box.onmousemove=e=>{if(e.isTrusted)(e.buttons===1?probe.drag:probe.moves).push(e.clientX)};
  })()`);
  const mouse = (type,x,y,buttons=0,clickCount=0) => send('Input.dispatchMouseEvent',
    {type,x,y,button:type==='mouseMoved'?'none':'left',buttons,clickCount});
  const click = async (x,y,n=1) => {
    await mouse('mousePressed',x,y,1,n);
    await mouse('mouseReleased',x,y,0,n);
  };
  const keyEvent = params => send('Input.dispatchKeyEvent', params);
  const press = async (key,code,windowsVirtualKeyCode,modifiers=0) => {
    for (const type of ['rawKeyDown','keyUp']) await keyEvent({type,key,code,windowsVirtualKeyCode,modifiers,
      ...(type==='rawKeyDown' && code==='KeyA' && modifiers===2 ? {commands:['selectAll']} : {})});
  };
  const type = async text => {
    for (const key of text) {
      await keyEvent({type:'rawKeyDown',key,windowsVirtualKeyCode:0});
      await keyEvent({type:'char',key,text:key,unmodifiedText:key});
      await keyEvent({type:'keyUp',key,windowsVirtualKeyCode:0});
    }
  };
  const text='İğde, çığ, ÖZÜ ve onedio 123!';
  const quality = {}, times = [];
  await click(40,30);
  quality.focus=await page('document.activeElement===probe.q');
  await page('probe.qClicks=0;probe.q.onclick=e=>{if(e.isTrusted)probe.qClicks++};void 0');
  for (let round=0; round<8; round++) {
    await page('probe.q.value="";probe.keys=0;probe.moves=[];void 0');
    const start=performance.now();
    await type(text);
    const typing=performance.now()-start;
    if (!await page('probe.q.value==='+JSON.stringify(text)+'&&probe.keys==='+text.length)) throw Error('Text or input event count mismatch');
    const begin=performance.now();
    for(let n=0;n<24;n++) await mouse('mouseMoved',10+n*5,120);
    const moving=performance.now()-begin;
    if (!await page('probe.moves.length===24&&probe.moves.every((x,i)=>x===10+i*5)')) throw Error('Mouse path mismatch');
    const clickingStart=performance.now();
    for (let i=0;i<12;i++) await click(40+i,30);
    const clicking=performance.now()-clickingStart;
    if (!await page('probe.qClicks===12')) throw Error('Click count mismatch');
    await page('probe.qClicks=0');
    if (round) times.push({typing,moving,clicking});
  }
  quality.text=true;
  quality.moves=true;
  await press('Enter','Enter',13);
  quality.enter=await page('probe.enter===1');
  await press('a','KeyA',65,2);
  quality.selectAll=await page('probe.q.selectionStart===0&&probe.q.selectionEnd===probe.q.value.length');
  await type('abc def');
  await press('Backspace','Backspace',8);
  quality.backspace=await page('probe.q.value==="abc de"');
  for (const [name,key,code,vk,modifiers,check] of [
    ['wordLeft','ArrowLeft','ArrowLeft',37,2,'probe.q.selectionStart===4'],
    ['selectToEnd','End','End',35,10,'probe.q.selectionStart===4&&probe.q.selectionEnd===6'],
    ['undo','z','KeyZ',90,2,'probe.q.value==="abc def"'],
    ['redo','y','KeyY',89,2,'probe.q.value==="abc de"'],
  ]) {
    try {await press(key,code,vk,modifiers);quality[name]=await page(check);}
    catch(error){quality[name]=String(error.message).slice(0,100);}
  }
  await click(50,145);
  await click(50,145,2);
  quality.doubleClick=await page('probe.clicked===2&&probe.doubled===1');
  await mouse('mousePressed',60,160,1,1);
  for (let i=0;i<8;i++) await mouse('mouseMoved',80+i*10,160,1);
  await mouse('mouseReleased',150,160,0,1);
  quality.drag=await page('probe.drag.length===8&&probe.drag.every((x,i)=>x===80+i*10)');
  await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:45,y:125,deltaX:0,deltaY:90});
  for(let n=0;n<30 && !await page('probe.box.scrollTop>0');n++) await new Promise(resolve=>setTimeout(resolve,25));
  quality.scroll=await page('probe.box.scrollTop>0');
  const median = name => times.map(row=>row[name]).sort((a,b)=>a-b)[3];
  return {characters:text.length,moves:24,clicks:12,typingMs:median('typing'),movingMs:median('moving'),clickingMs:median('clicking'),quality,times};
}

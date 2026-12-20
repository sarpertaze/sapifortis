import assert from 'node:assert/strict';
import { join } from 'node:path';
import { app, BaseWindow, type BrowserWindow } from 'electron';
import { appDialogs } from '../../src/main/platform/app-dialog';
import { setWindowCaptionTheme, windowCaptionOptions } from '../../src/main/platform/window-caption';

async function run() {
  app.setPath('userData', __dirname);
  app.setPath('sessionData', join(__dirname, 'Chromium'));
  app.enableSandbox();
  await app.whenReady();
  const owner = new BaseWindow({ show:false, ...windowCaptionOptions() });
  owner.isFocused = () => true;
  setWindowCaptionTheme(owner, 'matrix');
  let shown = 0;
  let handle: (child: BrowserWindow) => Promise<void>;
  app.on('browser-window-created', (_event, child) => {
    child.show = () => {
      shown++;
      assert.match(child.webContents.getURL(), /^https:\/\/app-dialog\.invalid\/[a-f0-9-]+$/);
      void handle(child).catch(err => {
        if (child.isDestroyed() && /disposed|destroyed/.test(err.message)) return;
        console.error(err);
        app.exit(1);
      });
    };
  });
  const message = '<script>window.unsafe=true</script> & "test"';
  const options = {
    message, locale:'sv', type:'warning' as const, detail:'A'.repeat(3000), checkboxLabel:'Spara mitt val',
    buttons:['Avbryt','Läs','Tillåt'], defaultId:1, cancelId:0,
  };
  handle = async child => {
    assert.equal(child.getParentWindow(), owner);
    assert.ok(child.isModal());
    assert.deepEqual(await child.webContents.executeJavaScript(`[
      document.querySelector('h1').textContent, !!window.unsafe, document.querySelector('small').textContent,
      document.activeElement.textContent, getComputedStyle(document.body).getPropertyValue('--accent'),
      document.body.scrollWidth <= innerWidth, document.querySelector('footer').getBoundingClientRect().bottom<=innerHeight
    ]`), [message,false,'Varning','Läs','#39ff88',true,true]);
    await child.webContents.executeJavaScript(`
      document.querySelector('input').click();
      document.querySelectorAll('button')[2].focus();
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));void 0`);
  };
  assert.deepEqual(await appDialogs.showMessageBox(owner,options),{response:2, checkboxChecked:true});
  handle = async child => {
    await child.webContents.executeJavaScript("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));void 0");
  };
  assert.deepEqual(await appDialogs.showMessageBox(owner,{...options,cancelId:2}),{response:2,checkboxChecked:false});
  handle = async child => {
    await child.webContents.executeJavaScript("document.querySelector('input').click()");
    child.close();
  };
  assert.deepEqual(await appDialogs.showMessageBox(owner,options),{response:0,checkboxChecked:true});
  const controller = new AbortController();
  handle = async () => controller.abort();
  assert.deepEqual(await appDialogs.showMessageBox(owner,{...options,signal:controller.signal}),{response:0,checkboxChecked:false});
  handle = async child => {
    assert.equal(await child.webContents.executeJavaScript("document.querySelector('button').textContent"),'Tamam');
    await child.webContents.executeJavaScript("document.querySelector('button').click()");
  };
  assert.deepEqual(await appDialogs.showMessageBox(undefined,{message,locale:'tr'}),{response:0,checkboxChecked:false});
  assert.equal(shown,5);
  assert.equal(BaseWindow.getAllWindows().length,1);
  owner.destroy();
  console.log('App dialogs passed: theme, escaping, layout, focus, keyboard, close, checkbox, abort and standalone.');
}
void run().then(()=>app.exit(0), error=>{console.error(error);app.exit(1)});

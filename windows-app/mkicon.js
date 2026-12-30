// makes icon.png from the game's own icon:  npx electron mkicon.js
const {app, BrowserWindow} = require('electron'), fs = require('fs'), path = require('path');
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.whenReady().then(async () => {
  const w = new BrowserWindow({width:512, height:512, show:false, webPreferences:{offscreen:true}});
  await w.loadURL('about:blank');
  const svg = fs.readFileSync(path.join(__dirname, '../public/favicon.svg'), 'utf8').replace(/viewBox="[^"]*"/, 'viewBox="1 0 64 64"');
  const url = await w.webContents.executeJavaScript(`new Promise((ok,no)=>{const i=new Image();i.onload=()=>{const c=document.createElement('canvas');c.width=c.height=512;c.getContext('2d').drawImage(i,0,0,512,512);ok(c.toDataURL('image/png'));};i.onerror=no;i.src='data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}';})`);
  fs.writeFileSync(path.join(__dirname, 'icon.png'), Buffer.from(url.split(',')[1], 'base64')); app.quit();
});

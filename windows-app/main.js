// ======================================================================
//  TANK EVOLUTION FOR WINDOWS
//  A window onto the live game: every update published to the website is in the app straight away, with nothing to
//  download again. The game page runs locked down (no access to the player's files or PC), and only the game itself
//  may open in here: news, guides and the card payment page open in the player's normal browser.
// ======================================================================
const {app, BrowserWindow, Menu, shell, session, net, nativeTheme} = require('electron');
const path = require('path'), fs = require('fs');

const HOME = (!app.isPackaged && process.env.BB_URL) || 'https://tankevolution.com/';
const HOSTS = new Set([new URL(HOME).host, 'tankevolution.com', 'www.tankevolution.com', 'barrel-brawl-asia.onrender.com',
  'barrel-brawl-europe.onrender.com', 'barrel-brawl-us-east.onrender.com', 'barrel-brawl-t76j.onrender.com']);
const parse = u => { try { return new URL(u); } catch (e) { return null; } };
const secure = u => u.protocol === 'https:' || u.origin === new URL(HOME).origin;
const isGame = s => { const u = parse(s); return !!u && secure(u) && HOSTS.has(u.host) && u.pathname === '/'; };
const outside = s => { const u = parse(s); if (u && (u.protocol === 'https:' || (u.protocol === 'http:' && secure(u)))) shell.openExternal(u.href); };

let win = null, offline = false, retryT = null;

// remember the window's size and place
const stateFile = () => path.join(app.getPath('userData'), 'window.json');
function readState(){ try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')) || {}; } catch (e) { return {}; } }
function saveState(){
  try { fs.writeFileSync(stateFile(), JSON.stringify({b:win.getNormalBounds(), max:win.isMaximized(), full:win.isFullScreen()})); } catch (e) {}
}

function showOffline(){
  offline = true;
  win.loadFile(path.join(__dirname, 'offline.html'));
  clearTimeout(retryT); retryT = setTimeout(retry, 8000);
}
async function retry(){
  if (!win || !offline) return;
  try { const r = await net.fetch(HOME, {cache:'no-store', signal:AbortSignal.timeout(7000)}); if (r.ok && offline && win) { win.loadURL(HOME); return; } } catch (e) {}
  if (win && offline) retryT = setTimeout(retry, 8000);
}

function createWindow(){
  const s = readState(), b = s.b || {};
  const onScreen = Number.isFinite(b.x) && Number.isFinite(b.y) && require('electron').screen.getAllDisplays().some(d =>
    b.x < d.workArea.x + d.workArea.width - 80 && b.x + b.width > d.workArea.x + 80 && b.y >= d.workArea.y - 20 && b.y < d.workArea.y + d.workArea.height - 60);
  win = new BrowserWindow({
    width:b.width || 1280, height:b.height || 760, x:onScreen ? b.x : undefined, y:onScreen ? b.y : undefined,
    minWidth:800, minHeight:500, title:'Tank Evolution', backgroundColor:'#20252e', show:false, autoHideMenuBar:true, fullscreen:!!s.full,
    icon:path.join(__dirname, 'icon.png'),
    webPreferences:{contextIsolation:true, sandbox:true, nodeIntegration:false, webviewTag:false, spellcheck:false, devTools:!app.isPackaged},
  });
  const wc = win.webContents;
  if (s.max !== false && !s.full) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.on('page-title-updated', e => e.preventDefault());
  win.on('close', saveState);
  win.on('closed', () => { win = null; clearTimeout(retryT); });

  // only the game opens in the app
  const guard = e => { if (e.isMainFrame === false || isGame(e.url)) return; e.preventDefault(); outside(e.url); };
  wc.on('will-navigate', guard);
  wc.on('will-redirect', guard);
  wc.setWindowOpenHandler(({url}) => { outside(url); return {action:'deny'}; });

  // the server is off, restarting, or there is no internet: say so and keep trying
  wc.on('did-navigate', (e, url, code) => { if (!isGame(url)) return; if (code >= 500) setImmediate(() => { if (win) showOffline(); }); else { offline = false; clearTimeout(retryT); } });
  wc.on('did-fail-load', (e, code, desc, url, main) => { if (main && code !== -3 && !/^file:/.test(url)) showOffline(); });
  wc.on('render-process-gone', (e, d) => { if (win && d.reason !== 'clean-exit') win.loadURL(HOME); });

  wc.on('before-input-event', (e, k) => {
    if (k.type !== 'keyDown' || k.isAutoRepeat) return;
    if (k.key === 'F11' || (k.alt && k.key === 'Enter')) { e.preventDefault(); win.setFullScreen(!win.isFullScreen()); }
    else if (k.key === 'F5') { e.preventDefault(); win.loadURL(HOME); }
  });
  win.loadURL(HOME);
}

app.commandLine.appendSwitch('force_high_performance_gpu');   // laptops with two graphics chips: use the fast one
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    app.setAppUserModelId('com.tankevolution.game');
    nativeTheme.themeSource = 'dark';
    Menu.setApplicationMenu(null);
    // the page may copy text and go full screen; camera, microphone, location, notifications and the rest are always refused
    const ok = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock']);
    session.defaultSession.setPermissionRequestHandler((wc, p, cb) => cb(ok.has(p)));
    session.defaultSession.setPermissionCheckHandler((wc, p) => ok.has(p));
    session.defaultSession.on('will-download', e => e.preventDefault());
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
module.exports = {isGame, getWin:() => win};

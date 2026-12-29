import { app, BrowserWindow, Tray, Menu, ipcMain, screen, powerMonitor, nativeImage } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeIgnore } from './interaction.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let win = null;
let tray = null;
let rendererReady = false;
let reloadRetried = false;

// FINAL architecture — full-screen transparent overlay, NO box.
// The character roams the whole workArea (screen minus Dock/menu bar).
// The window ignores mouse events (clicks pass through to apps below)
// EXCEPT while the cursor is over the character, when it arms so
// click/drag land on the pet. Arming has THREE redundant paths so it
// cannot silently fail the way earlier rounds did:
//   1. Main process polls the global cursor (~60x/s) against the
//      character zones the renderer reports — arms before any click,
//      even if he walked under a stationary cursor.
//   2. Forwarded mousemove (setIgnoreMouseEvents forward:true) lets
//      the renderer itself request arming when it sees hover.
//   3. While dragging, ignore is forced off and the global cursor is
//      streamed to the renderer, so follow-the-cursor never depends
//      on DOM mousemove delivery.
// Plus tray fallbacks: "Click-Through" toggle and "Drag Mode" (huge
// grab zone) so the user can always recover by hand.
let workArea = { x: 0, y: 0, width: 1440, height: 860 };
let zones = [];              // character ellipses, workArea coords
let petDragging = false;
let clickThrough = true;     // tray toggle, default ON
let dragMode = false;        // tray toggle: giant grab zone
let ignoreState = true;      // current setIgnoreMouseEvents value
let pendingAction = null;
let ackTimer = null;
let pausedFlag = false;      // lock/sleep pause we sent the renderer
let pauseCursor = null;      // cursor pos when paused (movement = awake)

if (!app.requestSingleInstanceLock()) app.quit();

function send(action, value) {
  if (!win || win.isDestroyed()) return;
  console.log('[Black Boy] tray ->', action, value ?? '');
  win.webContents.send('pet-action', action, value);
  if (action !== 'pause') {
    pendingAction = { action, value, retried: pendingAction?.retried && pendingAction.action === action };
    clearTimeout(ackTimer);
    ackTimer = setTimeout(() => {
      if (!pendingAction || pendingAction.retried) return;
      pendingAction.retried = true;
      // FINAL 2: NEVER reload the renderer here. Reloading made the
      // boy vanish from the screen (click -> disappear complaint).
      // Just resend the action and make sure the window is visible.
      console.warn('[Black Boy] no ack for', action, '- resending (no reload)');
      ensureVisible();
      if (win && !win.isDestroyed()) win.webContents.send('pet-action', action, value);
    }, 2500);
  }
}

function applyIgnore(next) {
  if (!win || win.isDestroyed() || next === ignoreState) return;
  ignoreState = next;
  win.setIgnoreMouseEvents(next, { forward: true });
  win.webContents.send('ignore-state', next);
}

function ensureVisible() {
  // FINAL 2 click -> disappear fix: a macOS panel window hides when
  // another app activates (user clicks the screen / another app), so
  // the boy vanished. Re-show without stealing focus whenever the
  // window is found hidden.
  if (win && !win.isDestroyed() && !win.isVisible()) {
    console.warn('[Black Boy] window was hidden - showing again');
    win.showInactive();
  }
}

function setPaused(v) {
  pausedFlag = !!v;
  try { pauseCursor = pausedFlag ? screen.getCursorScreenPoint() : null; } catch { pauseCursor = null; }
  send('pause', pausedFlag);
}

function pollCursor() {
  if (!win || win.isDestroyed()) return;
  try {
    const pt = screen.getCursorScreenPoint();
    // Missed unlock/resume: if the cursor is moving, the user is back.
    if (pausedFlag && pauseCursor &&
        Math.hypot(pt.x - pauseCursor.x, pt.y - pauseCursor.y) > 40) {
      console.warn('[Black Boy] cursor moved while paused - resuming');
      setPaused(false);
    }
    const cursor = { x: pt.x - workArea.x, y: pt.y - workArea.y };
    applyIgnore(computeIgnore({
      clickThrough, dragMode, dragging: petDragging,
      prevIgnore: ignoreState, cursor, zones
    }));
    // Stream position only. FINAL 2: this stream must NOT claim
    // buttons=1 — a missed mouse-up then trapped him in drag mode
    // forever. Real button state comes from DOM mousemove; the
    // renderer treats this stream's buttons as unknown.
    if (petDragging) win.webContents.send('cursor', { ...cursor, buttons: null });
  } catch { /* display asleep */ }
}

function createWindow() {
  const display = screen.getPrimaryDisplay();
  workArea = display.workArea;
  win = new BrowserWindow({
    x: workArea.x, y: workArea.y,
    width: workArea.width, height: workArea.height,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    focusable: false,          // never steals keyboard focus
    acceptFirstMouse: true,    // first click on him drags, no focus click
    ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // FINAL 3 ROOT CAUSE: Electron sandboxes preloads by default and
      // a sandboxed preload may only require electron/events/timers/url.
      // preload.cjs requires node:fs + node:path, so it threw before
      // exposeInMainWorld: window.petAPI never existed. That is why
      // "renderer not ready" printed, tray emotes did nothing, and
      // drag zones never reached main. contextIsolation stays ON.
      sandbox: false,
      backgroundThrottling: false
    }
  });
  win.setAlwaysOnTop(true, 'floating');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  ignoreState = true;
  win.setIgnoreMouseEvents(true, { forward: true }); // click-through from birth
  win.loadFile(path.join(__dirname, 'index.html'), {
    query: { sw: String(workArea.width), sh: String(workArea.height) }
  });
  win.webContents.on('did-finish-load', () => sendWindowState());
  // FINAL 3 diagnostics: renderer/preload errors land in the Terminal
  // instead of dying silently inside the invisible overlay.
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2 || message.includes('[Black Boy]'))
      console.log('[Black Boy renderer]', message);
  });
  win.webContents.on('preload-error', (_e, p, err) =>
    console.error('[Black Boy] PRELOAD ERROR', p, err?.message || err));
  win.webContents.on('did-fail-load', (_e, code, desc, url) =>
    console.error('[Black Boy] LOAD FAILED', code, desc, url));
  if (process.platform === 'win32') { win.setAlwaysOnTop(true, 'screen-saver'); win.show(); }
  else win.showInactive();
  sendWindowState();
  setTimeout(() => {
    if (!rendererReady && win && !win.isDestroyed()) {
      console.warn('[Black Boy] renderer not ready after 3s -',
        'visible:', win.isVisible(), 'bounds:', JSON.stringify(win.getBounds()),
        'url:', win.webContents.getURL());
      sendWindowState();
      ensureVisible();
      win.showInactive();
    }
  }, 3000);
  setTimeout(() => {
    if (!rendererReady && !reloadRetried && win && !win.isDestroyed()) {
      reloadRetried = true;
      // Still dead at 9s: he never appeared, so one reload cannot make
      // him "vanish" — it can only rescue a wedged first load.
      console.warn('[Black Boy] renderer STILL not ready after 9s - reloading once');
      win.showInactive();
      win.reload();
    }
  }, 9000);
  win.webContents.on('render-process-gone', (_e, details) => {
    console.warn('[Black Boy] render process gone:', details.reason);
    if (win && !win.isDestroyed()) win.reload();
  });
  win.webContents.on('unresponsive', () => {
    // No reload (boy would vanish); heartbeat in the renderer resets
    // a stalled loop, and ensureVisible keeps him on screen.
    console.warn('[Black Boy] renderer unresponsive - keeping window, no reload');
    ensureVisible();
  });
  win.on('blur', () => ensureVisible());
  win.on('hide', () => setTimeout(ensureVisible, 60));
}

function sendWindowState() {
  if (win && !win.isDestroyed()) {
    win.webContents.send('window-state', {
      screenW: workArea.width, screenH: workArea.height
    });
  }
}

function createTray() {
  let icon = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'icon.png'));
  if (icon.isEmpty()) icon = nativeImage.createEmpty();
  else icon = icon.resize({ width: 18, height: 18 });
  tray = new Tray(icon);
  tray.setTitle('🖤 FINAL 84');
  tray.setToolTip('Black Boy FINAL 84');
  const menu = Menu.buildFromTemplate([
    { label: 'Wave 👋', click: () => send('wave') },
    { label: 'Dance 💃', click: () => send('dance') },
    { label: 'Table Sit ☕', click: () => send('table') },
    { label: 'Run & BOO 👻', click: () => send('boo') },
    { label: 'Hammer Corner 🔨', click: () => send('hammer') },
    { label: 'Spider Corner 🕷️', click: () => send('spider') },
    { label: 'Girlfriend 💖', click: () => send('girlfriend') },
    { label: 'Aunty Prank 😂', click: () => send('auntyPrank') },
    { label: 'Santa 🎅', click: () => send('santaNow') },
    { label: 'Thand Hai 🥶', click: () => send('cold') },
    {
      label: 'Full-Screen Snowfall ❄️',
      type: 'checkbox', checked: true,
      click: (item) => send('fullSnow', item.checked)
    },
    {
      label: 'Snow Style 🎨',
      submenu: [
        { label: 'White Snow ❄️', click: () => send('snowStyle', 'white') },
        { label: 'Blue Shades 💙', click: () => send('snowStyle', 'blue') },
        { label: 'Pink Sakura 🌸', click: () => send('snowStyle', 'pink') },
        { label: 'Golden ✨', click: () => send('snowStyle', 'gold') },
        { label: 'Crystal Flakes ❄', click: () => send('snowStyle', 'crystal') }
      ]
    },
    { type: 'separator' },
    {
      label: 'Click-Through (clicks pass to apps below)',
      type: 'checkbox', checked: true,
      click: (item) => {
        clickThrough = item.checked;
        send('clickThrough', clickThrough);
        pollCursor();
      }
    },
    {
      label: 'Drag Mode (big grab zone)',
      type: 'checkbox', checked: false,
      click: (item) => {
        dragMode = item.checked;
        send('dragMode', dragMode);
        pollCursor();
      }
    },
    { type: 'separator' },
    {
      label: 'Size',
      submenu: [
        { label: 'Small', click: () => send('size', 0.8) },
        { label: 'Medium', click: () => send('size', 1) },
        { label: 'Large', click: () => send('size', 1.3) }
      ]
    },
    {
      label: 'FPS',
      submenu: [
        { label: '30 FPS', click: () => send('fps', 30) },
        { label: '24 FPS Eco', click: () => send('fps', 24) }
      ]
    },
    { label: 'Sleep in Bed 🛏️💤', click: () => send('sleepToggle') },
    { label: 'Debug Overlay 🔍', click: () => send('debug') },
    { type: 'separator' },
    { label: 'Quit Black Boy', click: () => app.quit() }
  ]);
  tray.setContextMenu(menu);
  tray.on('click', () => tray.popUpContextMenu(menu));
  tray.on('right-click', () => tray.popUpContextMenu(menu));
}

app.whenReady().then(() => {
  if (app.dock) app.dock.hide();
  createWindow();
  createTray();
  screen.on('display-metrics-changed', refreshWorkArea);
  powerMonitor.on('suspend', () => setPaused(true));
  powerMonitor.on('lock-screen', () => setPaused(true));
  powerMonitor.on('resume', () => setPaused(false));
  powerMonitor.on('unlock-screen', () => setPaused(false));
  app.on('browser-window-blur', () => ensureVisible());
  setInterval(pollCursor, 16);        // arming path 1: global cursor poll
  setInterval(ensureVisible, 700);    // never stay hidden after a click
  setInterval(refreshWorkArea, 2000);
});

ipcMain.on('pet-dragging', (_e, dragging) => {
  petDragging = !!dragging;
  pollCursor();
});
// Renderer reports character zones (workArea coords) as he moves.
ipcMain.on('pet-zones', (_e, z) => {
  if (Array.isArray(z)) { zones = z; pollCursor(); }
});
// Arming path 2: renderer saw forwarded mousemove over the character.
ipcMain.on('pet-arm', () => { if (clickThrough) applyIgnore(false); });

function refreshWorkArea() {
  try {
    const wa = screen.getPrimaryDisplay().workArea;
    if (wa.x !== workArea.x || wa.y !== workArea.y ||
        wa.width !== workArea.width || wa.height !== workArea.height) {
      workArea = wa;
      if (win && !win.isDestroyed()) {
        win.setBounds({ x: wa.x, y: wa.y, width: wa.width, height: wa.height });
      }
      sendWindowState();
    }
  } catch { /* ignore */ }
}

ipcMain.on('pet-ready', () => {
  rendererReady = true;
  sendWindowState();
  if (pendingAction) { const p = pendingAction; pendingAction = null; send(p.action, p.value); }
});
ipcMain.on('pet-ack', (_e, action) => {
  console.log('[Black Boy] tray action ack:', action);
  if (pendingAction && pendingAction.action === action) { pendingAction = null; clearTimeout(ackTimer); }
});

app.on('window-all-closed', () => app.quit());

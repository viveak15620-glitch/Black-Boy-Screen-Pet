const { contextBridge, ipcRenderer } = require('electron');
// FINAL 3: fs/path need sandbox:false in main.js. Load them defensively
// so even if they fail, petAPI is still exposed (ready/tray/zones work;
// only model bytes fall back to fetch). Never die before expose.
let fs = null, path = null;
try { fs = require('node:fs'); path = require('node:path'); }
catch (e) { console.error('[Black Boy] preload fs unavailable:', e.message); }

// Whitelisted model files only; renderer never supplies a path.
const MODEL_FILES = { boy: 'boy-v3-light.glb', girl: 'girl-v3-light.glb',
  santa: 'santa-light.glb', reindeer: 'reindeer-light.glb', sleigh: 'sleigh-light.glb' };

contextBridge.exposeInMainWorld('petAPI', {
  onAction: (cb) => ipcRenderer.on('pet-action', (_e, action, value) => cb(action, value)),
  setDragging: (dragging) => ipcRenderer.send('pet-dragging', dragging),
  // FINAL overlay: renderer reports character zones; main polls the
  // global cursor and arms/disarms click-through. Renderer can also
  // request arming from forwarded mousemove (redundant path).
  setZones: (zones) => ipcRenderer.send('pet-zones', zones),
  arm: () => ipcRenderer.send('pet-arm'),
  onIgnoreState: (cb) => ipcRenderer.on('ignore-state', (_e, s) => cb(s)),
  onWindowState: (cb) => ipcRenderer.on('window-state', (_e, s) => cb(s)),
  onCursor: (cb) => ipcRenderer.on('cursor', (_e, c) => cb(c)),
  ready: () => ipcRenderer.send('pet-ready'),
  ack: (action) => ipcRenderer.send('pet-ack', action),
  readModel: async (kind) => {
    const file = MODEL_FILES[kind];
    if (!file) return null;
    try {
      if (!fs || !path) return null;
      const buf = await fs.promises.readFile(path.join(__dirname, '..', 'assets', file));
      return new Uint8Array(buf);
    } catch { return null; }
  }
});

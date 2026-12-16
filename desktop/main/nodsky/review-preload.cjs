const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nodskyReview', {
  answer: (allow) => ipcRenderer.send('nodsky:review-answer', allow === true),
  painted: () => ipcRenderer.send('nodsky:review-painted'),
  onProposal: (listener) =>
    ipcRenderer.on('nodsky:review-proposal', (_event, data) => listener(data)),
  onBinding: (listener) =>
    ipcRenderer.on('nodsky:review-binding', (_event, text) => listener(text)),
});

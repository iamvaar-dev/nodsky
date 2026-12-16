import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const directory = dirname(fileURLToPath(import.meta.url));
const allowShortcut = 'CommandOrControl+Shift+Enter';

export function createReviewPanel({ BrowserWindow, ipcMain, globalShortcut, screen, overlay }) {
  let pending;
  let counter = 0;
  let finishCurrent;
  function respond(allow) {
    if (!finishCurrent) return false;
    finishCurrent(allow === true);
    return true;
  }

  function approve({ action, details, step, displayBounds, signal, timeoutMs = 24_000 }) {
    if (signal?.aborted || pending) return Promise.resolve(false);
    const liveHighlight =
      step && Number.isFinite(Number(step.x)) && Number.isFinite(Number(step.y));
    if (liveHighlight) {
      void overlay
        ?.highlightTarget?.(
          {
            x: Number(step.x),
            y: Number(step.y),
            w: Number(step.w ?? 0),
            h: Number(step.h ?? 0),
            text: action,
          },
          displayBounds ?? screen.getPrimaryDisplay().bounds,
          { lifetimeMs: timeoutMs + 2000 },
        )
        .catch(() => {});
    }
    return new Promise((resolve) => {
      const { x, y, width, height } = screen.getPrimaryDisplay().workArea;
      const panel = new BrowserWindow({
        focusable: false,
        frame: false,
        resizable: false,
        show: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        width: 360,
        height: 150,
        x: Math.round(x + width / 2 - 180),
        y: Math.round(y + height - 180),
        backgroundColor: '#14171f',
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          preload: join(directory, 'review-preload.cjs'),
        },
      });
      let registered = false;
      let ready = false;
      const trusted = (event) =>
        !panel.isDestroyed() &&
        event.sender === panel.webContents &&
        event.senderFrame === panel.webContents.mainFrame;
      const respond = (event, allow) => {
        if (trusted(event)) finish(allow === true);
      };
      const painted = (event) => {
        if (!trusted(event) || ready || pending !== panel) return;
        panel.showInactive();
        ready = true;
        registered = globalShortcut.register(allowShortcut, () => finish(true));
        if (registered)
          panel.webContents.send(
            'nodsky:review-binding',
            process.platform === 'darwin' ? '⌘ ⇧ ↵' : 'Ctrl + Shift + Enter',
          );
      };
      const finish = (answer = false) => {
        if (pending !== panel) return;
        pending = undefined;
        finishCurrent = undefined;
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        ipcMain.off('nodsky:review-answer', respond);
        ipcMain.off('nodsky:review-painted', painted);
        if (registered) globalShortcut.unregister(allowShortcut);
        if (liveHighlight) overlay?.clear?.();
        if (!panel.isDestroyed()) panel.destroy();
        resolve(answer && ready && !signal?.aborted);
      };
      const cancel = () => finish(false);
      pending = panel;
      finishCurrent = finish;
      counter++;
      const timer = setTimeout(cancel, timeoutMs);
      signal?.addEventListener('abort', cancel, { once: true });
      ipcMain.on('nodsky:review-answer', respond);
      ipcMain.on('nodsky:review-painted', painted);
      panel.webContents.once('preload-error', cancel);
      panel.on('closed', cancel);
      panel.webContents.once('render-process-gone', cancel);
      panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      panel.webContents.on('will-navigate', (event) => event.preventDefault());
      panel.setContentProtection(true);
      panel.setAlwaysOnTop(true, 'floating');
      panel.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      panel
        .loadFile(join(directory, 'review.html'))
        .then(() => {
          if (pending !== panel) return;
          panel.webContents.send('nodsky:review-proposal', {
            action,
            details,
            picture: null,
            marker: null,
          });
        })
        .catch(cancel);
    });
  }

  return {
    approve,
    respond,
    reviewing: () => Boolean(pending),
    reviewCount: () => counter,
  };
}

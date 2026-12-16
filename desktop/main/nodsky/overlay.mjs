const overlayHtml = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';script-src 'unsafe-inline'">
<style>
html,body{margin:0;width:100%;height:100%;background:transparent;overflow:hidden}
div{position:absolute;box-sizing:border-box}
.box{outline:2px solid #2379ff;outline-offset:0;border-radius:6px;background:rgba(35,121,255,.08);box-shadow:0 0 0 1px rgba(255,255,255,.8)}
.box.highlight{outline:2.5px solid #ff5a36;box-shadow:0 0 0 1.5px rgba(255,255,255,.9),0 0 14px rgba(255,90,54,.45);background:rgba(255,90,54,.08);animation:nodsky-fade .9s ease-in-out infinite alternate}
.target{width:34px;height:34px;transform:translate(-50%,-50%);border-radius:999px;border:2px solid #ff5a36;box-shadow:0 0 0 1.5px rgba(255,255,255,.92),0 0 12px rgba(255,90,54,.42);background:rgba(255,90,54,.08);animation:nodsky-fade .9s ease-in-out infinite alternate}
.target::before,.target::after{content:"";position:absolute;background:#ff5a36;box-shadow:0 0 0 1px rgba(255,255,255,.85)}
.target::before{left:50%;top:50%;width:4px;height:4px;border-radius:999px;transform:translate(-50%,-50%)}
.target::after{display:none}
.line-layer{inset:0;pointer-events:none}
.line-layer svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible;filter:drop-shadow(0 0 1px rgba(255,255,255,.9))}
.label{width:0;height:0;filter:drop-shadow(0 1px 2px rgba(0,0,0,.22))}
.label::before{content:"";position:absolute;left:-7px;bottom:0;width:14px;height:24px;background:#1765e8;clip-path:polygon(0 68%,38% 68%,38% 0,62% 0,62% 68%,100% 68%,50% 100%)}
.label.below::before{bottom:auto;top:0;transform:rotate(180deg)}
.pill{position:absolute;font:600 14px/1.3 -apple-system,BlinkMacSystemFont,system-ui,sans-serif;color:#fff;border-radius:10px;padding:6px 11px;box-shadow:0 3px 14px rgba(15,23,42,.32);background:#1765e8;width:max-content;max-width:360px;max-height:calc(100vh - 16px);box-sizing:border-box;overflow-wrap:anywhere;overflow:hidden}
.pill.highlight{background:#d94122}
.number{display:grid;place-items:center;min-width:22px;height:22px;padding:0 5px;transform:translate(-50%,-50%);border-radius:999px;background:#1765e8;color:#fff;font:700 12px/1 -apple-system,BlinkMacSystemFont,system-ui,sans-serif;border:1.5px solid #fff;box-shadow:0 2px 6px rgba(15,23,42,.42)}
@keyframes nodsky-fade{from{opacity:.78}to{opacity:1}}
</style></head><body><script>
const clamp=(v,min,max)=>Math.max(min,Math.min(v,Math.max(min,max)));
const placePill=(text,anchorX,anchorY,winW,winH,highlight,gap)=>{
  const pill=document.createElement('div');
  pill.className=highlight?'pill highlight':'pill';
  pill.dir='auto';
  pill.textContent=text;
  document.body.append(pill);
  const w=pill.offsetWidth,h=pill.offsetHeight;
  const below=anchorY<h+gap+8&&anchorY<winH/2;
  pill.style.left=clamp(Math.round(anchorX-w/2),8,winW-w-8)+'px';
  pill.style.top=clamp(Math.round(below?anchorY+gap:anchorY-gap-h),8,winH-h-8)+'px';
  return below;
};
window.nodskyClear=()=>document.body.replaceChildren();
window.nodskyMark=(s)=>{
  const area=s.area||{x:0,y:0,width:innerWidth,height:innerHeight};
  const win=s.win||{x:0,y:0,width:innerWidth,height:innerHeight};
  const winW=Math.max(1,win.width||innerWidth);
  const winH=Math.max(1,win.height||innerHeight);
  const ox=area.x-win.x;
  const oy=area.y-win.y;
  const px=(v)=>Math.round((area.x+(v*area.width)/1000-win.x)*100)/100;
  const py=(v)=>Math.round((area.y+(v*area.height)/1000-win.y)*100)/100;
  if(s.action==='numbers'){
    document.body.replaceChildren(...(s.points||[]).map((p,i)=>{
      const badge=document.createElement('div');
      badge.className='number';
      badge.style.left=(p.x+ox)+'px';
      badge.style.top=(p.y+oy)+'px';
      badge.textContent=String(i+1);
      return badge;
    }));
    return;
  }
  document.body.replaceChildren();
  const x1=px(s.x),y1=py(s.y);
  const label=s.text?String(s.text):'';
  if(s.action==='target'){
    const el=document.createElement('div');
    el.className='target';
    el.style.left=x1+'px';
    el.style.top=y1+'px';
    document.body.append(el);
    if(label)placePill(label,x1,y1,winW,winH,true,26);
    return;
  }
  if(s.action==='label'){
    const el=document.createElement('div');
    el.className='label';
    el.style.left=x1+'px';
    el.style.top=y1+'px';
    document.body.append(el);
    if(label){
      const below=placePill(label,x1,y1,winW,winH,false,24);
      el.classList.toggle('below',below);
    }
    return;
  }
  if(s.action==='line'){
    const x2=px(s.x+(s.w||0)),y2=py(s.y+(s.h||0));
    const layer=document.createElement('div');
    layer.className='line-layer';
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg');
    const line=document.createElementNS(ns,'line');
    line.setAttribute('x1',String(x1));
    line.setAttribute('y1',String(y1));
    line.setAttribute('x2',String(x2));
    line.setAttribute('y2',String(y2));
    line.setAttribute('stroke','#267bff');
    line.setAttribute('stroke-width','3');
    line.setAttribute('stroke-linecap','round');
    svg.append(line);
    for(const [cx,cy] of [[x1,y1],[x2,y2]]){
      const dot=document.createElementNS(ns,'circle');
      dot.setAttribute('cx',String(cx));
      dot.setAttribute('cy',String(cy));
      dot.setAttribute('r','4');
      dot.setAttribute('fill','#267bff');
      dot.setAttribute('stroke','#fff');
      dot.setAttribute('stroke-width','1.5');
      svg.append(dot);
    }
    layer.append(svg);
    document.body.append(layer);
    if(label)placePill(label,(x1+x2)/2,(y1+y2)/2,winW,winH,false,14);
    return;
  }
  const x2=px(s.x+(s.w||0)),y2=py(s.y+(s.h||0));
  const left=Math.min(x1,x2),top=Math.min(y1,y2);
  const width=Math.max(1,Math.abs(x2-x1)),height=Math.max(1,Math.abs(y2-y1));
  const el=document.createElement('div');
  el.className=s.highlight?'box highlight':'box';
  Object.assign(el.style,{left:left+'px',top:top+'px',width:width+'px',height:height+'px'});
  document.body.append(el);
  if(label)placePill(label,left+width/2,top,winW,winH,Boolean(s.highlight),10);
};
</script></body></html>`;

export function createAnnotationOverlay({ BrowserWindow, screen, clearAfterMs = 7_000 }) {
  let win;
  let ready;
  let timer;
  let seq = 0;

  function resolveArea(displayBounds) {
    return displayBounds ?? screen.getPrimaryDisplay().bounds;
  }

  function hostBoundsFor(area) {
    const rounded = {
      x: Math.round(area.x),
      y: Math.round(area.y),
      width: Math.max(1, Math.round(area.width)),
      height: Math.max(1, Math.round(area.height)),
    };
    return screen.getDisplayMatching?.(rounded)?.bounds ?? rounded;
  }

  function fitWindow(area) {
    const host = hostBoundsFor(area);
    const target = {
      x: Math.round(host.x),
      y: Math.round(host.y),
      width: Math.max(1, Math.round(host.width)),
      height: Math.max(1, Math.round(host.height)),
    };
    win.setBounds(target);
    return win.getContentBounds?.() ?? win.getBounds?.() ?? target;
  }

  function ensure() {
    ready ??= (async () => {
      const bounds = screen.getPrimaryDisplay().bounds;
      win = new BrowserWindow({
        ...bounds,
        show: false,
        frame: false,
        transparent: true,
        hasShadow: false,
        enableLargerThanScreen: true,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        focusable: false,
        alwaysOnTop: true,
        ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
        webPreferences: {
          partition: 'nodsky-annotation-overlay',
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          spellcheck: false,
        },
      });
      win.setIgnoreMouseEvents(true);
      win.setContentProtection?.(true);
      win.setAlwaysOnTop(true, 'screen-saver');
      win.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true,
      });
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.webContents.on('will-navigate', (event) => event.preventDefault());
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(overlayHtml)}`);
    })();
    return ready;
  }

  function clear() {
    seq++;
    clearTimeout(timer);
    timer = undefined;
    if (!win || win.isDestroyed()) return;
    win.hide();
    void win.webContents.executeJavaScript('window.nodskyClear?.()').catch(() => {});
  }

  async function render(payload, displayBounds, lifetimeMs) {
    const token = ++seq;
    await ensure();
    if (token !== seq || !win || win.isDestroyed()) return;
    const area = resolveArea(displayBounds);
    const actual = fitWindow(area);
    await win.webContents
      .executeJavaScript(
        `window.nodskyMark?.(${JSON.stringify({ ...payload, area, win: actual })})`,
      )
      .catch(() => {});
    if (token !== seq || !win || win.isDestroyed()) return;
    win.showInactive();
    clearTimeout(timer);
    if (lifetimeMs > 0) timer = setTimeout(clear, lifetimeMs);
  }

  async function show(step, displayBounds, { lifetimeMs = clearAfterMs } = {}) {
    if (!step || !['label', 'box', 'line', 'target'].includes(step.action))
      throw new Error('INVALID: Unsupported overlay action.');
    await render(
      {
        action: step.action,
        x: Number(step.x),
        y: Number(step.y),
        w: Number(step.w ?? 0),
        h: Number(step.h ?? 0),
        text: step.text ? String(step.text).slice(0, 200) : '',
        highlight: Boolean(step.highlight),
      },
      displayBounds,
      lifetimeMs,
    );
  }

  async function showNumbers(points, displayBounds, { lifetimeMs = 20_000 } = {}) {
    await render({ action: 'numbers', points }, displayBounds, lifetimeMs);
  }

  async function highlightTarget(step, displayBounds, { lifetimeMs = 26_000 } = {}) {
    if (!step || !Number.isFinite(Number(step.x)) || !Number.isFinite(Number(step.y))) return;
    const hasRegion = Number(step.w) > 0 && Number(step.h) > 0;
    await show(
      hasRegion
        ? {
            action: 'box',
            x: Number(step.x),
            y: Number(step.y),
            w: Number(step.w),
            h: Number(step.h),
            text: step.text ? String(step.text).slice(0, 80) : '',
            highlight: true,
          }
        : {
            action: 'target',
            x: Number(step.x),
            y: Number(step.y),
            text: step.text ? String(step.text).slice(0, 80) : '',
            highlight: true,
          },
      displayBounds,
      { lifetimeMs },
    );
  }

  function destroy() {
    clear();
    if (win && !win.isDestroyed()) win.destroy();
    win = undefined;
    ready = undefined;
  }

  return { show, showNumbers, highlightTarget, clear, destroy };
}

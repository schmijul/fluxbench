const modeKey = 'fluxbench.theme';
const sideKey = 'fluxbench.suite.inspector';
const get = (key, fallback) => {try{return localStorage.getItem(key) || fallback}catch{return fallback}};
const save = (key,value) => {try{localStorage.setItem(key,value)}catch{}};
export function mountSuite({themeButton, sideButton, onLayout, onTheme} = {}) {
  const applyTheme = () => {
    const mode = get(modeKey,'light');
    const effective = mode === 'dark' || (mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    document.documentElement.dataset.theme = effective;
    if(themeButton){themeButton.textContent=effective==='dark'?'Light':'Dark';themeButton.setAttribute('aria-pressed',String(effective==='dark'));}
    onTheme?.(effective);
  };
  const applySide = () => {
    const side=get(sideKey,'right')==='left'?'left':'right';
    document.body.dataset.inspectorSide=side;
    if(sideButton){sideButton.textContent=side==='right'?'Panel left':'Panel right';sideButton.setAttribute('aria-label',`Move inspector ${side==='right'?'left':'right'}`);}
    onLayout?.(side);
  };
  themeButton?.addEventListener('click',()=>{save(modeKey,document.documentElement.dataset.theme==='dark'?'light':'dark');applyTheme();window.dispatchEvent(new StorageEvent('storage',{key:modeKey,newValue:get(modeKey,'light')}));});
  sideButton?.addEventListener('click',()=>{save(sideKey,document.body.dataset.inspectorSide==='left'?'right':'left');applySide()});
  window.addEventListener('storage',e=>{if(e.key===modeKey||e.key===null)applyTheme();if(e.key===sideKey||e.key===null)applySide()});
  applyTheme();applySide();
}

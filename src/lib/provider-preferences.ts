const STORAGE_KEY='multiai-provider-enabled-v1';
export type ProviderPreferences=Record<string,boolean>;
export function readProviderPreferences():ProviderPreferences{
  try{return JSON.parse(localStorage.getItem(STORAGE_KEY)||'{}') as ProviderPreferences;}catch{return {};}
}
export function isProviderEnabled(id:string):boolean{return readProviderPreferences()[id]!==false;}
export function setProviderEnabled(id:string,enabled:boolean):void{
  const next={...readProviderPreferences(),[id]:enabled};
  localStorage.setItem(STORAGE_KEY,JSON.stringify(next));
  window.dispatchEvent(new CustomEvent('multiai-provider-preferences-changed',{detail:next}));
}
export function subscribeProviderPreferences(listener:()=>void):()=>void{
  const handler=()=>listener();window.addEventListener('multiai-provider-preferences-changed',handler);
  window.addEventListener('storage',handler);return()=>{window.removeEventListener('multiai-provider-preferences-changed',handler);window.removeEventListener('storage',handler);};
}

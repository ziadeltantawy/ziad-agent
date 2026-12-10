const CACHE='ziad-agent-v2';
const SHELL=['./','./index.html','./manifest.webmanifest','./icon-192.png','./icon-512.png'];
self.addEventListener('install',e=>{
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).catch(()=>{}));
});
self.addEventListener('activate',e=>{
  e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==CACHE).map(x=>caches.delete(x)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',e=>{
  const req=e.request;
  if(req.method!=='GET'){ return; }
  const url=new URL(req.url);
  if(url.origin!==location.origin){ return; }
  const isDoc=req.mode==='navigate'||((req.headers.get('accept')||'').indexOf('text/html')>=0);
  const net=isDoc?fetch(req,{cache:'reload'}):fetch(req);
  e.respondWith(
    net.then(r=>{
      const copy=r.clone();
      caches.open(CACHE).then(c=>c.put(req,copy)).catch(()=>{});
      return r;
    }).catch(()=>caches.match(req).then(m=>m||caches.match('./index.html')))
  );
});

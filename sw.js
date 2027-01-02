// EURÉKA ! hors connexion et notifications. Version 52190effd1
const V='52190effd1',C='eureka-'+V,AG='eureka-agenda',F=['./','manifest.webmanifest','icones/icone-180.png','icones/icone-192.png','icones/icone-512.png'];
self.addEventListener('install',e=>e.waitUntil((async()=>{await(await caches.open(C)).addAll(F.map(u=>new Request(u,{cache:'reload'})));await self.skipWaiting()})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{for(const k of await caches.keys())if(k!==C&&k!==AG)await caches.delete(k);await self.clients.claim()})()));
// La page : la plus récente si le réseau répond en 3 s, sinon la copie gardée
const page=async()=>{const c=await caches.open(C),g=await c.match('./');const net=fetch('./',{cache:'no-cache'}).then(async r=>{if(!r.ok)throw Error(r.status);await c.put('./',r.clone());return r});if(!g)return net;net.catch(()=>{});return Promise.race([net.catch(()=>g.clone()),new Promise(r=>setTimeout(()=>r(g.clone()),3000))])};
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin||u.pathname.endsWith('version.json'))return;if(e.request.mode==='navigate')return e.respondWith(page());e.respondWith(caches.match(e.request,{ignoreSearch:true}).then(r=>r||fetch(e.request)))});
// Les notifications : le texte vient de la progression gardée sur l'appareil
const iso=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const montre=async(quoi,recu)=>{let a=null;try{a=await(await(await caches.open(AG)).match('agenda.json')).json()}catch{}
const t=iso(new Date()),dim=new Date().getDay()===0;let T,B='',u;
if(quoi==='bienvenue'){T='C\'est bon, les notifications marchent.';B='À bientôt pour une première question.';u='./'}
else if(quoi==='matin'){const q=a?.matins?.[t];T=recu?.title||q?.[1]||'Une question intrigante t\'attend.';u=recu?.navigate||(q?`./?n=q&i=${q[0]}`:'./?n=q')}
else if(dim){T='Ton bilan de la semaine est prêt.';u='./?n=bilan'}
else if(a?.fait&&a.jour===t){T='Leçon faite, bravo.';B='Ta frise a grandi aujourd\'hui.';u='./'}
else if(a?.suite){T='Ta leçon du jour : '+a.suite[0];B=a.suite[1];u='./?n=jour'}
else{T='Que veux-tu apprendre aujourd\'hui ?';u='./?n=jour'}
await self.registration.showNotification(T,{body:B,tag:quoi,lang:'fr',icon:'icones/icone-192.png',data:{u}})};
self.addEventListener('push',e=>{let r=null;try{r=e.data.json().notification}catch{}const q=r?.tag||e.notification?.tag;e.waitUntil(montre(['matin','bienvenue'].includes(q)?q:'jour',r))});
self.addEventListener('message',e=>{if(e.data?.essai)e.waitUntil(new Promise(r=>setTimeout(r,5000)).then(()=>montre('matin')))});
self.addEventListener('notificationclick',e=>{e.notification.close();const u=new URL(e.notification.data?.u||'./',self.registration.scope),n=u.searchParams.get('n'),i=u.searchParams.get('i');e.waitUntil((async()=>{const l=await self.clients.matchAll({type:'window',includeUncontrolled:true});const c=l.find(x=>x.url.startsWith(self.registration.scope));if(c){await c.focus();if(n)c.postMessage({n,i});return}await self.clients.openWindow(u.href)})())});

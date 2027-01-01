// Envoie la notification du matin ou du jour. Le code ABONNEMENT vient de l'appli (Notifications, puis « Revoir mon code »).
import webpush from 'web-push';
const quoi=process.env.QUOI==='matin'?'matin':'jour',site=process.env.SITE,codes=(process.env.ABONNEMENT||'').split(/\s+/).filter(Boolean);
if(!codes.length){console.log('::notice::Pas encore de code ABONNEMENT : rien à envoyer.');process.exit(0)}
// L'appli remplace ce texte par la vraie question ou la vraie leçon ; il ne sert que de secours
const msg=JSON.stringify({web_push:8030,mutable:true,notification:{title:quoi==='matin'?'Une question intrigante t\'attend.':'Ta leçon du jour t\'attend.',lang:'fr',tag:quoi,navigate:site+(quoi==='matin'?'?n=q':'?n=jour')}});
// Une panne passagère (réseau, ou serveur d'Apple) mérite trois essais
const insiste=async f=>{for(let n=1;;n++)try{return await f()}catch(e){if(n===3||(e.statusCode&&e.statusCode<500))throw e;await new Promise(r=>setTimeout(r,n*5000))}};
let rate=0;
for(const [n,c] of codes.entries()){try{const d=JSON.parse(Buffer.from(c.replace(/^"|"$/g,''),'base64').toString());
const r=await insiste(()=>webpush.sendNotification({endpoint:d.e,keys:d.k},msg,{TTL:6*3600,urgency:'high',vapidDetails:{subject:site,publicKey:d.p,privateKey:d.s}}));console.log(`Appareil ${n+1} : envoyé (${r.statusCode}).`)}
catch(e){if(e.statusCode===404||e.statusCode===410){console.log(`::notice::Appareil ${n+1} : abonnement arrêté (passé au nouvel envoi, ou notifications coupées).`);continue}rate++;console.log(`::error::Appareil ${n+1} : ${e.statusCode===404||e.statusCode===410?'abonnement expiré, réactive les notifications dans l\'appli et remplace le code':e.statusCode?'refus '+e.statusCode:'code ABONNEMENT illisible'}.`)}}
process.exit(rate?1:0);

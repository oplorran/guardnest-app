const path=require('path');const B=path.join(__dirname,'..');
require('dotenv').config({path:path.join(B,'..','.env')});
const appSettings=require(path.join(B,'src','services','app-settings'));
const gd=require(path.join(B,'src','services','gestor-domains'));
const urls=[
 'https://zapstalker.com/whatsapp/en/phone.html',
 'https://zapstalker.com/instagram/en/analyzing.html',
 'https://oakandtruth.com/whatsapp/en/',
 'https://en.zaptrack.online/whatsapp/en/',
 'https://infidelit.com/whatsapp/en/',
 'https://guardnest.online/',
 'https://exemplo.com/whatsapp/en/'
];
(async()=>{
 await appSettings.load();
 for(const u of urls){
  const host=new URL(u).hostname;
  const lang=(u.match(/\/(whatsapp|instagram)\/([a-z]{2})/)||[])[2]||'en';
  const rota=(u.includes('/instagram')?'/instagram/':'/whatsapp/')+lang;
  const px=gd.pixelForRequest(host,rota);
  console.log(u+'\n   host='+host+' rota='+rota+' -> '+(px?px.id+' ('+(px.name||'-')+')':'(nenhum)'));
 }
 process.exit(0);
})();

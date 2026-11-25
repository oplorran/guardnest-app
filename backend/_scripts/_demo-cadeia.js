const path=require('path');const B=path.join(__dirname,'..');
require('dotenv').config({path:path.join(B,'..','.env')});
const appSettings=require(path.join(B,'src','services','app-settings'));
const gd=require(path.join(B,'src','services','gestor-domains'));
const afiliado=require(path.join(B,'src','services','afiliado-dominio'));
const pxPool=require(path.join(B,'src','services','cloak-pixel-pool'));

// Mesma ordem do capiHandler: funnel -> host -> gestor -> afiliado -> cookie ?px
async function resolver({eventSourceUrl, funnel, cookiePx}){
  const stage=[];
  const {INSTA_PIXELS}=require(path.join(B,'src','config'));
  let options={language:'en'};
  if(funnel==='instagram'){ options.pixelIds=[INSTA_PIXELS.en.id]; stage.push('1 funnel=instagram -> '+INSTA_PIXELS.en.id); }
  let host=null; try{ host=new URL(eventSourceUrl).hostname }catch(e){}
  const appSettingsMod=appSettings;
  const px=gd.pixelForRequest(host, '/whatsapp/en');
  if(px&&px.id&&px.token){ options.pixelIds=[px.id]; options.accessToken=px.token; stage.push('3 gestor host -> '+px.id); }
  const dom=afiliado.aplicarNoCapi(options, host);
  if(dom) stage.push('4 afiliado -> '+dom);
  if(pxPool.isPxHost(host)){
    const p=pxPool.resolve(cookiePx,'whatsapp');
    if(p&&p.id&&p.token){ options.pixelIds=[p.id]; options.accessToken=p.token; stage.push('5 cookie cloak_px -> '+p.id+' (VENCEU)'); }
    else stage.push('5 host no pool, cookie='+cookiePx+' -> invalido/ausente');
  } else stage.push('5 host fora do pool -> ?px ignorado');
  return {final:options.pixelIds&&options.pixelIds[0], stage};
}
(async()=>{
 await appSettings.load(); await afiliado.aquecer();
 const casos=[
  ['A) anuncio com px valido',{eventSourceUrl:'https://zapstalker.com/whatsapp/en/', cookiePx:'1419946402834818'}],
  ['B) anuncio com px fora do pool',{eventSourceUrl:'https://zapstalker.com/whatsapp/en/', cookiePx:'2315047346005214'}],
  ['C) sem px nenhum',{eventSourceUrl:'https://zapstalker.com/whatsapp/en/', cookiePx:null}],
  ['D) px valido em host fora do pool',{eventSourceUrl:'https://oakandtruth.com/whatsapp/en/', cookiePx:'1419946402834818'}],
  ['E) host sem cadastro',{eventSourceUrl:'https://exemplo.com/whatsapp/en/', cookiePx:null}]
 ];
 for(const [nome,c] of casos){ const r=await resolver(c); console.log('\n'+nome); r.stage.forEach(s=>console.log('   '+s)); console.log('   => PIXEL FINAL: '+(r.final||'padrao da casa 726299943423075')); }
 process.exit(0);
})();

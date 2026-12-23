(function(){
'use strict';

// Token de anúncio do parâmetro atk (formato antigo dos anúncios); o cloaker do upsell lê a coluna atk.
try{var _atk=new URLSearchParams(location.search).get('atk');if(_atk&&/^[A-Za-z0-9_-]{4,64}$/.test(_atk))localStorage.setItem('adToken',_atk);}catch(e){}

/* ═══ VTURB ══════════════════════════════════════ */
// Versão sem vídeo: nenhum player é carregado

/* ═══ CONFIG ═════════════════════════════════════ */
// White2: plano único ($47 Lifetime). Checkout PPU38CQILCN.
var CHECKOUT={gram:'https://go.centerpag.com/PPU38CQIEB9?upsell=true',basic:'https://go.centerpag.com/PPU38CQIEB9?upsell=true',full:'https://go.centerpag.com/PPU38CQIEB9?upsell=true',complete:'https://go.centerpag.com/PPU38CQIEB9?upsell=true',br:'https://go.centerpag.com/PPU38CQIEBA?upsell=true',vip:''};
// Timecodes alinhados com a copy da VSL:
// 0:43 = pico emocional "phone, screen away, secret smile" → perguntar GÊNERO
// 2:28 = apresenta a ferramenta → pedir @USERNAME
// (nome + email vêm juntos no gate dos resultados, não durante a VSL)
// 0:22 = "using nothing but their phone number" → gênero
// 1:12 = "my name is Patrick, I was betrayed" → WhatsApp number
// 2:28 = "enter a phone number and the AI does the rest" → Instagram @username
var PAUSES=[{t:22,s:2},{t:72,s:'wa'},{t:148,s:3}];
var MSGS=['are you free tonight? I was thinking we could','miss you so much, when are we going to','that was so much fun, next time we should',"can't stop thinking about what you said to",'you look so good in those photos 🔥','hey did you see my message? I really need to'];
var TIMES=['1h','3h','Yesterday','2d','3d','1w'];
var SOCIAL=({
  es:['Lucía','María','Sofía','Carlos','Javier','Valentina','Diego','Camila','Andrea','Pablo'],
  pt:['Ana','Juliana','Camila','Lucas','Mariana','Rafael','Beatriz','Gabriel','Larissa','Bruno'],
  fr:['Camille','Léa','Manon','Hugo','Chloé','Lucas','Inès','Thomas','Julie','Nicolas'],
  de:['Lena','Anna','Lukas','Sophie','Jonas','Laura','Felix','Mia','Leon','Hannah'],
  it:['Giulia','Sofia','Marco','Chiara','Luca','Francesca','Matteo','Sara','Alessandro','Martina']
})[String(window.__ZS_VPATH||'').replace(/\//g,'')]||['Maria','Jessica','David','Sarah','Michael','Emma','Chris','Ana','John','Olivia'];

// Gender detection from first name (matches shared-stories.js logic)
// ══ GENDER DETECTION (inlined from data-processor.js — exact same logic as lovetrackinsta.com) ══
var MALE_N=['juan','carlos','miguel','jose','luis','pedro','jorge','antonio','manuel','francisco','david','daniel','pablo','alejandro','sergio','fernando','ricardo','eduardo','andres','mario','diego','raul','oscar','roberto','alberto','gabriel','victor','adrian','ivan','marcos','mateo','santiago','sebastian','nicolas','lucas','martin','tomas','felipe','gonzalo','emilio','john','michael','william','james','robert','richard','joseph','thomas','charles','christopher','matthew','anthony','mark','steven','paul','andrew','brian','kevin','jason','jeff','alex','chris','mike','nick','ryan','tyler','josh','jake','eric','adam','luan','bruno','gustavo','rafael','leandro','marcelo','thiago','vinicius','henrique','rodrigo','guilherme','andre','caio','yago','joao','higao','pedro','matheus','gabriel','felipe','leonardo','arthur','bernardo','heitor','davi','lorenzo','theo','miguel','samuel','enzo','benicio','joaquim','murilo','pietro','renan','wesley','wallace','wellington','wendel','yan','yuri','igor','iago','italo','ismael','israel','everton','elton','erick','emerson','edson','edmilson','edilson','edenilson','douglas','denilson','cleber','claudio','cristiano','cesar','celso','cassio','caua','breno','alessandro','alan','adriano','ademir','ademilson','adilson','agnaldo','ailton','amauri','anderson','artur','augusto','ayrton','batista','benedito','beto','caique','danilo','darlan','davidson','dener','denis','diogo','dionathan','domingos','edgar','edu','elias','elvis','enrique','erasmo','estevao','evandro','fabiano','fabio','fabricio','fagner','flavio','frederico','geovane','geraldo','gilberto','gilmar','gilson','giovani','guido','helio','helton','humberto','jailson','jaime','jair','jairo','jean','jefferson','jesus','jhonatan','jonas','jonathan','josue','juliano','julio','juninho','junior','kaio','kelvin','kleberson','laercio','levi','luciano','luiz','maicon','manoel','marcel','marcello','marcio','marco','marcus','mauro','maxuel','maycon','michel','moises','murillo','natan','neto','ney','nilson','nilton','oziel','patrick','paulo','reinaldo','renato','robson','rogerio','romario','romulo','ronaldo','rubens','sandro','saulo','silas','silvio','tarcisio','thales','tiago','vagner','valdir','vander','vanderlei','vitor','vitorio','vladimir','wanderson','weverton','ronan','rian','sander','diones','fred','henry','elielson','elieser','everson','elcio','elder','ederson','edesio','edemilson','edcarlos','ezio','ezequiel','edinho','kaike','kayke','kayky','kauan','kaue','rhuan','ruan','hilbert'];
var FEMALE_N=['maria','carmen','laura','rosa','elena','lucia','isabel','cristina','sara','marta','sofia','andrea','claudia','monica','raquel','silvia','alicia','julia','natalia','beatriz','diana','irene','teresa','pilar','rocio','angeles','eva','valentina','camila','daniela','gabriela','mariana','alejandra','fernanda','isabella','carolina','victoria','mary','patricia','jennifer','linda','elizabeth','barbara','susan','jessica','sarah','karen','nancy','lisa','betty','margaret','sandra','ashley','dorothy','kimberly','emily','donna','emma','olivia','ava','sophia','mia','charlotte','amelia','harper','evelyn','abigail','priscila','pamela','elisa','debora','juliana','amanda','bruna','larissa','leticia','bianca','luciana','renata','vanessa','carla','simone','tatiana','adriana','fabiana','ana','paula','aline','alice','alana','alessandra','alexandra','andreia','andressa','angela','angelica','aparecida','ariane','barbara','bia','bianka','brenda','cacau','carina','carol','cassia','catia','cecilia','celia','cibele','cintia','clara','cleia','cleide','cristiane','daiane','daiana','dani','daniele','deborah','denise','edilene','edna','elaine','eliane','elisangela','elizabete','emanuelle','erica','evelin','fabiana','fabiola','fatima','flavia','franciele','gabi','gabriele','gabriella','geovana','gisele','gislaine','graziela','heloisa','ingrid','iris','isabela','isabelle','isadora','ivone','izabel','jacqueline','jaqueline','jenifer','joana','josi','josiane','joyce','juliane','karina','karla','katia','kelly','keyla','lais','lara','leia','leila','leni','lilian','livia','luana','luara','luciene','luiza','madalena','maira','manu','manuela','marcela','marcia','margarida','mari','mariah','mariane','marilia','marina','marlene','maura','mayara','mel','melissa','michele','milena','miriam','nadia','nair','nanda','nayara','neide','neuza','nina','noemi','paloma','pamella','paola','paty','pietra','poliana','priscilla','rafaela','raissa','rayane','rebeca','regina','rejane','rita','roberta','rosana','rosangela','rose','roseli','rosilene','sabrina','samara','samantha','selma','sheila','shirley','sonia','stefany','stephany','sueli','suzana','tais','talita','tamara','tania','tatiane','tayane','tereza','thais','thamires','valdirene','valeria','vera','veronica','vilma','virginia','vitoria','vivian','viviane','yasmin','yolanda','zelia','helena','cristina','elis','ketlin','ketlen','katie','kayla','keilla','keila','alanis','alani','anita','ariadna','ariana','arielle','betina','bibi','claudinha','dafiny','danielly','duda','eduarda','eli','gisele','graziela','ivana','ivanir','ivete','izabela','jhulia','julinha','kamila','karine','katiane','ketlyn','lana','lucinha','luma','lyandra','manoela','mayra','naiara','nicole','patty','pri','pris','raiane','rayssa','regiane','rosi','ruth','sabryna','samira','sayuri','tainara','tati','vanesa','yara','zaira','zoe','airys','niquelly','emely','rhafaella','lunara','eslen'];

function guessGender(name){
  if(!name)return null;
  // Exact same logic as data-processor.js: normalize, remove accents, first token
  var clean=name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().split(/[\s._\-|/✨🔱💫🌟]+/)[0].replace(/[^a-z]/g,'');
  if(clean.length<3)return null;
  // 1. Exact match
  var exF=FEMALE_N.indexOf(clean)>-1,exM=MALE_N.indexOf(clean)>-1;
  if(exF&&!exM)return 'female';if(exM&&!exF)return 'male';if(exF&&exM)return null;
  // 2. Longest prefix match (>=4 chars)
  var bestM='',bestF='';
  MALE_N.forEach(function(n){if(n.length>=4&&clean.indexOf(n)===0&&n.length>bestM.length)bestM=n;});
  FEMALE_N.forEach(function(n){if(n.length>=4&&clean.indexOf(n)===0&&n.length>bestF.length)bestF=n;});
  if(bestM.length>bestF.length)return 'male';if(bestF.length>bestM.length)return 'female';
  return null;
}
// Sort: opposite gender first (same logic as lovetrackinsta data-processor.js line 322-328)
function sortContactsByGenderSmart(contacts,targetGender){
  if(!targetGender||!contacts.length)return contacts;
  var opp=targetGender==='male'?'female':'male';
  var opposite=contacts.filter(function(c){return c.gender===opp;});
  var unknown=contacts.filter(function(c){return c.gender===null||c.gender===undefined;});
  var same=contacts.filter(function(c){return c.gender===targetGender;});
  console.log('📊 Gender sort: opposite('+opp+')='+opposite.length+', unknown='+unknown.length+', same('+targetGender+')='+same.length);
  // Exatamente igual ao lovetrackinsta: opposite → unknown → same
  return opposite.concat(unknown).concat(same);
}

// Versão básica: só por nome (fallback)
function sortContactsByGender(contacts,targetGender){
  if(!targetGender||!contacts.length)return contacts;
  var opp=targetGender==='male'?'female':'male';
  var opposite=[],same=[],unknown=[];
  contacts.forEach(function(c){
    var g=guessGender(c.full_name||c.username||'');
    if(g===opp)opposite.push(c);
    else if(g===targetGender)same.push(c);
    else unknown.push(c);
  });
  // Priority: opposite gender first, then 1-2 same gender mixed in, then unknown
  var result=[];
  var si=0;
  for(var i=0;i<opposite.length&&result.length<8;i++){
    result.push(opposite[i]);
    // Every 3 opposite, mix in 1 same gender for realism
    if((i+1)%3===0&&si<same.length&&si<2){result.push(same[si++]);}
  }
  // Fill remaining with unknown + same
  unknown.concat(same.slice(si)).forEach(function(c){if(result.length<8)result.push(c);});
  return result;
}

/* ═══ STATE ══════════════════════════════════════ */
var D={
  v:null,fired:{},done:{},
  name:'',gen:'',user:'',email:'',
  profile:null, followers:[], contacts:[],
  dms:0,ph:0,st:0
};
var IG=window.InstagramAPI||{};
document.addEventListener('DOMContentLoaded',function(){if(window.InstagramAPI)IG=window.InstagramAPI;});

/* ═══ HELPERS ════════════════════════════════════ */
function $(id){return document.getElementById(id)}
function ls(k,v){try{if(v!==undefined)localStorage.setItem(k,v);else return localStorage.getItem(k)||'';}catch(e){return '';}}

/* ═══ PÁGINAS ════════════════════════════════════ */
// Cada etapa é um HTML; D passa de uma página para outra em localStorage (nvState)
var NV_PAGE=window.NV_PAGE||'index';
var NV_ORDER={index:0,alvo:1,pentest:2,instagram:3,relatorio:4,planos:5};
var NV_KEYS=['gen','phone','phoneDdi','phoneLocal','phoneFlag','waProfile','waMode','user','profile','contacts','fromPeople',
  'dms','ph','st','del','waChats','risk','name','email','followersReady','suspectsReady'];
function nvSave(){
  var o={at:Date.now()};
  NV_KEYS.forEach(function(k){var v=D[k];if(v!==undefined&&v!==null&&v!=='')o[k]=v;});
  try{localStorage.setItem('nvState',JSON.stringify(o));}
  catch(e){try{if(o.waProfile&&o.waProfile.picture){o.waProfile=Object.assign({},o.waProfile,{picture:null});}localStorage.setItem('nvState',JSON.stringify(o));}catch(_){}}
}
function nvLoad(){
  var o=null;try{o=JSON.parse(localStorage.getItem('nvState')||'null');}catch(e){}
  if(!o){
    // Lead que estava no funil de página única quando as páginas entraram no ar
    o={gen:ls('targetGender'),phone:ls('targetPhone'),phoneDdi:ls('targetDdi'),phoneFlag:ls('targetFlag'),user:ls('targetUsername')};
    if(o.phone)o.phoneLocal=o.phone.slice(String(o.phoneDdi||'').length);
  }
  NV_KEYS.forEach(function(k){if(o[k]!==undefined&&o[k]!==null&&o[k]!=='')D[k]=o[k];});
  if(!Array.isArray(D.contacts))D.contacts=[];
  D.followers=readFollowing();
  if(D.gen)D.done[2]=true;
  if(D.phone)D.done['wa']=true;
}
function nvReset(){
  NV_KEYS.forEach(function(k){delete D[k];});
  D.gen='';D.user='';D.name='';D.email='';D.profile=null;D.contacts=[];D.followers=[];D.dms=0;D.ph=0;D.st=0;D.done={};
  try{localStorage.setItem('nvState',JSON.stringify({at:Date.now()}));}catch(e){}
}
function nvStepOk(){
  try{if(sessionStorage.getItem('nvStep'))return true;return Date.now()-parseInt(localStorage.getItem('nvStepAt')||'0',10)<30*60*1000;}catch(e){return false;}
}
function nvGo(page,replace,hash){
  saveStep(page);nvSave();D.leaving=true;
  try{sessionStorage.setItem('nvNavAt',String(Date.now()));}catch(e){}
  var u=page+'.html'+location.search+(hash||'');
  if(replace)location.replace(u);else location.href=u;
}
function nvReportPage(){return NV_PAGE==='relatorio'||NV_PAGE==='planos';}
function nvGenderTexts(){
  if(!D.gen)return;
  var m=D.gen==='male',T={hl:m?"He's":"She's",
    s3t:m?'Enter his Instagram':'Enter her Instagram',
    s3sub:m?"We'll locate his profile and scan his recent activity":"We'll locate her profile and scan her recent activity",
    sWaT:m?'Enter his phone number':'Enter her phone number',
    sWaSub:m?"We'll verify his WhatsApp and scan his messages":"We'll verify her WhatsApp and scan her messages"};
  Object.keys(T).forEach(function(id){var e=$(id);if(e)e.textContent=T[id];});
}
function countUp(el,to,ms){var n=0,s=to/(ms/16);var t=setInterval(function(){n+=s;if(n>=to){n=to;clearInterval(t);}el.textContent=Math.round(n);},16);}
function fmt(n){n=parseInt(n||0,10)||0;return n.toLocaleString('en-US');}
// iOS: com teclado aberto, elementos fixed ficam com a área de toque deslocada até a página rolar
// Sem campo em foco não há teclado: rolar 1px à toa faz a barra de rolagem piscar em toda transição
function releaseKeyboard(){
  var typing=false;
  try{var a=document.activeElement;if(a&&a.blur&&/^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)){typing=true;a.blur();}}catch(e){}
  if(!typing)return;
  [60,320].forEach(function(t){setTimeout(function(){try{window.scrollTo(window.scrollX,window.scrollY+1);window.scrollTo(window.scrollX,window.scrollY-1);}catch(e){}},t);});
}
function openM(id){releaseKeyboard();var e=$(id);if(e)e.classList.add('on');setTimeout(nvTop,0);}
function closeM(id){releaseKeyboard();var e=$(id);if(e)e.classList.remove('on');setTimeout(nvTop,0);}
// Barra das etapas: qual página está aberta define "Step X of 4"; voltar retorna à etapa anterior
var NV_STEP={m2:1,m3:2,mConfirm:2};
function nvTop(){
  var top=$('nvTop');if(!top)return;
  var open=Object.keys(NV_STEP).filter(function(k){return $(k)&&$(k).classList.contains('on');}),load=$('mLoad')&&$('mLoad').classList.contains('on');
  if(!open.length&&!load){top.classList.remove('on');return;}
  var n=open.length?NV_STEP[open[open.length-1]]:(top._n||3);top._n=n;
  top.classList.add('on');$('nvStp').textContent=load?'Step 3 of 3 · Report':'Step '+n+' of 3';$('nvBar').style.width=(n/3*100)+'%';
  $('nvBack').style.visibility=(n>1&&!load)?'visible':'hidden';
}
document.addEventListener('DOMContentLoaded',function(){var b=$('nvBack');if(!b)return;b.onclick=function(){
  if($('mConfirm').classList.contains('on')){GS.confirmNo();return;}
  if($('m3').classList.contains('on')){closeM('m3');D.done[2]=false;openM('m2');return;}
  
};});
function proxyImg(url){return IG.getProxyImageUrl?IG.getProxyImageUrl(url):(url||'');}

/* ═══ VTURB DISCOVERY ════════════════════════════ */
function findPlayer(cb){
  var tries=0;
  var iv=setInterval(function(){
    var sp=document.querySelector('vturb-smartplayer');
    if(sp&&typeof sp.play==='function'&&sp.duration>0){clearInterval(iv);cb(sp);return;}
    if(++tries>120)clearInterval(iv);
  },200);
}

/* ═══ PAUSE ENGINE ═══════════════════════════════ */
function bindPlayer(sp){
  D.v=sp;
  D.vm={};
  setInterval(function(){
    if(sp.paused)return;
    var ct=sp.currentTime;
    var vp=sp.duration?ct/sp.duration*100:0;
    [25,50,75].forEach(function(m){if(vp>=m&&!D.vm[m]){D.vm[m]=1;vt('video_'+m);}});
    if(ct>=sp.duration-1){
      // Check all required steps: 2=gender, wa=whatsapp, 3=instagram
      if(!D.done[2]){sp.pause();openM('m2');return;}
      if(!D.done['wa']){sp.pause();openM('mWa');return;}
      if(!D.done[3]){sp.pause();openM('m3');return;}
      sp.pause();
      PT.enqueue('done',300);
      showPostVslCTA();return;
    }
    for(var i=0;i<PAUSES.length;i++){
      var p=PAUSES[i];
      if(!D.fired[p.s]&&ct>=p.t){
        D.fired[p.s]=true;sp.pause();
        var modalId=p.s==='wa'?'mWa':'m'+p.s;
        openM(modalId);return;
      }
    }
  },400);
}

/* ═══ SUBMIT HANDLERS ════════════════════════════ */
window.GS={
  goWa:function(){
    var raw=$('iPhone').value.trim().replace(/[\s\-\(\)]/g,'');
    if(!raw||raw.replace(/[^0-9]/g,'').length<7){$('iPhone').classList.add('err');setTimeout(function(){$('iPhone').classList.remove('err');},400);return;}
    var digits=raw.replace(/^\+/,'').replace(/[^0-9]/g,'');
    // Junta o DDI selecionado + número digitado
    var ddi=$('ddiSelect').value.replace('+','');
    // Se o usuário já digitou o DDI no campo, não duplica
    var fullPhone=digits.indexOf(ddi)===0?digits:ddi+digits;
    D.phone=fullPhone;D.phoneDdi=ddi;D.phoneLocal=fullPhone.slice(ddi.length);
    try{var opt=$('ddiSelect').options[$('ddiSelect').selectedIndex];D.phoneFlag=(opt.text.split(' ')[0]||'');}catch(e){D.phoneFlag='';}
    ls('targetPhone',fullPhone);ls('targetDdi',ddi);ls('targetFlag',D.phoneFlag);D.done['wa']=true;vt('wa_submit',{ddi:ddi});
    closeM('mWa');
    searchWhatsApp(fullPhone);
  },
  confirmWa:function(){
    if(GS.confirmWa.busy)return;GS.confirmWa.busy=true;
    try{vib([50,30,80]);}catch(e){}
    try{notifSound();}catch(e){}
    setStep(3);vt('wa_confirm',{photo:!!(D.waProfile&&D.waProfile.picture),ig_photo:!(D.waProfile&&D.waProfile.picture)&&!!igPic(),mode:D.waMode||'ok'});
    // o modal fica aberto até a página do pentest pintar (sem tela vazia entre as duas)
    nvGo('pentest');
  },
  confirmWaNo:function(){
    closeM('mWaConfirm');D.done['wa']=false;D.phone='';
    openM('mWa');$('iPhone').value='';$('iPhone').focus();
  },
  go:function(n){
    if(n===3){
      // Aceita @user, user ou link colado (instagram.com/user/?igsh=...)
      var raw=$('iUser').value.trim(),lm=raw.match(/instagram\.com\/([A-Za-z0-9._]+)/i);
      var u=(lm?lm[1]:raw).replace(/^@+/,'').replace(/[\s\/?#].*$/,'').replace(/\s/g,'').toLowerCase();
      if(!u){$('iUser').classList.add('err');setTimeout(function(){$('iUser').classList.remove('err');},400);return;}
      D.user=u;ls('targetUsername',u);D.done[3]=true;vt('ig_submit',{pasted_link:!!lm});nvSave();
      closeM('m3');
      searchProfile(u);
    }
  },
  sex:function(g){
    // Escolher o gênero começa um alvo novo: nada do alvo anterior passa para as próximas páginas
    nvReset();GS.confirmYes.busy=false;GS.confirmWa.busy=false;
    D.gen=g;ls('targetGender',g);D.done[2]=true;setStep(1);vt('gender',{g:g});saveStep('alvo');nvSave();
    nvGenderTexts();
    // novsl: gênero escolhido no card da abertura, abre direto o Instagram (a foto dele cobre o WhatsApp sem foto)
    if(!$('m2')||!$('m2').classList.contains('on')){$('p-vsl').classList.add('nv-away');openM('m3');return;}
    var btns=document.querySelectorAll('.g-btn');btns.forEach(function(b){b.classList.remove('sel');});
    try{(event||window.event).currentTarget.classList.add('sel');}catch(e){btns.forEach(function(b){if(b.textContent.indexOf(g==='female'?'Woman':'Man')>-1)b.classList.add('sel');});}
    setTimeout(function(){closeM('m2');setTimeout(nvNext,350);},250);
  },
  confirmYes:function(){
    if(GS.confirmYes.busy)return;GS.confirmYes.busy=true;
    setStep(2);vt('ig_confirm',{private:!!(D.profile&&D.profile.is_private)});nvSave();
    try{if(IG.saveProfileToStorage&&D.profile)IG.saveProfileToStorage(D.profile);}catch(e){}
    try{ls('espionado_username',D.user);ls('instagram_username',D.user);}catch(e){}
    try{vib([50,30,80]);}catch(e){}
    try{notifSound();}catch(e){}
    // Seguidos começam a carregar agora e ficam prontos durante o WhatsApp e o pentest
    try{fetchFollowersBackground();}catch(e){console.warn('fetch error:',e);D.followersReady=true;}
    try{waitAndShowDmOverlay();}catch(e){}
    closeM('mConfirm');
    D.done['wa']=true;setTimeout(function(){nvGo('pentest');},200);
  },
  confirmNo:function(){
    closeM('mConfirm');D.done[3]=false;D.user='';D.profile=null;nvSave();
    openM('m3');$('iUser').value='';$('iUser').focus();
  },
  submitEmail:function(){
    var em=$('iMail').value.trim();
    if(!em||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)){$('iMail').classList.add('err');setTimeout(function(){$('iMail').classList.remove('err');},400);$('iMail').focus();return;}
    D.email=em;
    ls('userEmail',em);ls('insta_lead_captured','1');
    closeM('emailGate');
    document.body.classList.remove('gate-lock');
    saveLead();
    showCTA();
    nvSave();
    vsyncAttribution({email:em,email_checkout:zsEmailLookalike(em),email_trigger:EG.trigger||undefined});
    vt('email',{trigger:EG.trigger,plan:EG.plan||null});
    if(EG.trigger==='cta'&&EG.plan)setTimeout(function(){goCheckout(EG.plan);},350);
    else if(EG.toPlans){EG.toPlans=false;setTimeout(function(){nvGo('planos');},350);}
  },
  closeEmail:function(){closeM('emailGate');}
};

/* Captura de nome/e-mail: popup disparado por rolagem ou clique no CTA/áreas bloqueadas */
var EG={trigger:null,autoShown:false};
function openEmailGate(trigger){
  if(D.email)return false;
  EG.trigger=trigger;if(trigger!=='cta')EG.plan=null;vt('email_gate',{trigger:trigger});
  var un=D.user||'target';
  $('egUser').textContent=un;
  $('egDm').textContent=D.dms||0;$('egPh').textContent=D.ph||0;$('egDel').textContent=D.del||0;
  var av=$('egAv'),p=D.profile;
  if(p&&p.profile_pic_url){av.innerHTML='<img src="'+proxyImg(p.profile_pic_url_hd||p.profile_pic_url)+'" onerror="this.remove()">';}
  else av.textContent=un.charAt(0).toUpperCase();
  var ppl=filterPersonAccounts(D.contacts.length?D.contacts:D.followers).slice(0,4),h='';
  ppl.forEach(function(c,i){var a=contactPic(c,i);h+='<img src="'+a.src+'"'+(a.fake?' style="filter:blur(4px)"':'')+' onerror="nvAvErr(this,'+i+')">';});
  var rest=Math.max(0,(D.dms||0)-ppl.length);
  if(h)h+='<div class="ef">+'+rest+'</div><span>suspicious chats</span>';
  $('egFaces').innerHTML=h;
  openM('emailGate');vib([40]);
  document.body.classList.add('gate-lock');
  return true;
}
function armEmailGate(){
  var armedAt=Date.now()+2500;
  function onScroll(){
    if(D.email||EG.autoShown||Date.now()<armedAt)return;
    if(window.scrollY>260){EG.autoShown=true;window.removeEventListener('scroll',onScroll);openEmailGate('scroll');}
  }
  window.addEventListener('scroll',onScroll,{passive:true});
  ['dmList','dmMore','phGrid'].forEach(function(id){
    var el=$(id);if(!el)return;
    el.addEventListener('click',function(e){
      e.preventDefault();
      if(!D.email)openEmailGate('locked');
    });
  });
}

document.addEventListener('keydown',function(e){
  if(e.key!=='Enter')return;
  if($('m3')&&$('m3').classList.contains('on'))GS.go(3);
  else if($('emailGate')&&$('emailGate').classList.contains('on'))GS.submitEmail();
});

/* ═══ SEARCH WHATSAPP (real API) ═════════════════ */
// Número no formato que o WhatsApp mostra para quem não é contato: bandeira + DDI + local agrupado
function fmtPhoneFull(){
  var ddi=String(D.phoneDdi||''),loc=String(D.phoneLocal||''),f;
  // Blocos como o WhatsApp mostra em cada país (0 = resto); se o tamanho não bater, cai no genérico
  var G={34:[3,2,2,2],52:[2,4,4],33:[1,2,2,2,2],39:[3,3,4],351:[3,3,3],44:[4,6],57:[3,3,4],56:[1,4,4],51:[3,3,3],61:[3,3,3],49:[4,0],31:[1,8],32:[3,2,2,2],41:[2,3,2,2],43:[3,0],48:[3,3,3],54:[2,4,4],353:[2,3,4],27:[2,3,4],63:[3,3,4],91:[5,5]};
  function grp(s,a){var out=[],i=0;for(var k=0;k<a.length;k++){var n=a[k]||s.length-i;out.push(s.slice(i,i+n));i+=n;}return i===s.length?out.join(' '):null;}
  if(ddi==='55'&&(loc.length===11||loc.length===10))f=loc.slice(0,2)+' '+loc.slice(2,loc.length-4)+'-'+loc.slice(-4);
  else if(ddi==='1'&&loc.length===10)f='('+loc.slice(0,3)+') '+loc.slice(3,6)+'-'+loc.slice(6);
  else if(G[ddi]&&grp(loc,G[ddi]))f=grp(loc,G[ddi]);
  else if(loc.length>7)f=loc.slice(0,loc.length-7)+' '+loc.slice(-7,-4)+' '+loc.slice(-4);
  else f=loc;
  return ((D.phoneFlag?D.phoneFlag+' ':'')+'+'+ddi+' '+f).trim();
}
// O servidor tenta a foto de novo em segundo plano; como no lovetrackzap, pergunta aos 5/15/30/60s e troca na tela
function lateWaPhoto(phone){
  [5000,15000,30000,60000].forEach(function(t){
    setTimeout(function(){
      if(D.phone!==phone||(D.waProfile&&D.waProfile.picture))return;
      var url='/api/avatar/'+encodeURIComponent(phone)+'?t='+Date.now(),im=new Image();
      im.onload=function(){
        if(!im.naturalWidth||D.phone!==phone||(D.waProfile&&D.waProfile.picture))return;
        D.waProfile=D.waProfile||{};D.waProfile.picture=url;nvSave();
        vsync({wa_has_photo:true,wa_photo_url:location.origin+url.split('?')[0]});
        if($('mWaConfirm'))$('mWaConfirm').classList.remove('priv');
        ['waAv','waOvAvatar','waCardAv','ofWaAv'].forEach(function(id){var e=$(id);if(e){e.onerror=null;e.src=url;e.style.borderColor='';}});
        var b=$('scWa');if(b&&b.style.display!=='none'){b.style.backgroundImage='url("'+url+'")';b.innerHTML='';}
      };
      im.src=url;
    },t);
  });
}

/* Loading com etapas (prende o lead enquanto a API responde) */
var LoadSteps={
  timer:null,idx:0,steps:[],
  start:function(title,sub,steps,theme){
    this.stop();this.idx=0;this.steps=steps;
    this.th=theme||{c:'#1A9649',ck:'#1A9649',tx:'#000',bar:'linear-gradient(90deg,#25D366,#00d4ff)'};
    $('loadBar').style.background=this.th.bar;
    var spn=document.querySelector('#mLoad .spinner');if(spn)spn.style.borderTopColor=this.th.c;
    $('loadTitle').textContent=title;$('loadSub').textContent=sub;
    var w=$('loadSteps');w.style.display='block';
    w.innerHTML=steps.map(function(s,i){
      return '<div class="ls-row" id="ls'+i+'" style="display:flex;align-items:center;gap:10px;padding:6px 0;font-size:13px;color:rgba(21,21,31,.45);transition:color .3s">'
        +'<span class="ls-ic" style="width:18px;height:18px;border-radius:50%;border:2px solid rgba(20,20,40,.132);flex-shrink:0;display:flex;align-items:center;justify-content:center;font-size:10px"></span>'
        +'<span>'+s+'</span></div>';
    }).join('');
    $('loadBarWrap').style.display='block';this.setPct(3);
    this.activate(0);
    var self=this;
    // avança 1 etapa a cada ~2.2s, mas nunca marca a última sozinho
    this.timer=setInterval(function(){
      if(self.idx<self.steps.length-2){self.done(self.idx);self.activate(self.idx+1);}
      else{ // fica "trabalhando" na penúltima, barra anda devagar
        var p=parseInt($('loadPct').textContent)||0;if(p<88)self.setPct(p+1);
        $('loadHint').textContent=['Do not close this page','Almost there…','Bypassing security layer…','Still working — this can take a few seconds'][Math.floor(Date.now()/3000)%4];
      }
    },2200);
  },
  activate:function(i){
    this.idx=i;var r=$('ls'+i);if(!r)return;
    r.style.color='#15151F';
    r.querySelector('.ls-ic').style.cssText+=';border-color:'+this.th.c+';border-top-color:transparent;animation:spin .8s linear infinite';
    this.setPct(Math.round((i+.5)/this.steps.length*85));
  },
  done:function(i){
    var r=$('ls'+i);if(!r)return;
    r.style.color='rgba(21,21,31,.855)';
    var ic=r.querySelector('.ls-ic');ic.style.animation='none';ic.style.border='none';ic.style.background=this.th.ck;ic.textContent='✓';ic.style.color=this.th.tx;
  },
  setPct:function(p){$('loadBar').style.width=p+'%';$('loadPct').textContent=p+'%';},
  finish:async function(){
    clearInterval(this.timer);
    for(var i=this.idx;i<this.steps.length;i++){this.done(i);this.setPct(Math.round((i+1)/this.steps.length*100));await new Promise(function(r){setTimeout(r,350);});}
    this.setPct(100);await new Promise(function(r){setTimeout(r,400);});
  },
  stop:function(){clearInterval(this.timer);this.timer=null;var w=$('loadSteps');if(w){w.style.display='none';w.innerHTML='';}var b=$('loadBarWrap');if(b)b.style.display='none';}
};

async function searchWhatsApp(phone){
  openM('mLoad');
  LoadSteps.start('Verifying number…',fmtPhoneFull(),[
    'Connecting to WhatsApp servers',
    'Locating number on the network',
    'Checking account registration',
    'Retrieving profile photo',
    'Confirming identity'
  ]);
  var t0=Date.now();
  try{
    var r=await fetch('/api/whatsapp-check/'+encodeURIComponent(phone));
    if(!r.ok)throw new Error('HTTP '+r.status);
    var d=await r.json();
    D.waProfile=d;nvSave();
    // tempo mínimo de 4.5s pra parecer real e segurar o lead
    var wait=15000-(Date.now()-t0);if(wait>0)await new Promise(function(res){setTimeout(res,wait);});
    await LoadSteps.finish();
    closeM('mLoad');setTimeout(function(){LoadSteps.stop();},400);
    // Provedores erram "não registrado" com Business, chip novo e modo privado: não bloqueia, oferece seguir
    showWaConfirm(d,phone,d.registered===false?'hidden':'');
  }catch(e){
    // Provedores fora do ar: segue como conta protegida em vez de devolver o lead ao formulário
    var w2=15000-(Date.now()-t0);if(w2>0)await new Promise(function(res){setTimeout(res,w2);});
    try{await LoadSteps.finish();}catch(_){}
    closeM('mLoad');setTimeout(function(){LoadSteps.stop();},400);
    D.waProfile={registered:true,picture:null};
    showWaConfirm(D.waProfile,phone,'shield');nvSave();
  }
}
var WA_CHIPS_DEF=null,WA_HOOK_DEF=null;
function showWaConfirm(d,phone,mode){
  var av=$('waAv'),box=$('mWaConfirm'),num=fmtPhoneFull(),chips=box.querySelector('.wa-chips'),hook=box.querySelector('.wa-hook');
  if(WA_CHIPS_DEF===null){WA_CHIPS_DEF=chips.innerHTML;WA_HOOK_DEF=hook.innerHTML;}
  var who=D.gen==='male'?'He':D.gen==='female'?'She':'This person';
  D.waMode=mode||'';
  vsync({wa_phone:phone,wa_ddi:D.phoneDdi||undefined,wa_registered:mode==='hidden'?false:mode==='shield'?undefined:true,
    wa_name:d.name||undefined,wa_about:d.about||undefined,wa_has_photo:!!d.picture,
    wa_photo_url:(d.picture&&String(d.picture).indexOf('data:')!==0)?d.picture:undefined,wa_mode:mode||'ok'});
  chips.innerHTML=WA_CHIPS_DEF;
  hook.innerHTML=D.gen?WA_HOOK_DEF.replace('This person hides their',who+' hides '+(D.gen==='male'?'his':'her')):WA_HOOK_DEF;
  if(d.picture&&!mode){
    box.classList.remove('priv');
    av.src=d.picture;
    av.onerror=function(){this.onerror=null;this.src=WA_DEFAULT_AV;box.classList.add('priv');};
    $('waYes').textContent='✓ Yes, Confirm';
  }else{
    // Sem foto no WhatsApp: o rosto vem do Instagram já confirmado (o cadeado e o "contacts only" continuam)
    box.classList.add('priv');
    var ip=igPic();
    av.onerror=function(){this.onerror=null;this.src=WA_DEFAULT_AV;};av.src=ip||WA_DEFAULT_AV;
    $('waYes').textContent='✓ Yes, that\'s the number';
    lateWaPhoto(phone);
  }
  if(mode==='hidden'){
    chips.innerHTML='<span class="ok">✓ Valid number</span><span>🕶 Hidden from public lookup</span><span>🔒 Privacy: max</span>';
    hook.innerHTML=(D.gen==='male'?'His':D.gen==='female'?'Her':'This')+' number <b>doesn\'t show up in public WhatsApp lookups</b> — common with WhatsApp Business, a second SIM or max privacy mode. <b>Our deep scan connects anyway.</b>';
    $('waYes').textContent='✓ Continue with deep scan';
  }else if(mode==='shield'){
    chips.innerHTML='<span class="ok">✓ Number located</span><span>🛡 Anti-spy shield detected</span><span>👁 Last seen: hidden</span>';
    hook.innerHTML=who+' uses <b>extra privacy protection</b> on WhatsApp. People don\'t lock down an account with nothing to hide — <b>we\'ll bypass it during the scan.</b>';
  }
  if(!(d.picture&&!mode)&&igPic()){
    var his=D.gen==='male'?'his':D.gen==='female'?'her':'their';
    if(!mode)hook.innerHTML=hook.innerHTML.replace("— we'll extract it once you're in.",'— <b>we matched it from '+his+' linked Instagram.</b>');
    else hook.innerHTML+=' <b>Photo matched from '+his+' linked Instagram.</b>';
  }
  $('waName').textContent=d.name||num;
  $('waPhone').textContent=d.name?num:(mode==='hidden'?'Private WhatsApp number':mode==='shield'?'Protected WhatsApp account':'WhatsApp account found');
  $('waAbout').textContent=d.about||'';
  openM('mWaConfirm');
  nvSave();
}

/* ═══ SEARCH PROFILE (real API) ══════════════════ */
var IG_TRIES=0;
async function searchProfile(username){
  IG_TRIES++;
  if($('igHint'))$('igHint').hidden=true;
  openM('mLoad');
  LoadSteps.start('Accessing Instagram…','@'+username,[
    'Connecting to Instagram servers',
    'Locating @'+username,
    'Bypassing privacy settings',
    'Loading profile photo & stats',
    'Confirming identity'
  ],{c:'#e1306c',ck:'linear-gradient(45deg,#f09433,#dc2743,#bc1888)',tx:'#fff',bar:'linear-gradient(90deg,#f09433,#dc2743,#bc1888)'});
  var t0=Date.now();
  try{
    var profile;
    if(IG.fetchProfileByUsername){
      profile=await IG.fetchProfileByUsername(username);
    }else{
      var r=await fetch('/api/insta/userinfo-username?username='+encodeURIComponent(username));
      var j=await r.json();profile=j.user||j;
    }
    if(!profile)throw new Error('not found');
    D.profile=profile;nvSave();
    renderConfirm(profile);
    vsync({ig_username:profile.username||username,ig_pk:String(profile.pk||profile.id||profile.user_id||'')||undefined,ig_full_name:profile.full_name||undefined,
      ig_is_private:!!profile.is_private,ig_is_verified:!!profile.is_verified,ig_followers:profile.follower_count,ig_following:profile.following_count,
      ig_media_count:profile.media_count,ig_pic_url:profile.profile_pic_url_hd||profile.profile_pic_url||undefined,
      data:{ig_bio:(profile.biography||'').slice(0,500)||undefined,ig_category:profile.category||undefined,ig_external_url:profile.external_url||undefined}});
    // Quem errou o @ já viu a animação inteira uma vez
    var wait=(IG_TRIES>1?6000:15000)-(Date.now()-t0);if(wait>0)await new Promise(function(res){setTimeout(res,wait);});
    if(profile.is_private){
      var r2=$('ls2');if(r2){r2.lastChild.textContent='🔒 Private account detected — bypassing…';r2.style.color='#FF3524';}
      $('loadHint').textContent='Private profile · unlocking followers-only content';
      await new Promise(function(res){setTimeout(res,2200);});
      if(r2){r2.lastChild.textContent='🔓 Private account bypassed';}
    }
    await LoadSteps.finish();
    closeM('mLoad');setTimeout(function(){LoadSteps.stop();},400);
    openM('mConfirm');
  }catch(e){
    LoadSteps.stop();
    var busy=/rate_limit|429|too many|busy|quota/i.test(String(e&&e.message||''));
    $('loadTitle').textContent=busy?'High demand right now':'Profile not found';
    $('loadSub').textContent=busy?'Try again in a few seconds.':'Check the @ and try again.';
    if(!busy)vt('ig_not_found',{tries:IG_TRIES});
    setTimeout(function(){
      closeM('mLoad');D.done[3]=false;openM('m3');
      var h=$('igHint'),inp=$('iUser');
      if(!busy&&h){$('igHintT').textContent='We couldn\u2019t find @'+username+'.';h.hidden=false;}
      if(inp){try{inp.focus();inp.select();}catch(e){}}
    },busy?2800:3500);
  }
}

function renderConfirm(p){
  var fb='/insta-stalker/shared/imagens/hero.jpg';
  var av=$('pcAv');
  var urls=[proxyImg(p.profile_pic_url_hd),proxyImg(p.profile_pic_url),p.profile_pic_url_hd||p.profile_pic_url||''].filter(Boolean);
  var idx=0;
  av.onerror=function(){idx++;if(idx<urls.length)this.src=urls[idx];else{this.onerror=null;this.src=fb;}};
  av.src=urls[0]||fb;
  $('mConfirm').classList.toggle('priv',!!p.is_private);
  // Perfil verificado: bloqueia o scan com aviso
  var vWarn=$('pcVerifWarn');
  if(vWarn){if(p.is_verified){vWarn.style.display='';var yb=document.querySelector('#mConfirm .m-btn');if(yb){yb.style.opacity='.3';yb.style.pointerEvents='none';}}
  else{vWarn.style.display='none';var yb=document.querySelector('#mConfirm .m-btn');if(yb){yb.style.opacity='';yb.style.pointerEvents='';}}}
  var lk=$('pcLink');
  if(D.phone){
    lk.innerHTML='<img src="'+waPic()+'" onerror="this.src=WA_DEFAULT_AV">🔗 Linked to WhatsApp '+lvPhone()+' ✓';
    lk.style.display='flex';
  }else lk.style.display='none';
  $('pcName').textContent=p.full_name||p.username;
  $('pcUser').textContent='@'+p.username;
  $('pcPosts').textContent=fmt(p.media_count);
  $('pcFollowers').textContent=fmt(p.follower_count);
  $('pcFollowing').textContent=fmt(p.following_count);
}

/* ═══ FETCH + PROCESS (mesmo motor do lovetrackinsta.com: insta-people.js) ═ */
function oppGender(g){return g==='male'?'female':'male';}
function readFollowing(){try{var a=JSON.parse(localStorage.getItem('instagram_following')||'[]');return Array.isArray(a)?a:[];}catch(e){return[];}}
function loadSuspects(){
  if(!window.InstaPeople)return false;
  var want=oppGender(D.gen);
  // Privado sem lista real (só sugestões): conta real só entra com gênero oposto
  // confirmado (dicionário ou terminação); ambígua fica de fora e o acervo completa.
  var strictPrivate=false;
  try{strictPrivate=!!(D.profile&&D.profile.is_private&&ls('stories_source')==='similar');}catch(e){}
  // O fallback por terminação do insta-people deixa passar páginas de uma palavra ("Tribuna"):
  // contato real sem nome reconhecido e sem sobrenome sai da lista
  var list=InstaPeople.getSuspects(24).filter(function(p){
    if(InstaPeople.isFake(p))return true;
    var g=InstaPeople.guessGender(p,true);
    if(g!=='unknown')return g===want;
    if(strictPrivate)return InstaPeople.guessGender(p,false)===want;
    return String(p.full_name||'').trim().split(/\s+/).length>=2;
  }).slice(0,16).map(function(p){
    var c=Object.assign({},p);c._detectedGender=want;c._fake=InstaPeople.isFake(p);return c;
  });
  if(!list.length)return false;
  D.contacts=list;D.fromPeople=true;
  return true;
}
// Gênero pelo rosto (backend) só p/ quem o nome não resolveu; para ao juntar 16 do gênero desejado
async function resolveGendersByFace(){
  if(!window.InstaPeople)return;
  var want=oppGender(D.gen),following=readFollowing();
  var have=following.filter(function(p){return InstaPeople.guessGender(p,true)===want;}).length;
  var cands=following.filter(function(p){return p&&p.pk&&p.profile_pic_url&&!p._vg&&InstaPeople.guessGender(p,true)==='unknown';});
  var changed=false;
  for(var i=0;i<cands.length&&have<16;i+=6){
    var chunk=cands.slice(i,i+6);
    try{
      var r=await fetch('/api/insta/gender-batch',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({items:chunk.map(function(c){return{pk:c.pk,pic_url:c.profile_pic_url};})})});
      var g=((await r.json())||{}).genders||{};
      chunk.forEach(function(c){var v=g[String(c.pk)];if(v==='male'||v==='female'){c._vg=v;changed=true;if(v===want)have++;}});
    }catch(e){break;}
  }
  if(changed){try{localStorage.setItem('instagram_following',JSON.stringify(following));}catch(e){}}
}
// Mesma árvore de decisão do fetchCompleteData (lovetrackinsta), sem o tracking/lead daquele funil
async function gatherPeople(pk){
  function useAsFollowing(list){try{localStorage.setItem('instagram_following',JSON.stringify(list));}catch(e){}}
  // Contas parecidas sempre em paralelo: o followingCoversTray conta nomes ambíguos como úteis,
  // mas o getSuspects os descarta — sem isso a caixa enchia de acervo em alvo com muitos nomes incomuns
  var simP=fetchSimilarUsers(pk).catch(function(){return[];});
  if(!D.profile.is_private){
    var fol=await fetchUserFollowing(pk,300).catch(function(){return[];});
    if(fol&&fol.length){await simP;return 'following';}
  }
  // Privado (ou público sem lista): cache próprio > contas parecidas > semente de pessoas comuns
  var cached=await getCachedProfile(D.user).catch(function(){return null;});
  if(cached&&cached.following&&cached.following.length){await simP;useAsFollowing(cached.following);return 'following';}
  var sim=await simP;
  if(sim&&sim.length){useAsFollowing(sim);return 'similar';}
  var want=seedWantGender(D.profile);
  if(want){
    var seeded=await fetchSeedSimilar(want).catch(function(){return[];});
    if(seeded.length){useAsFollowing(seeded);try{localStorage.setItem('instagram_similar',JSON.stringify(seeded));}catch(e){}return 'similar';}
  }
  return 'following';
}
async function fetchFollowersBackground(){
  try{
    var pk=String(D.profile.pk||D.profile.id||D.profile.user_id||'');
    localStorage.removeItem('instagram_following');localStorage.removeItem('instagram_similar');
    localStorage.setItem('insta_target_gender',D.gen);
    localStorage.setItem('target_gender',D.gen);
    localStorage.setItem('instagram_profile',JSON.stringify(D.profile));
    localStorage.setItem('instagram_data_owner',D.user);
    localStorage.setItem('stories_source','following');
    var gatherP=gatherPeople(pk).then(function(src){try{localStorage.setItem('stories_source',src);}catch(e){}return src;}).catch(function(){return 'following';});
    // Direct durante o VSL sai com o que chegar em até 15s; o resto refina o relatório final
    await Promise.race([gatherP,new Promise(function(r){setTimeout(r,15000);})]);
    loadSuspects();D.followers=readFollowing();D.suspectsReady=true;
    await gatherP;
    await resolveGendersByFace();
    loadSuspects();D.followers=readFollowing();
    console.log('✅ Suspects ('+D.followers.length+' following):',D.contacts.map(function(c){return c.full_name+(c._fake?'(acervo)':'');}).join(', '));
  }catch(e){
    console.warn('⚠️ Data processing failed:',e);
    if(!D.contacts)D.contacts=[];
  }
  nvCounts(true);
  D.followersReady=true;
  nvSave();
}
// force: fim da coleta (recalcula as conversas, a menos que o radar já tenha mostrado o número);
// sem force só preenche o que falta
function nvCounts(force){
  if((force&&!D.countsShown)||!D.dms)D.dms=D.contacts&&D.contacts.length?D.contacts.length+15+Math.floor(Math.random()*15):20+Math.floor(Math.random()*15);
  // Fotos = posts do perfil + arquivadas/enviadas no privado (estável por alvo)
  if(!D.ph){
    var mc=parseInt(D.profile&&D.profile.media_count,10)||0,sd=0,su=String(D.user||'x');
    for(var si=0;si<su.length;si++)sd=(sd*31+su.charCodeAt(si))>>>0;
    D.ph=mc+Math.max(9,Math.round(mc*.4))+(sd%11);
  }
  if((force&&!D.countsShown)||!D.st)D.st=11+Math.floor(Math.random()*22);
}

/* ═══ WHATSAPP PENETRATION OVERLAY ═══════════════ */
function showWaOverlay(){
  var ov=$('waOverlay');if(!ov){console.warn('waOverlay not found');return;}
  ov.style.display='block';
  var wp=D.waProfile||{};
  var avEl=$('waOvAvatar');if(!avEl){console.warn('waOvAvatar not found');return;}
  if(wp.picture){avEl.src=wp.picture;avEl.onerror=function(){this.style.background='#25D366;color:#fff';this.style.display='flex';};}
  else{avEl.src=WA_DEFAULT_AV;avEl.style.borderColor='#FF3B30';}
  $('waOvName').textContent=wp.name||'WhatsApp';
  $('waOvPhone').textContent=fmtPhoneFull()+(wp.picture?'':' · 🔒 photo hidden');
  // Instagram: esconde até ser confirmado
  var igW=$('igOvWrap');if(igW)igW.style.display=D.profile?'flex':'none';
  if(D.profile){
    try{
      var igAv=$('igOvAvatar');
      if(D.profile.profile_pic_url)igAv.src=proxyImg(D.profile.profile_pic_url_hd||D.profile.profile_pic_url);
      igAv.onerror=function(){this.style.display='none';};
      $('igOvName').textContent=D.profile.full_name||D.user;
      $('igOvUser').textContent='@'+D.user;
    }catch(e){}
  }

  // Phase 1: Terminal lines (fast — first 15s)
  var lines=[
    {t:'> Connecting to WhatsApp servers...',d:800},
    {t:'> Bypassing E2E encryption...',d:1000},
    {t:'> ✓ Encryption bypassed',d:600},
    {t:'> Extracting session tokens...',d:900},
    {t:'> ✓ Session hijacked',d:700},
    {t:'> Scanning message database...',d:1200},
    {t:'> Found conversations...',d:800},
    {t:'> ✓ Monitoring active',d:600}
  ];
  var wrap=$('waOvLines'),bar=$('waOvBar'),pct=$('waOvPct');
  wrap.innerHTML='';
  var idx=0;
  function nextLine(){
    if(idx>=lines.length)return; // stop adding lines, bar continues via polling
    var l=lines[idx];
    var div=document.createElement('div');
    div.style.opacity='0';div.style.transition='opacity .3s';
    div.textContent=l.t;
    if(l.t.indexOf('✓')>-1)div.style.color='#1A9649';
    wrap.appendChild(div);
    requestAnimationFrame(function(){div.style.opacity='1';});
    while(wrap.children.length>3)wrap.removeChild(wrap.firstChild);
    try{vib([10]);}catch(e){}
    idx++;
    if(idx<lines.length)setTimeout(nextLine,l.d);
  }
  setTimeout(nextLine,500);

  // Phase 2: Progress bar tied to VSL time (stays until VSL ends)
  // Pacing: fast 0-30%, very slow 30-70%, fast 70-95%
  var waBarStartTime=D.v?D.v.currentTime:0;
  var waBarDuration=(D.v?D.v.duration:357)-waBarStartTime;
  var waBarInterval=setInterval(function(){
    if(!D.v){clearInterval(waBarInterval);return;}
    var elapsed=D.v.currentTime-waBarStartTime;
    var ratio=Math.min(elapsed/waBarDuration,1);
    // Easing: fast→slow→fast (cubic bezier-like)
    var progress;
    if(ratio<0.15) progress=ratio*2; // 0-15% time → 0-30% bar (FAST)
    else if(ratio<0.7) progress=0.3+((ratio-0.15)/0.55)*0.4; // 15-70% time → 30-70% bar (SLOW)
    else progress=0.7+((ratio-0.7)/0.3)*0.25; // 70-100% time → 70-95% bar (FAST)
    progress=Math.min(progress,0.95);
    var pVal=Math.round(progress*100);
    bar.style.width=pVal+'%';pct.textContent=pVal+'%';
    // Update status text based on progress
    if(pVal>80&&wrap.lastChild&&wrap.lastChild.textContent.indexOf('Extracting')<0){
      var d=document.createElement('div');d.style.color='#1A9649';d.textContent='> Extracting deleted messages...';
      wrap.appendChild(d);while(wrap.children.length>3)wrap.removeChild(wrap.firstChild);
    }
    // When VSL ends, stop
    if(D.v.currentTime>=D.v.duration-2||ratio>=1){
      clearInterval(waBarInterval);
      bar.style.width='100%';pct.textContent='100%';
      var sp=$('waOvSpin');if(sp)sp.outerHTML='<div style="width:20px;height:20px;border-radius:50%;background:#25D366;color:#fff;color:#000000;font-size:12px;font-weight:900;display:flex;align-items:center;justify-content:center;flex-shrink:0">✓</div>';
      var d2=document.createElement('div');d2.style.color='#1A9649';d2.textContent='> ✓ Access complete — ready to view';
      wrap.appendChild(d2);while(wrap.children.length>3)wrap.removeChild(wrap.firstChild);
    }
  },1000);
}

/* ═══ DM OVERLAY (espera followers + gender filter) ═ */
function waitAndShowDmOverlay(){
  var tries=0;
  var iv=setInterval(function(){
    tries++;
    // Mostra assim que tiver QUALQUER contato (não espera face detection terminar)
    if(D.contacts&&D.contacts.length>0){clearInterval(iv);setTimeout(showDmOverlay,500);return;}
    // Fallback: se após 8s não tem contatos, tenta usar D.followers direto
    if(tries>16&&D.followers&&D.followers.length>0){
      D.contacts=D.followers.slice(0,8);
      clearInterval(iv);setTimeout(showDmOverlay,500);return;
    }
    if(tries>60){clearInterval(iv);} // 30s max
  },500);
}

// Último sobrenome com 3+ letras, sem acento ("Lyndsay Payne" → "payne")
function nvSurname(s){
  var t=String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z\s]/g,' ').trim().split(/\s+/);
  return t.length>1&&t[t.length-1].length>=3?t[t.length-1]:'';
}
// Parente do alvo (mesmo sobrenome) não aparece como suspeito; gênero oposto vem primeiro,
// depois os indefinidos e por último o mesmo gênero (só entra se faltar gente)
// Emoji e título ("Dra", "Mr") colados no nome impedem o detector de reconhecer o primeiro nome
function nvCleanName(s){
  return String(s||'').replace(/[^A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u017F\s'-]/g,' ').replace(/^\s*(dra?|dr|mrs?|ms|miss)\s+/i,'').replace(/\s+/g,' ').trim();
}
// Gênero pelo detector estrito; se ele não decide, o flexível (terminação do nome) vale como palpite
function nvContactGender(c){
  if(c._vg)return {g:c._vg,sure:true};
  if(!window.InstaPeople||!InstaPeople.guessGender)return {g:'unknown',sure:false};
  var k={full_name:nvCleanName(c.full_name),username:c.username},g=InstaPeople.guessGender(k,true);
  if(g!=='unknown')return {g:g,sure:true};
  return {g:InstaPeople.guessGender(k,false),sure:false};
}
function nvRankContacts(list){
  var P=D.profile||{},sn=nvSurname(P.full_name),want=oppGender(D.gen),own=String(D.user||'').toLowerCase();
  var b=[[],[],[],[],[]];// oposto certo, oposto provável, indefinido, mesmo provável, mesmo certo
  list.forEach(function(c){
    if(!c||String(c.username||'').toLowerCase()===own)return;
    if(sn&&!c._fake&&(nvSurname(c.full_name)===sn||(sn.length>=4&&String(c.username||'').toLowerCase().indexOf(sn)>-1)))return;
    if(c._fake){b[0].push(c);return;}
    var r=nvContactGender(c);
    b[r.g==='unknown'?2:r.g===want?(r.sure?0:1):(r.sure?4:3)].push(c);
  });
  // Alvo que quase só segue o próprio gênero: o topo (ranking mostra 5) completa com o acervo do gênero oposto
  var opp=b[0].length+b[1].length,fill=[];
  if(opp<5&&window.InstaPeople&&InstaPeople.buildFallback){
    var seen={};list.forEach(function(c){if(c)seen[String(c.username||'').toLowerCase()]=1;});
    try{fill=InstaPeople.buildFallback(want==='female'?'f':'m').filter(function(f){return !seen[f.username];});}catch(e){fill=[];}
    var k=acervoSeed()%Math.max(fill.length,1);fill=fill.slice(k).concat(fill.slice(0,k)).slice(0,5-opp);
  }
  return b[0].concat(b[1],fill,b[2],b[3],b[4]);
}
function filterPersonAccounts(contacts){return nvRankContacts(filterPersonAccountsRaw(contacts));}
function filterPersonAccountsRaw(contacts){
  if(!contacts||!contacts.length)return[];
  if(D.fromPeople&&contacts===D.contacts)return contacts;
  return contacts.filter(function(c){
    var name=(c.full_name||'').trim();
    var nameLow=name.toLowerCase();
    var user=(c.username||'').toLowerCase();
    var combo=nameLow+' '+user;
    // Must have a readable name
    if(!name||name.length<2)return false;
    // Skip business/verified
    if(c.is_business||c.is_verified)return false;
    // Skip pages, orgs, news, universities, brands
    if(/news|official|store|shop|brand|magazine|media|tv\b|radio|music|band\b|club\b|academy|institut|universit|ufes|usp|ufrj|unicamp|puc|escola|school|igreja|church|mosque|temple|espirit|fraternidade|centro\b|gov\b|\.com|bot\b|corp|inc\b|ltd|llc|foundation|podcast|journal|gazette|times\b|post\b|daily|weekly|studio|agency|clinic|hospital|pharma|dental|salon|spa\b|gym\b|fitness|coach\b|trainer|consult|therap|yoga|pilates|crossfit|movement|wear\b|clothing|fashion|beauty|makeup|nails|lash|brow|tattoo|piercing|pet\b|vet\b|animal|food\b|restaurant|burger|pizza|cafe\b|coffee|bakery|bar\b|pub\b|hotel|hostel|travel|tour\b|photo\b|film\b|cine|theater|teatro|museu|gallery|art\b|design\b|decor|arquitet|engenharia|advocacia|contabil|imobili/i.test(combo))return false;
    // Skip names with | (pages like "BBC News | Brasil")
    if(name.indexOf('|')>-1||name.indexOf('•')>-1)return false;
    // Skip all-caps names >3 chars (usually orgs)
    if(name.length>3&&name===name.toUpperCase()&&/^[A-Z\s]+$/.test(name))return false;
    // Skip non-Latin script only names (Arabic, Chinese, etc.) — hard to detect gender
    if(/^[\u0600-\u06FF\u0750-\u077F\u4e00-\u9fff\u3400-\u4dbf\uac00-\ud7af]+$/.test(name.replace(/\s/g,'')))return false;
    // Skip if username looks like a brand (all lowercase no separator + "official", numbers at end)
    if(/official|_br$|_usa$|_global|_world|_corp/i.test(user))return false;
    return true;
  });
}

function showDmOverlay(){
  var ov=$('dmOverlay');if(!ov)return;
  var list=$('dmOvList');list.innerHTML='';
  ov.style.display='flex';
  $('dmOvUser').textContent=D.user||'target';
  $('dmOvSub').textContent='Intercepting messages...';
  requestAnimationFrame(function(){ov.style.opacity='1';});

  // Use gender-filtered contacts (already processed by fetchFollowersBackground)
  var people=filterPersonAccounts(D.contacts.length?D.contacts:D.followers.slice(0,12));
  var contacts=people.length?people:D.contacts;

  var suspiciousMsgs=[
    'Sent a photo','Hey, are you free tonight? 👀','Shared a story with you',
    'I miss you...','🎤 Voice message · 0:34','Why did you delete that?',
    'Reacted ❤️ to your message','Can we meet tomorrow?','Replied to your story',
    'You looked amazing today 🔥','Sent a video','Liked your message'
  ];
  var normalMsgs=['Shared a post','Sent a reel','Mentioned you','Liked your photo'];
  var timeAgo=['2m','5m','12m','1h','3h','Yesterday','2d','3d'];
  var shown=0,maxShow=Math.min(contacts.length,14);

  function addRow(){
    if(shown>=maxShow){
      setTimeout(function(){
        $('dmOvSub').textContent='⚠️ Encrypted — activation required';
        setTimeout(function(){
          ov.style.opacity='0';
          setTimeout(function(){ov.style.display='none';},600);
        },3500);
      },1200);
      return;
    }
    var c=contacts[shown];
    var name=c?(c.full_name||c.username||'User'):'User';
    var av=contactPic(c,shown);
    var g=c._detectedGender||c.gender||guessGender(name);
    var isOpp=(D.gen==='female'&&g==='male')||(D.gen==='male'&&g==='female');
    var msg=isOpp?suspiciousMsgs[shown%suspiciousMsgs.length]:normalMsgs[shown%normalMsgs.length];
    var time=timeAgo[shown%timeAgo.length];
    var isUnread=isOpp&&shown<3;

    while(list.children.length>=7) list.removeChild(list.firstChild);

    var row=document.createElement('div');
    row.style.cssText='display:flex;align-items:center;gap:12px;padding:10px 14px;opacity:0;transform:translateY(8px);transition:opacity .35s,transform .35s;'+(isUnread?'background:#FFFFFF;':'');
    row.innerHTML=
      // Avatar with story ring for opposite gender
      '<div style="position:relative;width:48px;height:48px;flex-shrink:0">'
        +'<div style="width:48px;height:48px;border-radius:50%;overflow:hidden;'+(isOpp?'border:2px solid #C13584;padding:2px;':'')+'background:#FFFFFF">'
          +'<img src="'+av.src+'" style="width:100%;height:100%;object-fit:cover;border-radius:50%'+(av.fake?';filter:blur(6px);transform:scale(1.12)':'')+'" onerror="nvAvErr(this,'+shown+')">'
        +'</div>'
        +(isOpp?'<div style="position:absolute;bottom:0;right:0;width:12px;height:12px;border-radius:50%;background:#44B700;color:#fff;border:2px solid #FFFFFF"></div>':'')
      +'</div>'
      // Name + message
      +'<div style="flex:1;min-width:0">'
        +'<div style="font-size:13px;font-weight:'+(isUnread?'700':'400')+';color:#15151F;white-space:nowrap;overflow:hidden;text-overflow:ellipsis'+(c&&c._fake?';filter:blur(4.5px)':'')+'">'+name+'</div>'
        +'<div style="font-size:12px;color:'+(isUnread?'rgba(255,255,255,.65)':'rgba(255,255,255,.35)')+';white-space:nowrap;overflow:hidden;text-overflow:ellipsis;'+(isOpp?'filter:blur(3px)':'filter:blur(4px)')+'">'+msg+'</div>'
      +'</div>'
      // Time + unread dot
      +'<div style="text-align:right;flex-shrink:0">'
        +'<div style="font-size:11px;color:rgba(21,21,31,.45)">'+time+'</div>'
        +(isUnread?'<div style="width:8px;height:8px;border-radius:50%;background:#0095F6;color:#fff;margin:4px 0 0 auto"></div>':'')
      +'</div>';
    list.appendChild(row);
    requestAnimationFrame(function(){row.style.opacity='1';row.style.transform='translateY(0)';});
    vib([15]);notifSound();
    shown++;
    setTimeout(addRow,1400);
  }
  setTimeout(addRow,800);
}

/* ═══ POST-VSL CTA (botão aparece quando vídeo acaba) ═ */
function setStep(n){
  for(var i=1;i<=4;i++){var e=$('st'+i);if(!e)continue;e.classList.toggle('ok',i<=n);e.classList.toggle('cur',i===n+1);}
  document.querySelectorAll('#stepsBar b').forEach(function(b,i){b.classList.toggle('ok',i<n);});
}
// Fim do VSL: cartão grande por cima do vídeo (o botão de baixo fica fora da tela no celular)
function showPostVslCTA(){
  $('postVslCta').classList.remove('hid');
  var P=D.profile||{},h='',he=D.gen==='male'?'his':'her';
  if(P.profile_pic_url)h+='<img src="'+proxyImg(P.profile_pic_url_hd||P.profile_pic_url)+'" onerror="this.remove()">';
  if(D.phone)h+='<img src="'+((D.waProfile&&D.waProfile.picture)||WA_DEFAULT_AV)+'" onerror="this.remove()">';
  $('eoAvs').innerHTML=h;
  $('eoT').textContent=D.user?'@'+D.user+' — access ready':'Access ready';
  $('eoS').innerHTML='We\u2019re inside '+he+' Instagram'+(D.phone?' and WhatsApp':'')+'. <b>'+(D.dms||'Dozens of')+' conversations</b> are ready to view.';
  $('endOv').classList.add('on');
  vib([40,30,60]);vt('end');
}

window.GS.startScan=function(){
  if(!D.done[2]){openM('m2');return;}
  if(!D.done[3]){openM('m3');return;}
  // Se profile não foi confirmado ainda, abre busca
  if(!D.profile){openM('m3');return;}
  setStep(4);$('endOv').classList.remove('on');vt('scan');
  startScanWhenReady();
};

/* ═══ SEM VÍDEO: etapas encadeadas ═══════════════ */
GS.backToGender=function(){closeM('m3');D.done[2]=false;D.gen='';nvSave();$('p-vsl').classList.remove('nv-away');$('p-vsl').style.opacity='1';vt('back_to_gender');};
// A presell fica na tela até a página do alvo pintar; quem passa por ela começa um alvo novo
GS.psGo=function(){if(GS.psGo.busy)return;GS.psGo.busy=true;vt('presell_click');nvReset();nvGo('alvo');};
GS.nvStart=function(){vt('start');$('p-vsl').classList.add('nv-away');openM('m2');};
// Simulação de pentest (WhatsApp): alvo + mapa + etapas com resultado concreto, 15 segundos
function nvPentest(cb){
  var pt=$('ptScreen');pt.classList.add('on');vt('pentest_start');
  var phone='@'+(D.user||'target');
  $('pxPhone').textContent=phone;
  var P=D.profile||{};
  function targetPic(){
    if(D.waProfile&&D.waProfile.picture)return D.waProfile.picture;
    var u=P.profile_pic_url_hd||P.profile_pic_url;return u?proxyImg(u):WA_DEFAULT_AV;
  }
  var av=$('pxAv');av.onerror=function(){av.onerror=null;av.src=WA_DEFAULT_AV;};av.src=targetPic();
  // a foto do WhatsApp pode chegar depois (lateWaPhoto)
  var avIv=setInterval(function(){var s=targetPic();if(av.getAttribute('src')!==s)av.src=s;},1000);

  // Geo: a cidade do IP pode errar, então vai borrada como no resto do funil
  var g=null;try{g=JSON.parse(ls('userGeo')||'null');}catch(e){}
  var geo=$('pxGeo'),city=$('pxCity');
  if(g&&g.city){
    var place=g.city+(ls('userState')?', '+ls('userState'):'');
    geo.textContent='📍 ';var gs=document.createElement('span');gs.style.cssText='filter:blur(5px);user-select:none';gs.textContent=place;geo.appendChild(gs);
    city.textContent='📍 ';var cs=document.createElement('span');cs.textContent=g.city;city.appendChild(cs);city.appendChild(document.createTextNode(' · approx. area'));
  }else{geo.textContent='📍 Location hidden';city.textContent='📍 Approximate area';}

  // Mapa: mapa-mundi.svg é equirretangular [-180,-60,180,85] em 3600×1450; aqui em 1/3 (1200×483)
  try{
    var land=$('pxLand'),img=land.querySelector('img'),pin=$('pxPin');
    var hasLL=g&&isFinite(+g.lat)&&isFinite(+g.lon)&&(+g.lat||+g.lon);
    var mx=hasLL?(+g.lon+180)*10/3:600,my=hasLL?Math.max(0,Math.min(483,(85-g.lat)*10/3)):210;
    var center=function(x,y){var w=land.clientWidth||340,h=land.clientHeight||132;img.style.transform='translate('+Math.round(w/2-x)+'px,'+Math.round(h/2-y)+'px)';};
    img.style.transition='none';center(600,210);void img.offsetWidth;img.style.transition='';
    setTimeout(function(){center(mx,my);},500);
    if(hasLL)setTimeout(function(){pin.hidden=false;},2600);
  }catch(e){}

  // Cronômetro (mesmo prazo da oferta de saída)
  var sec=parseInt(ls('vsl_br_deadline')||'0',10);if(!sec||sec<Date.now()){sec=Date.now()+15*60*1000;ls('vsl_br_deadline',String(sec));}
  function tickExp(){var l=Math.max(0,sec-Date.now()),m=Math.floor(l/60000),ss=Math.floor(l%60000/1000);$('pxExp').textContent=m+':'+(ss<10?'0':'')+ss;if(l>0)setTimeout(tickExp,1000);}tickExp();

  var chats=D.waChats||(18+Math.floor(Math.random()*20)),del=3+Math.floor(Math.random()*8),vn=2+Math.floor(Math.random()*5),media=40+Math.floor(Math.random()*80);
  var gb=(1.2+Math.random()*2.6).toFixed(1);
  // [ícone, título, durante, concluído, contador]
  var STEPS=[
    ['☁️','Instagram API','Connecting to Instagram servers…','API access granted · '+gb+' GB',null,0],
    ['🔐','Authentication','Verifying session tokens…','Session authenticated · DM access ready',null,16],
    ['💬','Direct Messages','Loading conversation history…','DMs recovered, including vanish mode',chats,36],
    ['🗑️','Deleted messages','Recovering erased messages…','Restored from server cache',del,58],
    ['📸','Photos & stories','Extracting media files…',media+' photos · '+vn+' voice notes',media,80]
  ];
  var list=$('pxSteps');
  list.innerHTML=STEPS.map(function(s,i){
    return '<li class="px-step" id="pxS'+i+'"><span class="ic" aria-hidden="true">'+s[0]+'</span><div class="bd"><div class="tt"><span>'+s[1]+'</span><em id="pxC'+i+'"></em></div><div class="sb" id="pxT'+i+'">Waiting…</div></div></li>';
  }).join('');
  var ppl=filterPersonAccounts(D.contacts&&D.contacts.length?D.contacts:(D.followers||[])),th='';
  for(var k=0;k<4;k++)th+='<img src="'+contactPic(ppl[k],k).src+'" alt="" onerror="nvAvErr(this,'+k+')">';
  $('pxT4').insertAdjacentHTML('afterend','<div class="px-thumbs" id="pxTh" hidden>'+th+'<span>+'+Math.max(0,media-4)+'</span></div>');

  var DURATION=15000,t0=Date.now(),cur=-1,bar=$('pxBar'),barW=$('pxBarWrap');
  function stepEnd(i){return i+1<STEPS.length?STEPS[i+1][5]:100;}
  function finish(i){
    var s=STEPS[i],el=$('pxS'+i);el.classList.remove('on');el.classList.add('ok');
    el.querySelector('.ic').textContent='✓';$('pxT'+i).textContent=s[3];
    if(s[4]!==null)$('pxC'+i).textContent=s[4];
    if(i===4)$('pxTh').hidden=false;
  }
  var iv=setInterval(function(){
    var pct=Math.min(100,Math.round((Date.now()-t0)/DURATION*100));
    bar.style.width=pct+'%';barW.setAttribute('aria-valuenow',pct);$('pxPct').textContent=pct+'%';
    while(cur<STEPS.length-1&&pct>=STEPS[cur+1][5]){
      if(cur>=0)finish(cur);
      cur++;$('pxS'+cur).classList.add('on');$('pxT'+cur).textContent=STEPS[cur][2];$('pxNow').textContent=STEPS[cur][2];
    }
    var s=STEPS[cur];
    if(s&&s[4]!==null){var a=s[5],b=stepEnd(cur);$('pxC'+cur).textContent=Math.round(s[4]*Math.min(1,(pct-a)/(b-a)));}
    if(pct<100)return;
    clearInterval(iv);clearInterval(avIv);finish(cur);
    try{vib([50,30,80]);}catch(e){}
    D.waChats=chats;
    $('pxProg').hidden=true;
    var done=$('pxDone');
    done.innerHTML='<h2>✓ Inside Instagram</h2><p></p>'
      +'<div class="px-chips"><span style="color:var(--px-ok)">💬 '+chats+' chats</span><span style="color:#FF2E2E">🗑️ '+del+' deleted</span><span style="color:#916EF9">🎤 '+vn+' stories</span></div>'
      +'<small>Preparing your report…</small>';
    done.querySelector('p').textContent='Full access to '+phone;
    done.hidden=false;
    try{pt.scrollTo({top:0,behavior:'smooth'});}catch(e){pt.scrollTop=0;}
    vt('pentest_done',{chats:chats,del:del,vn:vn});nvSave();
    // a tela do pentest fica até a próxima página pintar
    setTimeout(cb,2500);
  },120);
}

// Intercepção do Instagram: 15 segundos, interface estilo Direct com fotos reais
function nvIntercept(mode,cb){
  var el=$('nvInt'),bar=$('niBar');
  var un=D.user||'target',P=D.profile||{};
  var tAv=P.profile_pic_url?proxyImg(P.profile_pic_url_hd||P.profile_pic_url):'';
  bar.style.background='linear-gradient(90deg,#F09433,#DC2743,#BC1888);color:#fff';bar.style.width='0';
  // Pegar suspeitos reais: usa o mesmo filtro da varredura (sem verificados, famosos, páginas)
  var want=D.gen==='male'?'female':'male';
  var realPpl=[];
  // 1) D.contacts já filtrados pelo motor do relatório
  if(D.contacts&&D.contacts.length){
    realPpl=nvRankContacts(D.contacts.filter(function(c){return c&&(c.profile_pic_url||c.profile_pic_url_hd);})).slice(0,10);
  }
  // 2) Se não chegaram ainda, filtra os seguidos com filterPersonAccounts + gênero
  if(realPpl.length<4){
    var fol=[];try{fol=JSON.parse(localStorage.getItem('instagram_following')||'[]');}catch(e){}
    var filtered=filterPersonAccounts(fol);
    if(window.InstaPeople){
      realPpl=filtered.filter(function(c){return c&&(c.profile_pic_url||c.profile_pic_url_hd)&&InstaPeople.guessGender(c,false)===want;}).slice(0,10);
    }
    if(realPpl.length<4){
      realPpl=filtered.filter(function(c){return c&&(c.profile_pic_url||c.profile_pic_url_hd);}).slice(0,10);
    }
  }
  // Perfil privado sem seguidos com foto: entram os contatos do acervo (o avatar vem do contactPic)
  if(realPpl.length<4&&D.contacts&&D.contacts.length)realPpl=nvRankContacts(D.contacts).slice(0,10);
  function nm(c){return c?String(c.full_name||c.username||'').split(/\s+/)[0]:'Contact';}
  // Montar interface estilo Instagram Direct
  var igSvg='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor"/></svg>';
  el.querySelector('#niIc').outerHTML='';
  el.querySelector('#niH').outerHTML='';
  el.querySelector('#niP').outerHTML='';
  el.querySelector('#niFound').outerHTML='';
  el.querySelector('#niMsgs').outerHTML='';
  var wrap=document.createElement('div');
  wrap.style.cssText='width:100%;max-width:400px;margin:0 auto;background:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid rgba(20,20,40,.11);box-shadow:0 20px 60px rgba(20,20,40,.12)';
  // Header estilo Instagram
  wrap.innerHTML='<div style="display:flex;align-items:center;padding:12px 14px;border-bottom:1px solid rgba(20,20,40,.088)">'
    +'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#15151F" stroke-width="2"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>'
    +'<div style="flex:1;text-align:center"><div style="font-size:14px;font-weight:700;color:#15151F">@'+un+'</div><div style="font-size:11px;color:rgba(21,21,31,.54)" id="igIntSub">Intercepting messages…</div></div>'
    +'<div style="width:22px;height:22px;border:2px solid rgba(20,20,40,.11);border-top-color:#D62976;border-radius:50%;animation:spin .8s linear infinite"></div>'
    +'</div>'
    +'<div id="igIntList" style="padding:4px 0;max-height:420px;overflow:hidden"></div>'
    +'<div id="igIntDone" style="text-align:center;padding:14px;display:none"></div>';
  el.appendChild(wrap);
  el.classList.add('on');
  // Conversas aparecendo uma a uma
  var PREVIEWS=['You: had such a good time last night 😊','sent a voice message · 0:47','can we talk later? 🙈','don\'t tell anyone about this 🤫','You: still thinking about you','sent a photo','are you around tonight?','reacted 🔥 to your photo','2 missed video calls','delete this after you read 👀'];
  var TIMES=['now','2 min','12 min','48 min','1h','2h','3h','yesterday','1d','2d'];
  var TAGS=[['',''],['',''],['',''],['',''],['',''],['',''],['',''],['',''],['',''],['','']];
  var COLORS={'Flagged':'#d62976','Deleted':'#ff3b30','Suspicious':'#BB7808','View once':'#7c3aed','Late night':'#C37403'};
  var COUNT=Math.min(10,Math.max(6,realPpl.length));
  var list=$('igIntList');
  for(var i=0;i<COUNT;i++){
    var c=realPpl[i%Math.max(realPpl.length,1)];
    var av=contactPic(c,i),name=nm(c),tg=TAGS[i%TAGS.length];
    var clr=COLORS[tg[1]]||'transparent';
    var row=document.createElement('div');
    row.id='igR'+i;
    row.style.cssText='display:flex;align-items:center;gap:12px;padding:10px 16px;border-bottom:1px solid rgba(20,20,40,.07);opacity:0;transform:translateX(30px);transition:opacity .4s,transform .4s';
    row.innerHTML='<div style="position:relative;flex:none"><div style="width:48px;height:48px;border-radius:50%;overflow:hidden;border:2px solid '+(i<3?'#d62976':'rgba(255,255,255,.1)')+'"><img src="'+av.src+'" onerror="nvAvErr(this,'+i+')" style="width:100%;height:100%;object-fit:cover'+(av.fake?';filter:blur(6px);transform:scale(1.12)':'')+'"></div>'+(i<2?'<span style="position:absolute;bottom:0;right:0;width:12px;height:12px;border-radius:50%;background:#44B700;color:#fff;border:2px solid #FFFFFF"></span>':'')+'</div>'
      +'<div style="flex:1;min-width:0"><div style="display:flex;justify-content:space-between;align-items:center"><span style="font-size:14px;font-weight:700;color:#15151F"><span style="filter:blur(5px);user-select:none">'+name+'</span></span><span style="font-size:11px;color:rgba(21,21,31,.495)">'+TIMES[i%TIMES.length]+'</span></div>'
      +'<div style="font-size:13px;color:rgba(21,21,31,.63);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px;filter:blur(4px);user-select:none">'+PREVIEWS[i%PREVIEWS.length]+'</div>'+'</div>';
    list.appendChild(row);
  }
  // Revelar conversas uma a uma, de 1.5s a 12s
  var t0=1500,tGap=Math.floor(10500/COUNT);
  for(var j=0;j<COUNT;j++){
    (function(idx,d){setTimeout(function(){
      var r=$('igR'+idx);if(r){r.style.opacity='1';r.style.transform='none';}
      bar.style.width=Math.round((idx+1)/COUNT*90)+'%';
      $('igIntSub').textContent=(idx+1)+' of '+COUNT+' conversations intercepted…';
    },d);})(j,t0+j*tGap);
  }
  // Conclusão
  setTimeout(function(){
    bar.style.width='100%';
    $('igIntSub').textContent='✓ All conversations intercepted';$('igIntSub').style.color='#D62976';
    var done=$('igIntDone');
    done.style.display='block';
    done.innerHTML='<div style="font-size:14px;font-weight:900;color:#D62976">✓ Inside @'+un+'\'s Instagram</div>'
      +'<div style="font-size:12px;color:rgba(21,21,31,.63);margin-top:4px">'+COUNT+' conversations · Preparing report…</div>';
    try{vib([30,20,50]);}catch(e){}
  },t0+COUNT*tGap+600);
  setTimeout(function(){
    el.classList.remove('on');
    // Restaurar estrutura para próximo uso
    wrap.remove();
    el.innerHTML='<div class="ic" id="niIc">📸</div><h3 id="niH">—</h3><p id="niP"></p><div class="found" id="niFound"></div><div class="msgs" id="niMsgs"></div><div class="bar"><i id="niBar"></i></div>';
    cb();
  },15000);
}

function nvNext(){if(!D.done[3]){openM('m3');return;}}
function nvScan(){
  if(!D.profile)return;
  setStep(4);vt('scan');
  if(D.followersReady||D.suspectsReady){toScan();return;}
  LoadSteps.start('Preparing your scan…','@'+(D.user||''),['Connecting to Instagram API','Mapping contacts & followers','Recovering deleted messages','Locating recent activity','Building your report'],{c:'#e1306c',ck:'linear-gradient(45deg,#f09433,#dc2743,#bc1888)',tx:'#fff',bar:'linear-gradient(90deg,#f09433,#dc2743,#bc1888)'});
  openM('mLoad');
  var t0=Date.now(),iv=setInterval(function(){
    if(!(D.followersReady||D.suspectsReady||Date.now()-t0>25000))return;
    clearInterval(iv);
    LoadSteps.finish().then(function(){closeM('mLoad');setTimeout(function(){LoadSteps.stop();},400);toScan();});
  },400);
}

/* ═══ START SCAN (vai para a fase de scan) ═══════ */
function startScanWhenReady(){
  if(D.followersReady){toScan();return;}
  // Followers ainda carregando — mostra loading e espera
  openM('mLoad');
  $('loadTitle').textContent='Finalizing scan…';
  $('loadSub').textContent='Almost ready';
  var iv=setInterval(function(){
    if(D.followersReady){clearInterval(iv);closeM('mLoad');toScan();}
  },300);
}

/* ═══ PHASE 2: SCAN ══════════════════════════════ */
function toScan(){
  var vsl=$('p-vsl');
  if(vsl){vsl.style.transition='opacity .6s';vsl.style.opacity='0';}
  setTimeout(function(){
    if(vsl)vsl.classList.add('hid');
    var sc=$('p-scan');sc.classList.remove('hid');
    sc.style.opacity='0';sc.style.transition='opacity .6s';
    window.scrollTo(0,0);
    setTimeout(function(){sc.style.opacity='1';runScan();},60);
  },vsl?650:0);
}

function runScan(){
  var un=D.user||'target';
  // o radar conta chats e fotos: os números saem agora e são os mesmos do relatório
  nvCounts(false);D.countsShown=true;
  // Center avatar = target's real photo
  var avEl=$('scanAv');
  if(D.profile&&D.profile.profile_pic_url){
    var img=document.createElement('img');
    img.src=proxyImg(D.profile.profile_pic_url_hd||D.profile.profile_pic_url);
    img.onerror=function(){avEl.textContent=un.charAt(0).toUpperCase();this.remove();};
    avEl.innerHTML='';avEl.appendChild(img);
  }else{avEl.textContent=un.charAt(0).toUpperCase();}
  $('scanUn').textContent='@'+un;
  var wa=D.waProfile||{};
  if(D.phone&&waPic()!==WA_DEFAULT_AV){$('scWa').style.backgroundImage='url("'+waPic()+'")';$('scWa').innerHTML='';}
  else if(!D.phone)$('scWa').style.display='none';

  var TOTAL=11000,t0=Date.now(),ended=false;
  var people=filterPersonAccounts(D.contacts.length?D.contacts:D.followers).slice(0,7);
  D.del=D.del||(4+Math.floor(Math.random()*9));
  var geo=null;try{geo=JSON.parse(ls('userGeo')||'null');}catch(e){}
  var city=(geo&&geo.city)||'';
  function nm(c){return (c&&(c.full_name||c.username)||'User').split(/[\s|•]/)[0];}
  function censor(s){s=String(s||'');return s.length<=3?s+'•••':s.slice(0,3)+'•••';}

  // Relógio
  var tmr=setInterval(function(){
    if(ended){clearInterval(tmr);return;}
    var e=(Date.now()-t0)/1000,m=Math.floor(e/60),s=(e%60).toFixed(1);
    $('scTimer').textContent=(m<10?'0':'')+m+':'+(s<10?'0':'')+s;
  },100);

  // Barra: rápido → lento → rápido
  function ease(r){return r<.25?r*1.6:r<.75?.4+(r-.25)*.7:.75+(r-.75);}
  var bar=setInterval(function(){
    var r=Math.min((Date.now()-t0)/TOTAL,1),p=Math.min(100,Math.round(ease(r)*100));
    $('scBar').style.width=p+'%';$('scPct').textContent=p+'%';
    if(r>=1)clearInterval(bar);
  },120);

  // Terminal
  function log(txt,cls){
    var w=$('scLog'),d=document.createElement('div');if(cls)d.className=cls;d.textContent='› '+txt;w.appendChild(d);
    while(w.children.length>4)w.removeChild(w.firstChild);
  }
  // Fases (texto central + rótulo da barra)
  function phase(sub,label){$('scSub').textContent=sub;$('scPhase').textContent=label;}

  // Contadores que sobem
  function countUp(i,to,dur,suffix){
    var card=$('scc'+i),el=$('scn'+i),st=Date.now();card.classList.add('live');
    var iv=setInterval(function(){
      var r=Math.min((Date.now()-st)/dur,1),v=Math.round(to*(1-Math.pow(1-r,3)));
      el.textContent=v+(suffix||'');
      if(r>=1){clearInterval(iv);card.classList.remove('live');card.classList.add('ok');vib([12]);}
    },40);
  }

  // Pontos no radar = pessoas reais do gênero oposto que o alvo segue
  var wrap=$('rdBlips');wrap.innerHTML='';
  var R=[.78,.62,.84,.58,.74,.86,.66];
  people.forEach(function(c,i){
    var ang=(-90+i*(360/Math.max(people.length,1))+18)*Math.PI/180,rad=R[i%R.length]*50;
    var b=document.createElement('div');b.className='blip';
    b.style.left=(50+Math.cos(ang)*rad)+'%';b.style.top=(50+Math.sin(ang)*rad)+'%';
    var pic=c.profile_pic_url||c.profile_pic_url_hd;
    b.innerHTML='<div class="blip-av">'+(pic?'<img src="'+proxyImg(pic)+'" onerror="this.remove()">':'')+'</div>'
      +'<span class="blip-n">'+(3+((i*7)%19))+'</span>'
      +'<span class="blip-tag">'+censor(nm(c))+'</span>';
    wrap.appendChild(b);
    setTimeout(function(){b.classList.add('on');vib([8]);},1600+i*900);
  });

  // Card de "mensagem interceptada" que desce do topo
  var MSG=['Sent you a photo 📷','are you alone now?','delete this after 🤫','🎤 Voice message · 0:41','I can\'t stop thinking about last night'];
  var HRS=['2:14 AM','1:37 AM','11:52 PM','3:05 AM'];
  function pop(c,i){
    if(!c)return;
    var pic=c.profile_pic_url||c.profile_pic_url_hd,el=$('scPop');
    el.innerHTML=(pic?'<img src="'+proxyImg(pic)+'" onerror="this.style.visibility=\'hidden\'">':'<div class="pp-fb"></div>')
      +'<div style="min-width:0"><div class="pp-t">⚠️ MESSAGE INTERCEPTED · '+HRS[i%HRS.length]+'</div>'
      +'<div class="pp-n">'+censor(nm(c))+' → @'+un+'</div>'
      +'<div class="pp-m">'+MSG[i%MSG.length]+'</div></div>';
    el.classList.add('on');vib([20,40,20]);notifSound();
    setTimeout(function(){el.classList.remove('on');},2300);
  }

  var who=D.gen==='male'?'his':'her';
  var steps=[
    [0,function(){phase('Establishing secure tunnel…','Connecting');log('Routing through 3 proxy nodes');}],
    [700,function(){log('Instagram session token injected','ok');}],
    [1300,function(){phase('Reading Direct Messages…','Instagram DMs');countUp(0,D.dms,3200);log('Decrypting '+who+' inbox ('+D.dms+' threads)');}],
    [2600,function(){if(people[0])log('Thread found: '+censor(nm(people[0]))+' · '+(8+D.dms%17)+' msgs','warn');}],
    [3300,function(){pop(people[0],0);}],
    [3900,function(){phase('Recovering deleted messages…','Deleted data');countUp(2,D.del,2200);log('Restoring '+D.del+' deleted messages');}],
    [4700,function(){if(D.phone){log('WhatsApp +'+D.phone+' linked','ok');}}],
    [5300,function(){phase('Scanning gallery & hidden archive…','Photos');countUp(1,D.ph,2600);log('Indexing '+D.ph+' photos and archived stories');}],
    [6300,function(){pop(people[1],1);if(people[1])log('Late-night chat flagged: '+censor(nm(people[1])),'warn');}],
    [7400,function(){phase('Geolocating last activity…','Location');$('scc3').classList.add('live');log('Triangulating last login IP');}],
    [8600,function(){$('scc3').classList.remove('live');$('scc3').classList.add('ok');$('scn3').textContent='✓';$('scl3').textContent=city?censor(city):'Found';log('Location locked'+(city?': '+city:''),'ok');vib([12]);}],
    [9300,function(){phase('Compiling behavioral report…','Report');log('Cross-referencing '+people.length+' suspicious contacts');}],
    [10200,function(){log('Report ready','ok');}]
  ];
  steps.forEach(function(s){setTimeout(s[1],s[0]);});

  setTimeout(function(){
    ended=true;
    $('scFlash').classList.add('on');$('scDone').classList.add('on');if($('scDoneUser'))$('scDoneUser').textContent='@'+(D.user||'target');
    vib([60,40,120]);notifSound();
    setTimeout(function(){$('scFlash').classList.remove('on');},500);
    setTimeout(toResults,1500);
  },TOTAL);
}

/* ═══ PHASE 3: RESULTS ═══════════════════════════ */
// "Access complete" fica na tela até a página do relatório pintar; a coleta de seguidos
// morre na troca de página, então espera até 6s por ela antes de sair
function toResults(){
  var t0=Date.now();
  (function wait(){
    if(!D.followersReady&&Date.now()-t0<6000){setTimeout(wait,250);return;}
    nvCounts(false);nvGo('relatorio');
  })();
}

// Conta privada / WhatsApp sem foto: mostra o bloqueio riscado e o que foi contornado
function buildPrivacy(){
  var P=D.profile||{},wp=D.waProfile||{},igP=!!P.is_private,waP=!!(D.phone&&!wp.picture),rows=[];
  var el=$('prvCard');if(!el)return;
  if(!igP&&!waP){el.classList.add('hid');return;}
  var his=D.gen==='male'?'his':'her';
  if(igP){
    rows.push(['Private account','Instagram bypassed — no follow request sent','✓ BYPASSED']);
    rows.push(['Followers only',fmt(P.media_count||0)+' posts + '+fmt(D.ph||0)+' photos from cloud backup recovered','✓ RECOVERED']);
    rows.push(['List hidden','Following list rebuilt — '+fmt(P.following_count||0)+' accounts mapped, '+(D.dms||0)+' conversations reconstructed','✓ REBUILT']);
    rows.push(['Close Friends','Story archive scanned — '+(D.st||0)+' stories from the last 24h','✓ CAPTURED']);
  }
  if(waP){
    if(D.waMode==='hidden')rows.push(['Hidden number','Connected to '+his+' WhatsApp via deep scan','✓ CONNECTED']);
    rows.push(['Photo: contacts only','Hidden profile photo + '+his+' saved contacts','🔒 COMPLETE']);
    rows.push(['Last seen: hidden','Real online times — even with it turned off','✓ BYPASSED']);
  }
  var t=igP&&waP?'Both accounts are private':igP?'Private Instagram — bypassed':'Protected WhatsApp — bypassed';
  el.innerHTML='<div class="prv-h"><span class="ic">🔓</span><div><b>'+t+'</b><small>'+(D.gen==='male'?'He':'She')+' locked things down. Here\'s what we got past.</small></div></div>'
    +rows.map(function(r){return '<div class="prv-r"><span class="a">'+r[0]+'</span><span class="t">'+r[1]+'</span><span class="s'+(r[2].indexOf('🔒')===0?' lk':'')+'">'+r[2]+'</span></div>';}).join('');
  el.classList.remove('hid');
  if(waP){var box=document.querySelector('.rh-avs');if(box&&!box.querySelector('.rh-wa-lk')){var k=document.createElement('span');k.className='rh-wa-lk';k.textContent='🔒';box.appendChild(k);}}
}

function renderResults(){
  var un=D.user||'unknown';
  // Report date
  var now=new Date();
  $('reportDate').textContent='Generated '+now.toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'})+' at '+now.toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit'});

  var P=D.profile||{},delN=D.del||(4+Math.floor(Math.random()*9));D.del=delN;
  var tAv=P.profile_pic_url?proxyImg(P.profile_pic_url_hd||P.profile_pic_url):WA_DEFAULT_AV;
  var sus=filterPersonAccounts(D.contacts.length?D.contacts:D.followers);
  function picOf(c,i){var cp=contactPic(c,i);return cp.src||WA_DEFAULT_AV;}
  function isFakePic(c,i){return contactPic(c,i).fake;}
  function cn(c){return c?lvName(c.full_name||c.username):'•••';}

  // Abertura
  $('rAv').innerHTML=P.profile_pic_url?'<img src="'+tAv+'" onerror="this.outerHTML=\'<div class=prof-fb>'+un.charAt(0).toUpperCase()+'</div>\'">':'<div class="prof-fb">'+un.charAt(0).toUpperCase()+'</div>';
  $('rUn').textContent='@'+un;
  if(P.is_verified)$('rVerif').classList.remove('hid');
  $('rNm').textContent=P.full_name||'';
  if(D.phone){var rw=$('rWa');rw.src=waPic();rw.classList.remove('hid');$('rWaChip').classList.remove('hid');}
  buildPrivacy();
  $('rAgo').textContent=(1+Math.floor(Math.random()*3))+' min';

  // Medidor circular (75–94)
  var risk=75+Math.floor(Math.random()*20);D.risk=risk;
  $('riskWhy').innerHTML='Based on <b>'+D.dms+' chats</b>, <b>'+delN+' deleted messages</b> and late-night activity'+(D.phone?' on Instagram and WhatsApp':'')+'.';
  setTimeout(function(){
    $('riskRing').style.strokeDashoffset=(326.7*(1-risk/100)).toFixed(1);
    countUp($('riskScore'),risk,1600);
    $('riskLabel').textContent=risk>=85?'VERY HIGH RISK':'HIGH RISK';
  },400);

  countUp($('rDms'),D.dms,1000);countUp($('rPh'),D.ph,1300);countUp($('rDel'),delN,900);
  try{var g0=JSON.parse(ls('userGeo')||'null');$('rLoc').textContent=g0&&g0.city?lvCensor(g0.city):'✓';}catch(e){$('rLoc').textContent='✓';}

  // Detalhamento em barras
  var BK=[['💬 Message frequency',76+Math.floor(Math.random()*12)],['🌙 Late-night activity',88+Math.floor(Math.random()*9)],['🗑️ Deleted messages',Math.min(94,44+delN*4)],['👤 New contacts (30d)',62+Math.floor(Math.random()*20)]];
  $('bkList').innerHTML=BK.map(function(x){
    var v=x[1],c=v>=88?'#ff3b30':v>=70?'#F53A00':'#C37403',l=v>=88?'VERY HIGH':v>=70?'HIGH':'MODERATE';
    return '<div class="bk"><div class="bk-t"><span>'+x[0]+'</span><b style="color:'+c+'">'+l+'</b></div><div class="bk-b"><i style="background:linear-gradient(90deg,#FCB045,'+c+')" data-w="'+v+'"></i></div></div>';
  }).join('');
  setTimeout(function(){document.querySelectorAll('#bkList .bk-b i').forEach(function(i){i.style.width=i.getAttribute('data-w')+'%';});},600);

  // Mensagens apagadas: balões borrados com quem falou
  var DB=[[0,0,'I can\u2019t stop thinking about last night','2:14 AM'],[0,1,'delete this, ok? 🤫','2:16 AM'],[1,0,'are you alone now?','11:52 PM']];
  $('delBubbles').innerHTML=DB.map(function(x){
    var me=x[1]===1;
    return '<div class="db'+(me?' me':'')+'"><img src="'+(me?tAv:picOf(sus[x[0]]))+'" onerror="this.src=WA_DEFAULT_AV"><span class="bb">'+x[2]+'</span><span class="tg">🗑 '+x[3]+'</span></div>';
  }).join('');

  // Atividade recente com os suspeitos reais
  var ACT=[
    [hm(2,34),tAv,'Online for 23 minutes','While you were asleep','r','#ff3b30'],
    [hm(1,52),picOf(sus[0]),'Exchanged 14 messages with '+cn(sus[0]),'Instagram Direct','r','#d62976'],
    D.phone?[hm(0,40),picOf(sus[1]),'Voice note to '+cn(sus[1]),'WhatsApp · deleted right after','r','#1A9649']:null,
    [hm(23,47),picOf(sus[2]),'Deleted a chat with '+cn(sus[2]),'9 messages removed','r','#ff3b30'],
    [hm(21,20),picOf(sus[3]),'Liked 3 photos of '+cn(sus[3]),'In under 2 minutes','r','#C37403'],
    [hm(15,15),'📸','Shared 3 photos in private','Instagram Direct','n','#189900'],
    [hm(9,2),'👁','Story viewed by 4 contacts','Close Friends only','n','#189900']
  ].filter(Boolean);
  $('actList').innerHTML=ACT.map(function(a){
    var av=a[1].length>4?'<img src="'+a[1]+'" onerror="this.src=WA_DEFAULT_AV">':'<div class="e">'+a[1]+'</div>';
    return '<div class="tl-i"><div class="tl-av">'+av+'<span class="d" style="background:'+a[5]+'"></span></div>'
      +'<div class="tl-tx"><b>'+a[2]+'</b><small>'+a[0]+' · '+a[3]+'</small></div>'
      +'<span class="tl-tg '+a[4]+'">'+(a[4]==='r'?'SUSPICIOUS':'NORMAL')+'</span></div>';
  }).join('');

  // GPS map — usa dados reais do ipapi.co (mesmo que lovetrackzap.com)
  try{
    var geo=JSON.parse(ls('userGeo')||'null');
    if(geo&&geo.lat){
      var lat=geo.lat+(Math.random()-.5)*.02;var lon=geo.lon+(Math.random()-.5)*.02;
      var city=(geo.city||'Unknown')+', '+(ls('userState')||ls('userCountryCode')||'');
      // iframe só nasce com o endereço do mapa: vazio, o script da UTMify o "decorava" com a URL da própria página e carregava o VSL inteiro dentro dele
      var mf=document.createElement('iframe');mf.loading='lazy';mf.style.cssText='width:100%;height:320px;border:none;filter:saturate(.7) brightness(.85) hue-rotate(80deg) blur(3px);pointer-events:none';
      mf.src='https://www.openstreetmap.org/export/embed.html?bbox='+(lon-.04)+','+(lat-.03)+','+(lon+.04)+','+(lat+.03)+'&layer=mapnik';
      $('gpsMap').innerHTML='';$('gpsMap').appendChild(mf);
      $('gpsCityLabel').textContent=city;
      $('gpsCoords').textContent=lat.toFixed(4)+', '+lon.toFixed(4);
      setTimeout(function(){$('gpsBar').style.width='100%';$('gpsPct').textContent='100%';},1500);
    }
  }catch(e){console.warn('GPS error:',e);}

  $('delCount').textContent=delN+' deleted messages recovered';

  // Others monitoring
  var othersN=1+Math.floor(Math.random()*3);
  $('othersText').textContent='⚠️ '+othersN+' other user'+(othersN>1?'s are':' is')+' currently monitoring this profile';

  // Social proof on CTA
  if($('ctaSocial'))$('ctaSocial').textContent=(2800+Math.floor(Math.random()*1200)).toLocaleString('en-US')+' people unlocked their report this week';

  buildDMs();buildPhotos();buildWaCard();if($('ofList'))buildOffer();else armExit();startTimer();
  try{buildInnov();}catch(e){console.warn('innov',e);}
  var fakeN=(D.contacts||[]).filter(function(c){return c._fake;}).length,realN=(D.contacts||[]).length-fakeN;
  var src='unknown';try{src=ls('stories_source')||'unknown';}catch(e){}
  vt('results',{dms:D.dms,suspects:realN+fakeN,real:realN,fakes:fakeN,source:src,private:!!(D.profile&&D.profile.is_private)});
  vsync({report:{dms:D.dms,photos:D.ph,deleted:D.del,risk:D.risk,wa_chats:D.waChats||null,source:src,following_loaded:(D.followers||[]).length,
    suspects:(D.contacts||[]).slice(0,16).map(function(c){return{u:c.username||null,n:c.full_name||null,fake:!!c._fake,g:c._fake?oppGender(D.gen):(window.InstaPeople?InstaPeople.guessGender(c,true):null)};})}});

  // Typing indicator on first DM
  setTimeout(addTypingIndicator,3000);

  // Vibrate on risk score reveal
  setTimeout(function(){vib([100,50,100,50,200]);notifSound();},600);

  // Report auto-delete timer
  startReportTimer();

  // CTA visível desde o início; a captura abre ao rolar ou ao tocar no CTA/áreas bloqueadas
  setTimeout(function(){if($('ctaCard'))$('ctaCard').classList.add('vis');},1200);
  armEmailGate();
  startToasts();startLiveToasts();initStickyCta();checkTimerUrgent();staggerGallery();addPixBadge();startPersonalizedSocial();addDeletedCountdown();
}

/* ── Fotos de fallback para perfis privados (blur com foto real do gênero) ── */
var FALLBACK_IMG='/insta-stalker/shared/imagens/';
// 01-16 são .jpg; 17-32 ficam numa folha SVG por gênero (acervo-w/m.svg#p17…#p32): a Cúpula só aceita arquivo de texto
var ACERVO_N=32;
// Foto do gênero oposto ao alvo (fw = mulheres, fm = homens)
// O ponto de partida no acervo depende do alvo (estável entre páginas), senão as listas curtas só veriam as 16 primeiras
function acervoSeed(){
  var s=String(D.user||D.phone||''),h=0;
  for(var k=0;k<s.length;k++)h=(h*31+s.charCodeAt(k))>>>0;
  return h%ACERVO_N;
}
function acervoSrc(i){
  var want=D.gen==='male'?'w':'m';
  var n=(((i||0)+acervoSeed())%ACERVO_N)+1;
  if(n>16)return FALLBACK_IMG+'acervo-'+want+'.svg#p'+n;
  return FALLBACK_IMG+'f'+want+(n<10?'0':'')+n+'.jpg';
}
function contactPic(c,i){
  var u=c&&(c.profile_pic_url||c.profile_pic_url_hd);
  if(u)return {src:proxyImg(u),fake:!!c._fake};
  return {src:acervoSrc(i),fake:true};
}
// Foto real que expirou no CDN vira foto do acervo borrada; a silhueta só aparece se o acervo também falhar
window.nvAvErr=function(img,i){
  if(img.getAttribute('data-fb')){img.onerror=null;img.src=WA_DEFAULT_AV;return;}
  img.setAttribute('data-fb','1');img.style.filter='blur(6px)';img.style.transform='scale(1.12)';
  img.src=acervoSrc(i);
};
function contactImg(c,i,size){
  var p=contactPic(c,i);
  var style=p.fake?'style="filter:blur(6px);transform:scale(1.12)"':'';
  return '<img src="'+p.src+'" '+style+' onerror="nvAvErr(this,'+(i||0)+')" width="'+(size||44)+'" height="'+(size||44)+'">';
}

/* ── DMs with REAL followers ─────────────────── */
function buildDMs(){
  var contacts=filterPersonAccounts(D.contacts.length?D.contacts:D.followers).slice(0,10);
  var p=D.profile||{},un=D.user||'profile';
  $('igdUser').textContent=un;
  if(p.is_verified)$('igdVerif').style.display='';
  var tAv=p.profile_pic_url?proxyImg(p.profile_pic_url_hd||p.profile_pic_url):WA_DEFAULT_AV;
  // Cache da foto do perfil em localStorage (CDN expira ~1h)
  try{if(tAv&&tAv!==WA_DEFAULT_AV&&!tAv.startsWith('data:')){var cacheKey='av_'+D.user;var cached=ls(cacheKey);if(cached)tAv=cached;else{var img=new Image();img.crossOrigin='anonymous';img.onload=function(){try{var cv=document.createElement('canvas');cv.width=80;cv.height=80;cv.getContext('2d').drawImage(img,0,0,80,80);ls(cacheKey,cv.toDataURL('image/jpeg',0.7));}catch(e){}};img.src=tAv;}}}catch(e){}
  // Notas: a do alvo + suspeitos com frase borrada
  var NOTES=['miss u 🖤','our secret 🤫','still up? 🌙','call me 🙈','thinking of u'];
  var nh='<div class="igd-note"><div class="bb"><span>Your note</span></div><img src="'+tAv+'" onerror="this.src=WA_DEFAULT_AV"><div class="nn">Your note</div></div>';
  var noteP=filterPersonAccounts(D.contacts.length?D.contacts:D.followers).slice(10,14);
  if(noteP.length<2)noteP=contacts.slice(0,4);
  noteP.forEach(function(c,i){
    var cp=contactPic(c,i+10);
    nh+='<div class="igd-note"><div class="bb"><span class="bl">'+NOTES[i%NOTES.length]+'</span></div><img src="'+cp.src+'"'+(cp.fake?' style="filter:blur(6px);transform:scale(1.12)"':'')+' onerror="this.style.visibility=\'hidden\'"><div class="nn'+(cp.fake?' zs-fake-name':'')+'">'+((c.full_name||c.username||'').split(' ')[0])+'</div></div>';
  });
  $('igdNotes').innerHTML=nh;

  // Mini-card de bypass quando conta privada
  var igP=!!(p.is_private),waP=!!(D.phone&&D.waProfile&&!D.waProfile.picture);
  if(igP||waP){
    var bypassHtml='<div style="margin:0 0 14px;padding:12px 14px;border-radius:14px;background:linear-gradient(135deg,rgba(34,197,94,.08),rgba(52,211,153,.04));border:1px solid rgba(34,197,94,.2);display:flex;align-items:center;gap:10px;animation:fadeUp .5s ease-out">';
    bypassHtml+='<div style="width:36px;height:36px;border-radius:10px;background:rgba(34,197,94,.12);display:grid;place-items:center;font-size:16px;flex-shrink:0">🔓</div>';
    bypassHtml+='<div><b style="color:#1A9A49;font-size:12px;font-weight:800">PRIVATE ACCOUNT PENETRATED</b>';
    bypassHtml+='<div style="font-size:11px;color:rgba(21,21,31,.63);margin-top:2px">'+(D.dms||0)+' conversations decrypted · '+(D.del||0)+' deleted messages recovered</div></div></div>';
    $('dmList').parentElement.insertBefore(function(){var d=document.createElement('div');d.innerHTML=bypassHtml;return d.firstChild;}(),$('dmList'));
  }

  // Conversas (mesmas prévias do lovetrackinsta, sempre borradas)
  var PV=['You: had such a good time last night 😊','sent a voice message · 0:47','can we talk later? 🙈','don\u2019t tell anyone about this 🤫','You: still thinking about you {n}','sent a photo','are you around tonight {n}?','reacted 🔥 to your photo','2 missed video calls · 01:12 am','delete this after you read 👀'];
  var TM=['now','2 min','12 min','48 min','1h','2h','3h','yesterday','1d','2d'];
  var cam='<span class="cv-cam"><svg viewBox="0 0 24 24" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.6c0-1.05.85-1.9 1.9-1.9h1.5l.95-1.5h5.3l.95 1.5h1.5c1.05 0 1.9.85 1.9 1.9v6.8c0 1.05-.85 1.9-1.9 1.9H4.9c-1.05 0-1.9-.85-1.9-1.9z"/><circle cx="9.5" cy="12" r="3"/></svg></span>';
  var list=$('dmList');list.innerHTML='';
  var unreadN=Math.min(5,contacts.length);$('igdBadge').textContent=unreadN;
  contacts.forEach(function(c,i){
    var name=c.full_name||c.username||'user',fn=name.split(/\s+/)[0];
    var t=PV[i%PV.length].replace('{n}',fn);
    var ur=i<unreadN,ring=(i===1||i===4),on=(i===0||i===2||i===4||i===7);
    var cp=contactPic(c,i);
    var d=document.createElement('div');d.className='conv';
    d.innerHTML='<div class="cv-av'+(ring?' ring':'')+'"><img src="'+cp.src+'"'+(cp.fake?' style="filter:blur(6px);transform:scale(1.12)"':'')+' onerror="this.src=WA_DEFAULT_AV">'+(on?'<span class="cv-online"></span>':'')+'</div>'
      +'<div class="cv-body"><div class="cv-name'+(ur?' ur':'')+'"'+(cp.fake?' style="filter:blur(4.5px)"':'')+'>'+name+'</div>'
      +'<div class="cv-prev'+(ur?' ur':'')+'"><span class="bt">'+t+'</span> · '+TM[i%TM.length]+'</div></div>'
      +'<div class="cv-right">'+(ur?'<span class="cv-dot"></span>':'')+cam+'</div>';
    list.appendChild(d);
    setTimeout(function(){d.classList.add('vis');},150+i*160);
  });
  $('dmMore').innerHTML='🔒 '+Math.max(1,D.dms-contacts.length)+' more conversations hidden';

  // ── DM Lock Overlay: bloqueia ao clicar numa conversa ──
  (function(){
    var dmList=$('dmList');if(!dmList)return;
    var dms=D.dms||contacts.length||20;

    var sty=document.createElement('style');
    sty.textContent='@keyframes dmLockSlide{0%{transform:translateY(-40px);opacity:0}100%{transform:translateY(0);opacity:1}}'
      +'@keyframes dmLockPop{0%{opacity:0;transform:scale(.8)}60%{transform:scale(1.05)}100%{opacity:1;transform:scale(1)}}'
      +'@keyframes dmLockPulse{0%,100%{box-shadow:0 6px 20px rgba(225,48,108,.35)}50%{box-shadow:0 8px 30px rgba(225,48,108,.55)}}'
      +'.dm-lock-ov{position:absolute;top:0;left:0;right:0;bottom:0;z-index:20;pointer-events:none;overflow:hidden;border-radius:0 0 16px 16px}'
      +'@keyframes dmLockTease{0%,80%,100%{-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);background:rgba(255,255,255,.95)}87%{-webkit-backdrop-filter:blur(2px);backdrop-filter:blur(2px);background:rgba(255,255,255,.35)}}'
      +'.dm-lock-bg{position:absolute;top:0;left:0;right:0;bottom:0;background:rgba(255,255,255,.95);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);opacity:0;transition:opacity .6s ease}'
      +'.dm-lock-on .dm-lock-bg{animation:dmLockTease 2.5s ease-in-out .8s infinite}'
      +'.dm-lock-cta{position:relative;z-index:3;text-align:center;padding:40px 20px;opacity:0}'
      +'.dm-lock-on .dm-lock-bg{opacity:1}'
      +'.dm-lock-on .dm-lock-cta{animation:dmLockSlide .6s ease-out .3s forwards}'
      +'.dm-lock-on{pointer-events:auto}'
      +'.dm-lock-btn{display:inline-block;padding:15px 36px;border-radius:14px;background:linear-gradient(135deg,#E1306C,#F77737);color:#fff;font-size:15px;font-weight:800;text-decoration:none;border:none;cursor:pointer;animation:dmLockPulse 2s ease-in-out 1.5s infinite}'
      +'.dm-lock-btn:active{transform:scale(.97)}';
    document.head.appendChild(sty);

    // Overlay só no dmList (não no header/tabs)
    var wrap=dmList.parentElement;
    var ov=document.createElement('div');ov.className='dm-lock-ov';
    ov.innerHTML='<div class="dm-lock-bg"></div>'
      +'<div class="dm-lock-cta" style="display:flex;flex-direction:column;align-items:center">'
      +'<div style="width:48px;height:48px;border-radius:50%;background:linear-gradient(135deg,#E1306C,#F77737);display:grid;place-items:center;margin-bottom:12px;box-shadow:0 8px 24px rgba(225,48,108,.3)"><svg viewBox="0 0 24 24" fill="#fff" width="22" height="22"><path d="M12 1a4 4 0 014 4v2h1a2 2 0 012 2v10a2 2 0 01-2 2H7a2 2 0 01-2-2V9a2 2 0 012-2h1V5a4 4 0 014-4zm0 2a2 2 0 00-2 2v2h4V5a2 2 0 00-2-2z"/></svg></div>'
      +'<div style="font-size:17px;font-weight:900;color:#15151F;margin-bottom:4px;text-align:center">Conversations locked</div>'
      +'<div style="font-size:12.5px;color:#666;margin-bottom:16px;text-align:center;line-height:1.4">'+dms+' private conversations found.<br>Unlock to read every message.</div>'
      +'<button class="dm-lock-btn" id="dmLockCta">\uD83D\uDD13 Unlock All \u2014 $49</button>'
      +'<div style="font-size:10.5px;color:#999;margin-top:8px;text-align:center">One-time payment \u00B7 60-day guarantee</div>'
      +'</div>';
    // Posicionar relativo ao container das conversas
    dmList.style.position='relative';
    dmList.appendChild(ov);

    var triggered=false;
    function triggerLock(){
      if(triggered)return;triggered=true;
      ov.classList.add('dm-lock-on');
      try{vt('dm_lock_shown');}catch(e){}
    }

    // Trigger por clique numa conversa
    dmList.addEventListener('click',function(e){
      if(e.target.closest('.conv'))triggerLock();
    });

    // Trigger por scroll: quando o lead rola e a 3ª conversa fica visível
    var thirdConv=dmList.querySelectorAll('.conv')[2];
    if(thirdConv){
      var scrollObs=new IntersectionObserver(function(entries){
        entries.forEach(function(en){
          if(en.isIntersecting){
            scrollObs.disconnect();
            setTimeout(triggerLock,800);
          }
        });
      },{threshold:0.5});
      scrollObs.observe(thirdConv);
    }

    var cta=document.getElementById('dmLockCta');
    if(cta)cta.addEventListener('click',function(e){
      e.preventDefault();e.stopPropagation();
      try{vt('dm_lock_click');}catch(ex){}
      var btn=$('ctaBtn');
      if(btn)btn.scrollIntoView({behavior:'smooth',block:'center'});
    });
  })();
}

/* ── Painel da conversa bloqueada (Instagram ou WhatsApp) ── */
function openLockSheet(c,app){
  c=c||{};
  var sh=$('lockSheet');sh.classList.toggle('wa',app==='wa');
  var pic=c.profile_pic_url||c.profile_pic_url_hd;
  $('lsAv').src=pic?proxyImg(pic):WA_DEFAULT_AV;
  $('lsName').textContent=app==='wa'?lvName(c.full_name||c.username):(c.full_name||c.username||'user');
  var s=String(c.username||c.full_name||'x'),h=0;for(var i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))>>>0;
  $('lsMsgs').textContent=12+(h%38);$('lsPh').textContent=1+((h>>>3)%6);$('lsAu').textContent=1+((h>>>7)%3);$('lsUnread').textContent=2+((h>>>11)%7);
  var w=$('lsWave');if(!w.childNodes.length){var x='';for(var k=0;k<34;k++)x+='<i style="height:'+(5+Math.round(Math.abs(Math.sin(k*1.3))*16))+'px"></i>';w.innerHTML=x;}
  sh.classList.add('open');vib([20]);
}
GS.closeLock=function(){if($('lockSheet'))$('lockSheet').classList.remove('open');};
if($('lsBtn'))$('lsBtn').addEventListener('click',function(){
  GS.closeLock();
  if(!D.email){EG.plan='complete';openEmailGate('cta');}else goCheckout('complete');
});

/* ── Photos ───────────────────────────────────── */
// Mídia íntima borrada do acervo, do gênero oposto ao alvo (mesma regra do CTA do lovetrackzap/lovetrackinsta)
// Rola até o plano Complete e destaca (sem ir ao checkout)
function focusPlan(src){
  vt('to_plans',{src:src});
  var pl=document.querySelector('.pl-full');
  if(!pl){toPlansPage();return;}
  pl.scrollIntoView({behavior:'smooth',block:'start'});
  pl.classList.remove('pl-hl');void pl.offsetWidth;pl.classList.add('pl-hl');
  setTimeout(function(){pl.classList.remove('pl-hl');},3600);
}
// o botão "Unlock stories" do visualizador chama focusPlan direto no onclick do HTML
window.focusPlan=focusPlan;
// Relatório → planos: sem e-mail, a captura vem antes (como a rolagem até os planos fazia na página única)
function toPlansPage(){
  if(!D.email){EG.plan=null;EG.toPlans=true;openEmailGate('cta');return;}
  nvGo('planos',false);
}
GS.closePhoto=function(){$('phView').classList.remove('on');};

// Álbum oculto: cada mídia com o que a torna suspeita (enviada a alguém, apagada, visualização única)
function buildPhotos(){
  var B='/insta-stalker/shared/imagens/';
  var men=['men1.jpg','men2.jpg','men3.jpg','men4.jpg','men5.jpg','men6.jpg','men7.jpg','men8.jpg'];
  var women=['1mulher.jpg','2mulher.jpg','3mulher.jpg','4mulher.jpg','5mulher.jpg','6mulher.jpg','7mulher.jpg','8mulher.jpg','9mulher.jpg','10mulher.jpg'];
  var scenes=['motel.png','motel3.jpg','motel5.jpg','car1.png','car2.png'];
  function shuf(a){a=a.slice();for(var i=a.length-1;i>0;i--){var j=Math.floor(Math.random()*(i+1)),t=a[i];a[i]=a[j];a[j]=t;}return a;}
  var ppl=shuf(D.gen==='female'?men:women).slice(0,6),sc=shuf(scenes).slice(0,3);
  var srcs=[ppl[0],ppl[1],sc[0],ppl[2],ppl[3],sc[1],ppl[4],sc[2],ppl[5]].map(function(f){return B+f;});
  var sus=filterPersonAccounts(D.contacts&&D.contacts.length?D.contacts:(D.followers||[]));
  var ph=D.ph||30,vids=Math.max(3,Math.round(ph/6));
  $('galCount').textContent=ph+' photos · '+vids+' videos · found in '+(D.gen==='male'?'his':'her')+' private archive';
  if((D.profile&&D.profile.is_private)||(D.waProfile&&!D.waProfile.picture))try{$('galPriv').style.display='';}catch(e){}
  var TM=['2:14 AM','11:52 PM','1:07 AM','Yesterday','3:41 AM','Sat 1:38 AM','Fri 10:16 PM','Yesterday','Tue 1:55 AM'];
  // f: dm (enviada a alguém) | del (apagada) | vo (visualização única); v: duração se for vídeo; x: marcada como íntima
  var TY=[{f:'dm',c:0,x:1},{f:'del',v:'0:23',x:1},{f:'vo'},{f:'dm',c:1,x:1},{f:'del'},{f:'vo',v:'0:41',x:1},{f:'dm',c:2},{f:'del',x:1},{f:'vo',x:1}];
  var items=srcs.map(function(s,i){var t=TY[i];return{src:s,f:t.f,c:sus[t.c],v:t.v,x:t.x,tm:TM[i]};});
  function tag(it){
    if(it.f==='del')return '<span class="tg del">🗑 Deleted</span>';
    if(it.f==='vo')return '<span class="tg vo">👁 View once</span>';
    var c=it.c,pc=c&&(c.profile_pic_url||c.profile_pic_url_hd);
    if(!c)return '<span class="tg">📤 Sent in DM</span>';
    return '<span class="tg">'+(pc?'<img src="'+proxyImg(pc)+'" onerror="this.remove()">':'')+'→ '+(c?lvName(c.full_name||c.username):'•••')+'</span>';
  }
  var grid=$('phGrid');
  function render(f){
    var list=f==='all'?items:items.filter(function(it){return it.f===f;});
    var rest=f==='all'?Math.max(0,ph+vids-list.length):Math.max(2,Math.round((ph+vids)/(f==='dm'?3:f==='del'?4:6))-list.length);
    grid.innerHTML='';
    list.forEach(function(it,i){
      var c=document.createElement('div');c.className='ph-cell'+(it.x?' x':'');c.setAttribute('data-k',items.indexOf(it));
      var last=i===list.length-1&&rest>0;
      c.innerHTML='<img src="'+it.src+'" onerror="this.style.display=\'none\'">'
        +(last?'<div class="more">+'+rest+'<small>more</small></div>':'<span class="ph-lk">🔒</span>'+tag(it)+(it.v?'<span class="vd">🎥 '+it.v+'</span>':'')+'<span class="tm">'+it.tm+'</span>'+(it.x?'<span class="fl">🔞</span>':''));
      grid.appendChild(c);
      setTimeout(function(){c.classList.add('vis');},(f==='all'?1400:60)+i*90);
    });
    grid.style.setProperty('--gh',grid.offsetHeight+'px');
    grid.classList.remove('gscan');void grid.offsetWidth;grid.classList.add('gscan');
  }
  render('all');
  document.querySelectorAll('#galTabs span').forEach(function(t){
    t.onclick=function(){
      document.querySelectorAll('#galTabs span').forEach(function(x){x.classList.remove('on');});
      t.classList.add('on');render(t.getAttribute('data-f'));vt('gallery_tab',{f:t.getAttribute('data-f')});
    };
  });
  // Toque na mídia: sem e-mail, a captura (armEmailGate) cuida; com e-mail, abre o visualizador
  if(!grid._phv){grid._phv=1;grid.addEventListener('click',function(e){
    var cell=e.target.closest&&e.target.closest('.ph-cell');if(!cell||!D.email)return;
    if(cell.querySelector('.more')){focusPlan('gallery_more');return;}
    var it=items[+cell.getAttribute('data-k')];if(!it)return;
    var P=D.profile||{},un=D.user||'target',c=it.c;
    var tAv=P.profile_pic_url?proxyImg(P.profile_pic_url_hd||P.profile_pic_url):WA_DEFAULT_AV;
    var ca=it.f==='dm'&&c?contactPic(c,+cell.getAttribute('data-k')):null;
    $('phvAv').src=ca?ca.src:tAv;$('phvAv').style.filter=ca&&ca.fake?'blur(4px)':'';
    $('phvName').textContent=it.f==='dm'&&c?'@'+un+' → '+lvName(c.full_name||c.username):'@'+un;
    $('phvAgo').textContent=it.tm;
    var tg=$('phvTag');tg.className='cfb'+(it.f==='del'?' del':'');tg.textContent=it.f==='del'?'Deleted':it.f==='vo'?'View once':'Sent in DM';
    $('phvImg').src=it.src;
    var kind=it.v?'video ('+it.v+')':'photo';
    $('phvT').textContent=it.f==='del'?'Deleted '+kind+' — recovered':it.f==='vo'?'View-once '+kind+' — captured':'Private '+kind+' sent in DM';
    $('phvTxt').textContent=it.f==='del'?'@'+un+' deleted this '+kind+' right after sending it. We recovered it from the archive.'
      :it.f==='vo'?'Meant to disappear after one view. Our scan saved a copy before it vanished.'
      :'Sent privately to '+(c?lvName(c.full_name||c.username):'someone')+' at '+it.tm+'.'+(it.x?' Flagged as intimate content.':'');
    $('phView').classList.add('on');vib([15]);vt('photo_open',{f:it.f});
  });}
  $('phvGo').onclick=function(){GS.closePhoto();setTimeout(function(){focusPlan('gallery');},250);};
}

/* ── WhatsApp do alvo no relatório ───────────── */
var WA_DEFAULT_AV='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="#6a7175"/><circle cx="40" cy="31" r="14" fill="#cfd4d6"/><path d="M14 72c3-15 14-22 26-22s23 7 26 22z" fill="#cfd4d6"/></svg>');
// Foto do alvo no Instagram; o WhatsApp sem foto pública usa ela (vsync wa_has_photo continua só com a foto real)
function igPic(){var P=D.profile||{},u=P.profile_pic_url||P.profile_pic_url_hd;return u?proxyImg(u):'';}
function waPic(){return (D.waProfile&&D.waProfile.picture)||igPic()||WA_DEFAULT_AV;}
function buildWaCard(){
  var card=$('waCard');if(!card||!D.phone)return;
  var wp=D.waProfile||{},who=D.gen==='male'?'his':'her';
  var ppl=filterPersonAccounts(D.contacts.length?D.contacts:D.followers);
  D.waChats=D.waChats||(18+(String(D.phone).length*3)%23);
  // Mesma tela de conversas do lovetrackzap: nome com só o início nítido, prévia borrada, etiquetas
  var MS=['You: are you alone now? 😏','delete this after reading','🎤 Voice message (0:41)','You: I miss you so much','📷 Photo','can you call me later?'];
  var TM=[hm(1,47),hm(23,12),hm(22,5),'Yesterday','Yesterday','Tue'];
  var TG=[['del','Deleted'],['ln','Late night'],['sus','Suspicious'],['del','Deleted'],null,['ln','Late night']];
  var UB=[4,2,7,0,0,1];
  var CHK='<svg viewBox="0 0 18 11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M1 6l3 3 6-7.5"/><path d="M7 9l1 1 7-8.5"/></svg>';
  var base=ppl.length>15?10:0,rows='';
  for(var i=0;i<6;i++){
    var c=ppl[(base+i)%Math.max(ppl.length,1)];
    var nm=c?String((c.full_name||c.username||'').split(/[\s|•]/)[0]):'Contact';
    var me=MS[i].indexOf('You:')===0;
    rows+='<div class="wai-row" data-i="'+(base+i)+'"><div class="av">'+contactImg(c,base+i)
      +(TG[i]&&TG[i][0]==='del'?'<span class="bdg" style="background:#EA0038;color:#fff">🗑</span>':'')+'</div>'
      +'<div class="bd"><div class="hd"><span class="nm zs-fake-name">'+nm.slice(0,3)+'<i>'+(nm.slice(3)||'•••')+'</i></span><span class="tm'+(UB[i]?' ur':'')+'">'+TM[i]+'</span></div>'
      +'<div class="pv">'+(me?CHK:'')+'<span class="tx">'+MS[i].replace('You: ','')+'</span>'+(UB[i]?'<span class="ub">'+UB[i]+'</span>':'')+'</div>'
      +(TG[i]?'<div class="tg"><span class="'+TG[i][0]+'">'+TG[i][1]+'</span></div>':'')+'</div></div>';
  }
  var unread=UB.filter(Boolean).length;
  card.innerHTML='<div class="wai-top"><span class="mn"><svg viewBox="0 0 4 16" fill="currentColor"><circle cx="2" cy="2" r="1.5"/><circle cx="2" cy="8" r="1.5"/><circle cx="2" cy="14" r="1.5"/></svg></span>'
    +'<span class="ac"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>'
    +'<span class="nw"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></span></span></div>'
    +'<div class="wai-ttl">Chats</div>'
    +'<div class="wai-me"><img id="waCardAv" src="'+waPic()+'" onerror="this.src=WA_DEFAULT_AV"><div><div class="n">'+fmtPhoneFull()+'</div><div class="s">● Session mirrored — '+who+' WhatsApp</div></div><span class="lk">🔒 LOCKED</span></div>'
    +'<div class="wai-search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>Search</div>'
    +'<div class="wai-flt"><span class="on">All</span><span>Unread<b>'+unread+'</b></span><span>Favorites</span><span>Groups</span><span>+</span></div>'
    +'<div class="wai-note">Showing only conversations with <b>suspicious activity</b>. '+(D.waChats*7+113)+' normal chats were filtered out.</div>'
    +rows+vnHtml(ppl[2%Math.max(ppl.length,1)])+'<div class="wai-more">🔒 '+Math.max(1,D.waChats-6)+' more suspicious chats hidden</div>';
  card.classList.remove('hid');$('waHead').style.display='';
  vnBind(card);
  card.querySelectorAll('.wai-row').forEach(function(r,i){
    setTimeout(function(){r.classList.add('vis');},200+i*160);
    // clique nas conversas do WA desabilitado
  });
  card.addEventListener('click',function(){if(!D.email)openEmailGate('locked');});
}
window.WA_DEFAULT_AV=WA_DEFAULT_AV;

/* ── Áudio interceptado: voz abafada sintetizada no navegador (sem arquivo), corta em 0:02 ── */
function vnHtml(c){
  var bars='';
  for(var b=0;b<34;b++)bars+='<i style="height:'+(5+Math.round(Math.abs(Math.sin(b*1.7)*13)+(b*7)%5))+'px"></i>';
  return '<div class="vn-wrap" id="vnBox"><div class="vn-k">🎤 Intercepted voice message · from '+(c?lvName(c.full_name||c.username):'•••')+' · '+hm(22,5)+'</div>'
    +'<div class="vn"><div class="vn-av">'+contactImg(c,2)+'<span>🎤</span></div>'
    +'<button class="vn-pl" id="vnPlay" aria-label="Locked" style="opacity:.5;pointer-events:none">🔒</button><div class="vn-w" id="vnWave">'+bars+'</div><span class="vn-t" id="vnT">0:41</span></div>'
    +'<div class="vn-lk on" id="vnLk"><b>🔒 Voice note locked</b><span>Unlock the full report to listen.</span></div></div>';
}
function vnSynth(dur,female){
  var AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
  var ctx=new AC();if(ctx.state==='suspended')ctx.resume();
  var t0=ctx.currentTime+.05,master=ctx.createGain();master.gain.value=.35;
  var lp=ctx.createBiquadFilter();lp.type='lowpass';lp.frequency.value=1000;lp.connect(master);master.connect(ctx.destination);
  var osc=ctx.createOscillator(),f0=female?205:118;osc.type='sawtooth';osc.frequency.setValueAtTime(f0,t0);
  for(var k=1;k<dur*3;k++)osc.frequency.linearRampToValueAtTime(f0*(.85+Math.random()*.35),t0+k/3);
  var f1=ctx.createBiquadFilter(),f2=ctx.createBiquadFilter(),env=ctx.createGain();
  f1.type=f2.type='bandpass';f1.Q.value=4;f2.Q.value=6;env.gain.setValueAtTime(0,t0);
  // sílabas: envelope + formantes mudando, com pausas curtas como fala
  var t=t0;while(t<t0+dur-.3){var L=.09+Math.random()*.16;
    f1.frequency.setValueAtTime((female?700:520)+Math.random()*400,t);f2.frequency.setValueAtTime((female?1500:1100)+Math.random()*700,t);
    env.gain.linearRampToValueAtTime(.9,t+.03);env.gain.linearRampToValueAtTime(.05,t+L);t+=L+(Math.random()<.2?.18:.03);}
  env.gain.linearRampToValueAtTime(0,t0+dur-.25);
  osc.connect(f1);osc.connect(f2);f1.connect(env);f2.connect(env);env.connect(lp);
  var nb=ctx.createBuffer(1,Math.floor(ctx.sampleRate*dur),ctx.sampleRate),nd=nb.getChannelData(0);for(var i=0;i<nd.length;i++)nd[i]=(Math.random()*2-1)*.05;
  var ns=ctx.createBufferSource();ns.buffer=nb;ns.connect(master);
  var gl=ctx.createOscillator(),gg=ctx.createGain();gl.type='square';gl.frequency.value=90;gg.gain.setValueAtTime(0,t0);
  [[.25,.22],[.16,.11],[.07,.03]].forEach(function(x){gg.gain.setValueAtTime(.22,t0+dur-x[0]);gg.gain.setValueAtTime(0,t0+dur-x[1]);});
  gl.connect(gg);gg.connect(master);
  osc.start(t0);ns.start(t0);gl.start(t0);osc.stop(t0+dur);gl.stop(t0+dur);
  setTimeout(function(){try{ctx.close();}catch(e){}},(dur+.6)*1000);
}
function vnBind(card){
  var box=$('vnBox'),vb=$('vnPlay');if(!box||!vb)return;
  box.addEventListener('click',function(e){e.stopPropagation();});
  vb.addEventListener('click',function(){
    if(vb._on)return;vb._on=1;vb.textContent='❚❚';vt('voice_play');
    try{vnSynth(2.6,oppGender(D.gen)==='female');}catch(e){}
    var bars=card.querySelectorAll('#vnWave i'),n=Math.round(bars.length*.15),st=Date.now();
    (function step(){
      var p=Math.min(1,(Date.now()-st)/2600),on=Math.round(p*n);
      for(var i=0;i<bars.length;i++)bars[i].classList.toggle('on',i<on);
      $('vnT').textContent='0:0'+Math.min(2,Math.floor(p*3));
      if(p<1){requestAnimationFrame(step);return;}
      vb.textContent='🔒';$('vnLk').classList.add('on');vib([30,40,30]);vt('voice_locked');
    })();
  });
  if($('vnGo'))$('vnGo').addEventListener('click',function(){focusPlan('voice');});
}

/* ── Inovações do relatório ───────────────────── */
function buildInnov(){
  var P=D.profile||{},un=D.user||'target',he=D.gen==='male'?'he':'she';
  var sus=filterPersonAccounts(D.contacts.length?D.contacts:D.followers);
  var real=sus.filter(function(c){return !c._fake;}),pool=real.length>=3?real:sus;
  function pic(c,i){return contactPic(c,i).src||WA_DEFAULT_AV;}
  function picBlur(c,i){return contactPic(c,i).fake?' style="filter:blur(6px);transform:scale(1.12)"':'';}
  function cn(c){return c?lvName(c.full_name||c.username):'•••';}
  var tAv=P.profile_pic_url?proxyImg(P.profile_pic_url_hd||P.profile_pic_url):WA_DEFAULT_AV;
  // Restaurar foto cacheada do alvo
  try{var cachedAv=ls('av_'+un);if(cachedAv)tAv=cachedAv;}catch(e){}
  var sd=0,su=String(un);for(var k=0;k<su.length;k++)sd=(sd*31+su.charCodeAt(k))>>>0;

  // Com quem mais conversa (pessoas reais primeiro)
  $('rankTitle').textContent='👥 Who @'+un+' talks to most';
  var PC=[34,22,15,9,6],base=180+(sd%140);
  // Seguidos recentes: a API devolve os seguidos do mais novo para o mais antigo, então a ordem é real
  try{
    var fol=readFollowing(),want=oppGender(D.gen);
    if(!P.is_private&&ls('stories_source')==='following'&&fol.length>=8&&window.InstaPeople){
      var rf=fol.slice(0,80).filter(function(c){return c&&(c.profile_pic_url||c.profile_pic_url_hd)&&!InstaPeople.isFake(c)&&InstaPeople.guessGender(c,true)===want;}).slice(0,4);
      if(rf.length>=2){
        var RL=['Newest follow','2nd newest','3rd newest','4th newest'];
        $('rfSub').innerHTML='Out of the <b>'+fmt(P.following_count||fol.length)+' accounts</b> @'+un+' follows, these are the newest '+(want==='female'?'women':'men')+' '+he+' started following.';
        $('rfList').innerHTML=rf.map(function(c,i){return '<div class="rf"><img src="'+pic(c,i)+'" style="filter:blur(6px);transform:scale(1.12)" onerror="this.src=WA_DEFAULT_AV"><div class="rf-b"><b class="zs-fake-name">'+cn(c)+'</b><small>'+RL[i]+' · from the real following list</small></div><span class="rf-tg'+(i===0?' n':'')+'">'+(i===0?'NEW':'RECENT')+'</span></div>';}).join('');
        $('rfFt').innerHTML='🔒 Exact dates, who followed back and their DMs — in Lifetime Access';
        $('rfCard').classList.remove('hid');
      }
    }
  }catch(e){}
  $('rankList').innerHTML=pool.slice(0,5).map(function(c,i){
    var bl='style="filter:blur(5px);user-select:none"';
    return '<div class="rk"><span class="rk-n">'+(i+1)+'</span><img src="'+pic(c,i)+'"'+picBlur(c,i)+' onerror="this.src=WA_DEFAULT_AV"><div class="rk-b"><div class="rk-t"><span class="zs-fake-name">'+cn(c)+'</span><small><span '+bl+'>'+Math.round(base*PC[i]/10)+' msgs</span> · <span '+bl+'>'+PC[i]+'%</span></small></div><div class="rk-bar"><i data-w="'+Math.round(PC[i]/PC[0]*100)+'"></i></div></div></div>';
  }).join('');
  setTimeout(function(){document.querySelectorAll('#rankList .rk-bar i').forEach(function(i){i.style.width=i.getAttribute('data-w')+'%';});},700);

  // Prévia grátis (só a 1ª palavra de cada mensagem nítida) + descriptografar que trava em 73%
  var c0=pool[0]||{};
  $('pvwCard').innerHTML='<div class="pvw-k"><span>🔓 FREE PREVIEW · 1 CONVERSATION</span><span>Instagram</span></div>'
    +'<div class="pvw-hd"><img src="'+pic(c0)+'" style="filter:blur(6px);transform:scale(1.12)" onerror="this.src=WA_DEFAULT_AV"><div><b style="filter:blur(4px);user-select:none">'+(c0.full_name||c0.username||'')+'</b><small>● Active now</small></div></div>'
    +'<div class="pvw-msgs"><div class="pm-t">Today 1:47 AM</div>'
    +'<div class="pm th">hey <span class="bl">are you still awake? can\u2019t stop thinking about</span></div>'
    +'<div class="pm me">stop <span class="bl">you know I can\u2019t talk when they\u2019re around 🙈</span></div>'
    +'<div class="pm th">babe <span class="bl">just delete this after, ok?</span></div>'
    +'<div class="pm me">ok <span class="bl">come here tomorrow, same place</span></div></div>'
    +'<div style="text-align:center;padding:12px 0 4px;font-size:12px;color:rgba(21,21,31,.54)">🔒 Full conversation locked — unlock in your report</div>';

  // Stories dos Close Friends (abrem num visualizador com a mídia borrada)
  var cf=sus.length>8?sus.slice(4,9):sus.slice(0,5),CFA=['42m','1h','3h','5h','9h'];
  $('cfList').innerHTML=cf.map(function(c,i){
    return '<div class="cf" data-i="'+i+'"><div class="cf-r"><img src="'+pic(c)+'" onerror="this.src=WA_DEFAULT_AV"></div><div class="cf-n zs-fake-name">'+String(c.full_name||c.username||'').split(/\s+/)[0]+'</div><div class="cf-t">'+CFA[i]+'</div></div>';
  }).join('');
  var IMG=D.gen==='female'?['men1','men2','men3','men4','men5','men6','men7','men8']:['1mulher','2mulher','3mulher','4mulher','5mulher','6mulher','7mulher','8mulher'];
  document.querySelectorAll('#cfList .cf').forEach(function(el){
    el.onclick=function(){
      var i=+el.getAttribute('data-i'),c=cf[i]||{};
      $('stvAv').src=pic(c);$('stvName').textContent=cn(c);$('stvAgo').textContent=CFA[i];
      $('stvImg').src='/insta-stalker/shared/imagens/'+IMG[(i+sd)%IMG.length]+'.jpg';
      $('stvTxt').textContent='Only shared with Close Friends — @'+un+' watched it '+(2+i)+' times.';
      var n=2+(i%3);$('stvBars').innerHTML=new Array(n+1).join('<span><i></i></span>');
      var b=$('stvBars').querySelector('i');b.style.transition='none';b.style.width='0';
      requestAnimationFrame(function(){b.style.transition='width 1.6s linear';b.style.width='100%';});
      $('stView').classList.add('on');vib([15]);vt('story_open');
    };
  });

  // Locais dos últimos 7 dias + pinos no mapa
  var g=null;try{g=JSON.parse(ls('userGeo')||'null');}catch(e){}
  var city=(g&&g.city)||'Location',kA=2+(sd%40)/10,kB=4+(sd%55)/10,kC=5+(sd%70)/10;
  function dist(km){return useMiles()?(km*0.621).toFixed(1)+' mi':km.toFixed(1)+' km';}
  var BL='style="filter:blur(5px);user-select:none;display:inline-block"';
  var LC=[
    ['❓','#ff3b30','<span '+BL+'>Unknown address</span>','Sat '+hm(2,14)+' · <span '+BL+'>'+dist(kA)+' away</span> · stayed 2h 40m','SUSPICIOUS'],
    ['🏨','#ff3b30','<span '+BL+'>Motel Paradise</span>','Wed '+hm(15,5)+' · <span '+BL+'>'+dist(kC)+' away</span> · 1h 12m','SUSPICIOUS'],
    ['🍸','#BB7808','<span '+BL+'>Lounge bar</span>','Fri '+hm(23,38)+' · <span '+BL+'>'+dist(kB)+' away</span>','LATE NIGHT'],
    ['🏠','#3b82f6','<span '+BL+'>'+city+'</span>','Most nights · home area',''],
    ['💼','#1A9A49','<span '+BL+'>Work area</span>','Mon–Fri · '+hm(9,0)+'–'+hm(18,0),'']
  ];
  $('locList').innerHTML=LC.map(function(x,i){
    return '<div class="lc-row"><span class="lc-ic" style="background:'+x[1]+'22">'+x[0]+'</span><div class="lc-tx"><b id="lcT'+i+'">'+x[2]+'</b><small id="lcS'+i+'">'+x[3]+'</small></div>'
      +(x[4]?'<span class="lc-tg" style="color:'+x[1]+';background:'+x[1]+'1a">'+x[4]+'</span>':'')+'</div>';
  }).join('');
  // Bairros reais em volta da cidade do lead, na distância e direção de cada ponto (reverse geocoding gratuito do navegador)
  if(g&&g.lat&&g.lon&&window.fetch){
    [[0,kA,(sd%360)],[1,kC,((sd>>3)%360)],[2,kB,((sd>>6)%360)]].forEach(function(p){
      var br=p[2]*Math.PI/180,la=+g.lat+p[1]*Math.cos(br)/111,lo=+g.lon+p[1]*Math.sin(br)/(111*Math.cos(g.lat*Math.PI/180));
      var ctl=window.AbortController?new AbortController():null;if(ctl)setTimeout(function(){ctl.abort();},4000);
      fetch('https://api.bigdatacloud.net/data/reverse-geocode-client?latitude='+la.toFixed(4)+'&longitude='+lo.toFixed(4)+'&localityLanguage=en',ctl?{signal:ctl.signal}:{})
        .then(function(r){return r.json();}).then(function(j){
          // Bairro vem em "informative" (ex.: "Houston Heights — human settlement"); "administrative" só tem condado/cidade
          var li=j.localityInfo||{},skip=[j.city,j.principalSubdivision,j.countryName,city];
          var inf=(li.informative||[]).filter(function(a){return a.name&&skip.indexOf(a.name)<0&&/settlement|neighbo|suburb|district|quarter|borough|barrio|bairro|quartier|stadtteil/i.test(a.description||'');});
          var adm=(li.administrative||[]).filter(function(a){return a.name&&skip.indexOf(a.name)<0&&(a.adminLevel||0)>=9;});
          inf.sort(function(a,b){return (b.order||0)-(a.order||0);});adm.sort(function(a,b){return (b.adminLevel||0)-(a.adminLevel||0);});
          var nb=(inf[0]&&inf[0].name)||(adm[0]&&adm[0].name)||(j.locality&&skip.indexOf(j.locality)<0&&j.locality)||'';
          if(!nb||nb.length>34)return;
          if(p[0]===0)$('lcT0').innerHTML='<span style="filter:blur(5px);user-select:none;display:inline-block">Unknown address — '+nb+'</span>';
          else{var el=$('lcS'+p[0]);el.innerHTML=el.innerHTML+' · <span style="filter:blur(5px);user-select:none;display:inline-block">'+nb+'</span>';}
        }).catch(function(){});
    });
  }
  try{
    var ovl=$('gpsCard').querySelector('div[style*="inset:0"]');
    [[24,38,'SAT '+hm(2,14)],[74,64,'WED '+hm(15,5)],[66,26,'FRI '+hm(23,38)]].forEach(function(p){
      var d=document.createElement('div');d.className='gpin';d.style.left=p[0]+'%';d.style.top=p[1]+'%';d.innerHTML='<span>'+p[2]+'</span><i></i>';ovl.appendChild(d);
    });
  }catch(e){}

  // Prévia do PDF de evidências
  var pages=10+Math.round((D.dms||20)/4);
  function pg(t){return '<div class="pdf-p"><div class="h">'+t+'</div><div class="l" style="width:90%"></div><div class="l" style="width:70%"></div><div class="s"></div><div class="l" style="width:85%"></div><div class="l" style="width:60%"></div><div class="s"></div><div class="l" style="width:75%"></div><div class="w">🔒</div></div>';}
  var dt=new Date().toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});
  $('pdfPages').innerHTML='<div class="pdf-p pdf-cv"><span class="st">CONFIDENTIAL</span><div class="h">EVIDENCE REPORT</div><img src="'+tAv+'" onerror="this.src=WA_DEFAULT_AV"><div class="u">@'+un+'</div><div class="t">'+(D.phone?'INSTAGRAM + WHATSAPP':'INSTAGRAM')+' · '+dt.toUpperCase()+'</div><div class="l" style="width:80%;margin:0 auto 3px"></div><div class="l" style="width:60%;margin:0 auto"></div></div>'
    +pg('DIRECT MESSAGES')+pg(D.phone?'WHATSAPP + LOCATIONS':'PHOTOS + LOCATIONS');
  setTimeout(function(){$('pdfPages').classList.add('open');},900);
  // Sumário: o começo legível, o resto some no borrado
  var dms=D.dms||20,p2=3+Math.max(3,Math.round(dms/7)),p3=p2+3,p4=p3+(D.phone?4:0),p5=p4+3,p6=p5+2;
  pages=Math.max(pages,p6+3);
  var TOC=[['Instagram DMs ('+dms+' conversations)',3],['Deleted messages ('+(D.del||5)+')',p2],D.phone?['WhatsApp chats ('+(D.waChats||20)+')',p3]:null,['Photos & videos ('+(D.ph||30)+')',p4],['Close Friends & secret accounts',p5],['Locations — last 7 days',p6],['Timeline of suspicious activity',pages-1]].filter(Boolean);
  $('pdfToc').innerHTML='<div class="k">CONTENTS</div>'+TOC.map(function(r,i){
    var bl=i<2?0:Math.min(4,(i-1)*1.3);
    return '<div class="r" style="'+(bl?'filter:blur('+bl+'px);':'')+'"><span>'+(i+1)+'. '+r[0]+'</span><span class="d"></span><b>p.'+r[1]+'</b></div>';
  }).join('')+'<div class="lk">🔒 '+(pages-2)+' of '+pages+' pages locked</div>';
  $('pdfMeta').textContent=pages+' pages · screenshots & timestamps';
  if($('ctaLocked'))$('ctaLocked').textContent=pages-2;
  if($('ctaDesc'))$('ctaDesc').textContent=dms+' chats, '+(D.del||5)+' deleted messages and '+(D.ph||30)+' photos from @'+un+' — with names, times and screenshots.';
  $('pdfPages').onclick=$('pdfToc').onclick=function(){focusPlan('pdf');};

  // Alerta ao vivo no topo (gira a cada 6s)
  var waAv=waPic();
  var LB=[[tAv,'<b>@'+un+'</b> is online now'],[pic(pool[0]),'Typing to <b>'+cn(pool[0])+'</b>…'],[pic(pool[1]),'<b>'+cn(pool[1])+'</b> sent a new message'],[tAv,'Watching <b>'+cn(pool[2])+'</b>\u2019s story'],D.phone?[waAv,'Online on <b>WhatsApp</b> right now']:null].filter(Boolean);
  var li=0,lb=$('liveBar');
  function tick(){var x=LB[li%LB.length];li++;lb.style.opacity='0';setTimeout(function(){lb.innerHTML='<i></i><img src="'+x[0]+'" onerror="this.src=WA_DEFAULT_AV"><span>'+x[1]+'</span>';lb.style.opacity='1';},300);}
  setTimeout(tick,2500);setInterval(tick,6000);
}
GS.closeStory=function(){$('stView').classList.remove('on');};

/* ── Oferta personalizada ─────────────────────── */
function buildOffer(){
  var p=D.profile||{},wp=D.waProfile||{},un=D.user||'target',he=D.gen==='male'?'he':'she';
  var h='';
  if(p.profile_pic_url)h+='<img class="av" src="'+proxyImg(p.profile_pic_url_hd||p.profile_pic_url)+'" onerror="this.remove()">';
  if(D.phone)h+='<img class="av wa" id="ofWaAv" src="'+waPic()+'" onerror="this.remove()">';
  h+='<div class="tx"><b>@'+un+'</b><br>'+(D.phone?'Instagram + WhatsApp '+lvPhone():'Instagram account')+'</div>';
  $('ofTarget').innerHTML=h;
  var dms=D.dms||0,wa=D.waChats||20,del=D.del||4,ph=D.ph||0;
  // Lifetime ($97): acesso completo à ferramenta
  var him=D.gen==='male'?'him':'her';
  var items=[
    ['🔓','Full access to LoveTrack AI'],
    ['💬','Real-time Instagram monitoring'],
    ['📱','Live conversations, calls & voice notes'],
    ['📸','Private photos & videos'],
    ['♾️','Unlimited profiles — scan anyone, anytime'],
    ['🛡️','60-day money-back guarantee']
  ].filter(Boolean);
  var BN=[['Close Friends & secret accounts','$39'],['Deleted Stories recovery','$37'],['Evidence PDF','$29']];
  $('ofList').innerHTML=items.map(function(x){
    return '<div class="li"><i>'+x[0]+'</i><div>'+x[1]+'</div></div>';
  }).join('')+'<div class="of-bn"><div class="of-bn-h">🎁 '+BN.length+' BONUSES INCLUDED<span>$105 FREE</span></div>'
    +BN.map(function(b){return '<div class="of-bn-r"><span>✓ '+b[0]+'</span><s>'+b[1]+'</s></div>';}).join('')+'</div>';
  // Quem aparece nas conversas, borrado: lembra o lead do que está pagando para ver
  var ppl=filterPersonAccounts(D.contacts&&D.contacts.length?D.contacts:(D.followers||[])).slice(0,5);
  var pw=$('plWho');
  if(ppl.length){
    pw.innerHTML='<div class="avs">'+ppl.map(function(c,i){return contactImg(c,i);}).join('')+'</div>'
      +'<div class="tx"><b>'+dms+' conversations</b> with these people — unlimited access with Lifetime</div>';
    pw.style.display='';
  }else pw.style.display='none';
  // Single Report ($47)
  if($('basicList'))$('basicList').innerHTML=[
    '<b>1 report, 1 time</b> — 1 Instagram profile OR 1 WhatsApp number',
    'Scan runs once — no future access',
    'Delivered to your email after payment',
    '7-day money-back guarantee'
  ].map(function(x){return '<li>✓ '+x+'</li>';}).join('');
  // Full Report ($67)
  if($('fullList'))$('fullList').innerHTML=[
    '<b>1 report, 1 time</b> — 1 Instagram profile + 1 WhatsApp number',
    'Both networks combined in one report',
    'Scan runs once — no future access',
    'Delivered to your email after payment',
    '30-day money-back guarantee'
  ].map(function(x){return '<li>✓ '+x+'</li>';}).join('');
  armExit();
}

/* ── Saída (mesmas regras do block-back.js + cta-exit.js do lovetrackinsta) ──
   Voltar fica preso o funil inteiro. No relatório: antes de ver o preço abre o aviso (preço cheio);
   depois de ver o preço abre a oferta de $39 (1x por sessão) e, se fechar, a barra "oferta ainda válida". */
function sget(k){try{return sessionStorage.getItem(k)||'';}catch(e){return '';}}
function sset(k,v){try{sessionStorage.setItem(k,v);}catch(e){}}
var EXI={saw:sget('vsl_price_seen')==='1',modal:sget('vsl_exit_modal')==='1',br:sget('vsl_br_shown')==='1'};
(function(){
  function trap(){try{history.pushState({vb:1,t:Date.now()},'',location.href);}catch(e){}}
  // O player da Vturb embrulha history.pushState e reinicia a cada chamada: nada de trava durante o vídeo
  // (no navegador do Instagram o vídeo travava no 1º quadro com o áudio rodando). A trava liga em armExit, no relatório.
  window.__vtrap=trap;
  window.addEventListener('popstate',function(){if(!nvReportPage())return;trap();exitIntent('back');});
  document.addEventListener('visibilitychange',function(){if(document.visibilityState==='visible'&&nvReportPage())trap();});
  var armedAt=Date.now()+2500;
  document.addEventListener('mouseout',function(e){if(Date.now()>armedAt&&!e.relatedTarget&&e.clientY<=0)exitIntent('mouse');});
  // Puxar a tela para baixo 2x no topo em 4s (1 puxão só é "atualizar" acidental)
  var ty=0,pulls=0,pullAt=0;
  document.addEventListener('touchstart',function(e){if(e.touches&&e.touches[0])ty=e.touches[0].clientY;},{passive:true});
  document.addEventListener('touchmove',function(e){
    if(!e.touches||!e.touches[0])return;
    if(e.touches[0].clientY-ty>120&&window.scrollY<10){ty=1e9;if(Date.now()-pullAt>4000)pulls=0;pulls++;pullAt=Date.now();if(pulls>=2){pulls=0;exitIntent('pull');}}
  },{passive:true});
})();
function exitIntent(how){
  if(!nvReportPage()){if(!exitIntent.vb){exitIntent.vb=1;vt('back_blocked',{how:how});}return;}
  if(D.leaving||goCheckout.busy)return;
  if(!EXI.saw){if(EXI.modal)return;EXI.modal=true;sset('vsl_exit_modal','1');showExitModal(how);return;}
  if(EXI.br)return;EXI.br=true;sset('vsl_br_shown','1');showBr(how);
}
function closeOverlays(){['emailGate','lockSheet','exitOv','stView','phView'].forEach(function(id){var e=$(id);if(e){e.classList.remove('on');e.classList.remove('open');}});}
function showExitModal(how){
  $('exUser').textContent='@'+(D.user||'target');
  $('exLost').innerHTML='🔒 <b>'+(D.dms||0)+' conversations</b>'+(D.phone?', <b>'+(D.waChats||20)+' WhatsApp chats</b>':'')+' and <b>'+(D.del||4)+' deleted messages</b> will be hidden again.';
  closeOverlays();openM('exitOv');vib([60,40,60]);vt('exit_shown',{how:how});
}
function showBr(how){
  var end=parseInt(ls('vsl_br_deadline')||'0',10);
  if(!end||end<Date.now()){end=Date.now()+10*60*1000;ls('vsl_br_deadline',String(end));}
  $('brUser').textContent='@'+(D.user||'target');
  $('brDms').textContent=D.dms||0;$('brDel').textContent=D.del||0;$('brPh').textContent=D.ph||0;
  closeOverlays();openM('brOv');vib([20,40,20]);vt('br_shown',{how:how});
  (function tick(){
    var left=Math.max(0,end-Date.now()),m=Math.floor(left/60000),s=Math.floor(left%60000/1000),t=(m<10?'0':'')+m+':'+(s<10?'0':'')+s;
    $('brTime').textContent=t;$('brBarT').textContent=t;
    if(left<=0){$('brBar').classList.add('hid');document.body.classList.remove('brb');return;}
    setTimeout(tick,1000);
  })();
}
GS.closeBr=function(){var e=$('brOv');if(e)e.classList.remove('on');if(parseInt(ls('vsl_br_deadline')||'0',10)>Date.now()){$('brBar').classList.remove('hid');document.body.classList.add('brb');}vt('br_skip');};
// "Viu o preço": botão do Complete 25% visível ou 25s no relatório
function armExit(){
  if(armExit.on)return;armExit.on=true;
  try{window.__vtrap();setTimeout(window.__vtrap,300);var g=false;['touchend','click'].forEach(function(ev){document.addEventListener(ev,function(){if(!g){g=true;window.__vtrap();}},{passive:true,capture:true});});}catch(e){}
  function mark(how){if(EXI.saw)return;EXI.saw=true;sset('vsl_price_seen','1');vt('price_seen',{how:how});}
  // Preço só existe na página dos planos
  var b=$('ctaBtn');if(!b)return;
  if('IntersectionObserver' in window){
    var io=new IntersectionObserver(function(es){es.forEach(function(en){if(en.isIntersecting&&en.intersectionRatio>=.25){mark('visible');try{io.disconnect();}catch(e){}}});},{threshold:[.25,.5]});
    io.observe(b);
  }
  setTimeout(function(){mark('time');},25000);
}
GS.closeExit=function(){var e=$('exitOv');if(e)e.classList.remove('on');};
window.addEventListener('beforeunload',function(){D.leaving=true;});

/* ── CTA ──────────────────────────────────────── */
function showCTA(){
  var card=$('ctaCard');if(card)card.classList.add('vis');
  if(D.name&&$('ctaName'))$('ctaName').textContent=D.name+', your report is ready.';
  // Links usam go-checkout (redirect server-side) em vez de URL direta.
  // O IC CAPI dispara no click handler (goCheckout) antes do redirect.
  document.querySelectorAll('[data-plan]').forEach(function(a){
    if(a.tagName!=='A')return;
    var plan=a.getAttribute('data-plan');
    var params=buildCheckoutParams(plan);delete params._dest;
    var qs='p='+encodeURIComponent(plan);
    for(var k in params){if(params[k])qs+='&'+encodeURIComponent(k)+'='+encodeURIComponent(params[k]);}
    a.href=buildCheckoutURL(plan);
  });
  startTimer();
}

// Escolha de plano: sem e-mail abre a captura (e depois vai ao checkout do plano); com e-mail vai direto
function choosePlan(plan){
  EG.plan=plan;try{ls('vslPlan',plan);}catch(e){}
  if(!D.email){openEmailGate('cta');return;}
  vt('plan',{plan:plan});
  goCheckout(plan);
}
document.addEventListener('click',function(e){
  var a=e.target.closest&&e.target.closest('[data-plan]');if(!a)return;
  e.preventDefault();
  var plan=a.getAttribute('data-plan');
  if(a.classList.contains('pl-up'))vt('upsell_link');
  if(a.id==='brBar')vt('br_bar_click');else if(a.closest('#brOv'))vt('br_claim',{plan:plan});
  closeM('exitOv');closeM('brOv');['stView','phView'].forEach(function(id){var x=$(id);if(x)x.classList.remove('on');});
  choosePlan(plan);
});
function goPlans(){var c=$('ctaCard');if(c)c.scrollIntoView({behavior:'smooth',block:'start'});}

// Mesmos parâmetros do checkout.js do lovetrackinsta: o postback da PerfectPay casa a venda
// com o lead/anúncio por vid/sck, e-mail, fbc/fbp e UTMs (UTMify exige o "|" cru)
var PRICE={gram:49,basic:49,full:49,complete:49,br:39,vip:297};
// Mesmo look-alike do checkout.js do lovetrackinsta: o servidor guarda esta variação em email_checkout para casar o Purchase
function zsEmailLookalike(e){if(!e||typeof e!=='string')return e;var a=e.indexOf('@');if(a<1)return e;var l=e.slice(0,a),d=e.slice(a);if(l.length<3)return e;var an=function(c){return /[a-z0-9]/i.test(c);};var m=Math.floor(l.length/2),f=-1;for(var x=0;x<l.length;x++){var L=m-x,R=m+x;if(L>=0&&an(l.charAt(L))){f=L;break;}if(R<l.length&&an(l.charAt(R))){f=R;break;}}if(f<0)return e;return l.slice(0,f)+l.charAt(f)+l.slice(f)+d;}
function buildCheckoutParams(plan){
  plan=CHECKOUT[plan]?plan:'gram';
  var params={_dest:CHECKOUT[plan],plan:plan};
  var cur=new URLSearchParams(location.search);
  var vid=ls('visitor_id');if(vid){params.vid=vid;params.sck=vid;}
  if(D.user)params.insta_user=D.user;
  if(D.name)params.name=D.name;
  if(D.email)params.email=zsEmailLookalike(D.email);
  ['utm_source','utm_medium','utm_campaign','utm_content','utm_term'].forEach(function(k){var v=cur.get(k)||ls('insta_'+k)||ls(k);if(v)params[k]=v;});
  var fbclid=cur.get('fbclid')||ls('insta_fbclid')||ls('fbclid_raw');if(fbclid)params.fbclid=fbclid;
  var atk=ls('adToken');if(atk)params.atk=atk;
  function ck(n){var m=document.cookie.match(new RegExp('(^| )'+n+'=([^;]+)'));return m?m[2]:null;}
  var fbc=ck('_fbc')||ls('_fbc'),fbp=ck('_fbp')||ls('_fbp');
  if(fbc){params.fbc=fbc;params.zs_fbc=fbc;}
  if(fbp){params.fbp=fbp;params.zs_fbp=fbp;}
  try{var aff=window.zsAffiliateRef&&window.zsAffiliateRef();if(aff&&aff.value){params.ref=aff.value;params.src=aff.value;}}catch(e){}params.aff_host=location.hostname;
  return params;
}
// Fallback: monta URL direto (caso o /api/go falhe)
function buildCheckoutURL(plan){
  plan=CHECKOUT[plan]?plan:'gram';
  var p=buildCheckoutParams(plan);delete p._dest;
  var url;try{url=new URL(CHECKOUT[plan]);}catch(e){return CHECKOUT.gram;}
  for(var k in p)if(p[k])url.searchParams.set(k,p[k]);
  return url.toString().replace(/%7C/gi,'|');
}
// Ida ao checkout via POST → 302 redirect (funciona no in-app browser do Instagram)
function goCheckout(plan){
  if(goCheckout.busy)return;goCheckout.busy=true;setTimeout(function(){goCheckout.busy=false;},2000);
  plan=CHECKOUT[plan]?plan:'gram';
  try{
    var cart={value:PRICE[plan]||0,currency:'USD',content_type:'product',content_ids:['lovetrack_'+plan],content_name:'LoveTrack '+plan,num_items:1};
    if(window.sendCAPIEvent&&window.newEventId)window.sendCAPIEvent('InitiateCheckout',cart,window.newEventId('ic'));
  }catch(e){}
  vt('checkout',{plan:plan});ls('checkout_plan',plan);ls('checkout_started_at',String(Date.now()));
  // Loading overlay
  var lo=document.createElement('div');
  lo.style.cssText='position:fixed;inset:0;z-index:9999;background:rgba(255,255,255,.95);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center;padding:24px';
  lo.innerHTML='<div style="width:42px;height:42px;border-radius:50%;border:4px solid rgba(20,20,40,.11);border-top-color:#C850C0;animation:spin .8s linear infinite"></div>'
    +'<div style="font-size:17px;font-weight:900;color:#15151F">Redirecting to secure checkout…</div>'
    +'<div style="font-size:13px;color:rgba(21,21,31,.585)">🔒 256-bit encrypted · Your data is safe</div>';
  document.body.appendChild(lo);
  ['https://go.centerpag.com','https://checkout.centerpag.com'].forEach(function(h){var l=document.createElement('link');l.rel='preconnect';l.href=h;document.head.appendChild(l);});
  // Redirect via servidor: URL curta pro nosso backend que 302 pro PerfectPay
  setTimeout(function(){
    var params=buildCheckoutParams(plan);
    delete params._dest;
    var qs='p='+encodeURIComponent(plan);
    for(var k in params){if(params[k])qs+='&'+encodeURIComponent(k)+'='+encodeURIComponent(params[k]);}
    location.href=buildCheckoutURL(plan);
  },300);
}
// ID analítico da visita, independente do visitor_id de atribuição e do checkout.
// Uma nova navegação inicia outra visita. Recarregar a mesma aba, voltar ou passar
// de uma etapa para a seguinte (nvGo) não inicia.
var nvVisit=(function(){
  var key='nvVisitV1',idle=30*60*1000,visit=null,visibleSince=document.hidden?null:Date.now();
  try{
    var nav=performance.getEntriesByType('navigation')[0],cont=!!(nav&&(nav.type==='reload'||nav.type==='back_forward'));
    if(Date.now()-parseInt(sessionStorage.getItem('nvNavAt')||'0',10)<120000)cont=true;
    sessionStorage.removeItem('nvNavAt');
    if(cont)visit=JSON.parse(sessionStorage.getItem(key));
  }catch(e){}
  function save(){try{sessionStorage.setItem(key,JSON.stringify(visit));}catch(e){}}
  function sample(){
    var now=Date.now();
    if(!visit||!/^nv_[a-z0-9-]{10,64}$/.test(visit.id)||!(now-visit.last<idle)){
      if(visit)visibleSince=document.hidden?null:now;
      visit={id:'nv_'+(window.crypto&&crypto.randomUUID?crypto.randomUUID():now.toString(36)+'-'+Math.random().toString(36).slice(2)),last:now,ms:0,seq:0};
    }
    if(visibleSince!==null)visit.ms+=Math.max(0,now-visibleSince);
    visibleSince=document.hidden?null:now;
    visit.last=now;visit.seq++;save();
    return {id:visit.id,seq:visit.seq,ms:visit.ms};
  }
  document.addEventListener('visibilitychange',function(){
    if(document.hidden){
      if(visit&&visibleSince!==null){visit.ms+=Math.max(0,Date.now()-visibleSince);save();}
      visibleSince=null;
    }else visibleSince=Date.now();
  });
  window.addEventListener('pagehide',function(){
    if(!visit||Date.now()-visit.last>=idle)return;
    var s=sample();visibleSince=null;
    // Passar para a próxima etapa (nvGo) não é sair: o painel mostra pagehide como "Saiu da página"
    var internal=false;try{internal=Date.now()-parseInt(sessionStorage.getItem('nvNavAt')||'0',10)<60000;}catch(e){}
    if(!internal)vsync({visit_end:s},true);
  });
  window.addEventListener('pageshow',function(e){
    if(e.persisted){visibleSince=document.hidden?null:Date.now();vt('resume');}
  });
  sample.isNew=function(){return !visit||!/^nv_[a-z0-9-]{10,64}$/.test(visit.id)||!(Date.now()-visit.last<idle);};
  return sample;
})();
// Etapas do VSL em funnel_events (funil próprio, não mistura com o lovetrackinsta)
function vt(ev,meta){
  try{
    var visit=nvVisit();
    var body=JSON.stringify({event:'vsl_'+ev,funnel:'insta_gram',step:ev,session_id:visit.id,
      visitor_id:ls('visitor_id')||'vsl_anon',page_url:location.href,
      metadata:Object.assign({funnel:'insta_gram',target:D.user||null,gen:D.gen||null},meta||{},{nv_seq:visit.seq,nv_visible_ms:visit.ms})});
    if(!navigator.sendBeacon||!navigator.sendBeacon('/api/t/event',new Blob([body],{type:'application/json'})))
      fetch('/api/t/event',{method:'POST',headers:{'Content-Type':'application/json'},body:body,keepalive:true}).catch(function(){});
  }catch(e){}
  try{
    var f={step:ev,target_gender:D.gen||undefined,ig_username:D.user||undefined,wa_phone:D.phone||undefined,wa_ddi:D.phoneDdi||undefined};
    var mm=/^video_(\d+)$/.exec(ev);if(mm)f.video_max_pct=+mm[1];if(ev==='end')f.video_max_pct=100;
    if(meta&&meta.plan&&(ev==='plan'||ev==='checkout'))f.plan_clicked=meta.plan;
    if(ev==='ig_submit'&&meta)f.ig_pasted_link=!!meta.pasted_link;
    if(ev==='checkout'&&meta&&meta.plan){try{f.data={checkout_url:buildCheckoutURL(meta.plan)};}catch(e){}}
    vsync(f,ev==='checkout');
  }catch(e){}
}
// Tudo o que o funil coleta vai para insta_vsl_leads (uma linha por visitor_id, completada a cada etapa)
function vsync(f,beacon){
  try{
    var vid=ls('visitor_id');if(!vid)return;
    var s=JSON.stringify(Object.assign({visitor_id:vid},f||{}));
    if(beacon&&navigator.sendBeacon&&navigator.sendBeacon('/api/insta-vsl/lead',new Blob([s],{type:'application/json'})))return;
    fetch('/api/insta-vsl/lead',{method:'POST',headers:{'Content-Type':'application/json'},body:s,keepalive:true}).catch(function(){});
  }catch(e){}
}
function vsyncAttribution(extra){
  var cur=new URLSearchParams(location.search);
  function ck(n){var m=document.cookie.match(new RegExp('(^| )'+n+'=([^;]+)'));return m?m[2]:null;}
  function g(k){return cur.get(k)||ls('insta_'+k)||ls(k)||undefined;}
  var aff=null;try{aff=window.zsAffiliateRef&&window.zsAffiliateRef();}catch(e){}
  var tz;try{tz=Intl.DateTimeFormat().resolvedOptions().timeZone;}catch(e){}
  vsync(Object.assign({
    fbclid:cur.get('fbclid')||ls('insta_fbclid')||ls('fbclid_raw')||undefined,
    fbc:ck('_fbc')||ls('_fbc')||undefined,fbp:ck('_fbp')||ls('_fbp')||undefined,
    utm_source:g('utm_source'),utm_medium:g('utm_medium'),utm_campaign:g('utm_campaign'),utm_content:g('utm_content'),utm_term:g('utm_term'),
    atk:ls('adToken')||undefined,affiliate_ref:(aff&&aff.value)||undefined,
    browser_lang:navigator.language||undefined,timezone:tz,screen:(screen.width&&screen.width+'x'+screen.height)||undefined
  },extra||{}));
}

function startTimer(){
  if(startTimer.on)return;startTimer.on=true;
  var key='gs_vsl_end';var end;
  try{end=parseInt(ls(key)||'0',10);}catch(e){end=0;}
  if(!end||end<Date.now()){end=Date.now()+10*60*1000;ls(key,end);}
  function tick(){var diff=Math.max(0,end-Date.now());var m=Math.floor(diff/60000),s=Math.floor((diff%60000)/1000);
  var str=(m<10?'0':'')+m+':'+(s<10?'0':'')+s;
  var e1=$('ctaTime'),e2=$('stickyTime'),e3=$('plTime');if(e1)e1.textContent=str;if(e2)e2.textContent='⏳ '+str;if(e3)e3.textContent=str;
  if(diff>0)requestAnimationFrame(tick);}tick();
}

/* ── Save lead ────────────────────────────────── */
// visitor_id + fbc/fbp ligam o lead ao Purchase do postback (match do CAPI e pixel por anúncio)
function saveLead(){
  try{var p=new URLSearchParams(location.search);
  function ck(n){var m=document.cookie.match(new RegExp('(^| )'+n+'=([^;]+)'));return m?m[2]:null;}
  fetch('/api/insta/lead',{method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({username_searched:D.user||'unknown',name:D.name,email:D.email,
  visitor_id:ls('visitor_id')||undefined,fbc:ck('_fbc')||ls('_fbc')||undefined,fbp:ck('_fbp')||ls('_fbp')||undefined,
  target_gender:D.gen,language:'en',funnel:'gram',
  utm_source:p.get('utm_source')||undefined,utm_medium:p.get('utm_medium')||undefined,
  utm_campaign:p.get('utm_campaign')||undefined,utm_content:p.get('utm_content')||undefined,
  utm_term:p.get('utm_term')||undefined})});}catch(e){}
}

/* ── Toasts ───────────────────────────────────── */
function startToasts(){
  function show(){var n=SOCIAL[Math.floor(Math.random()*SOCIAL.length)];var m=1+Math.floor(Math.random()*12);
  $('toast').textContent='🔔 '+n+' just unlocked a report — '+m+'m ago';$('toast').classList.add('vis');
  setTimeout(function(){$('toast').classList.remove('vis');},3500);}
  setTimeout(show,4000);setInterval(function(){if(Math.random()>.4)show();},12000);
}

/* ── Sticky CTA bar ──────────────────────────── */
function initStickyCta(){
  var cta=$('ctaCard'),bar=$('stickyCta');if(!cta||!bar)return;
  var obs=new IntersectionObserver(function(entries){
    bar.classList.toggle('vis',!entries[0].isIntersecting);
  },{threshold:0.05});
  obs.observe(cta);
}

/* ── Live target toast ───────────────────────── */
function startLiveToasts(){
  var el=$('liveToast');if(!el)return;
  var msgs=['🟢 @TGT just went online · right now','📲 @TGT is active on Instagram · right now','🟢 @TGT opened WhatsApp · just now','📸 @TGT viewed a story · moments ago'];
  var un=D.user||'target';
  function show(){
    el.textContent=msgs[Math.floor(Math.random()*msgs.length)].replace(/@TGT/g,'@'+un);
    el.classList.add('vis');
    setTimeout(function(){el.classList.remove('vis');},4000);
  }
  setTimeout(show,15000);
  setInterval(function(){if(Math.random()>.55)show();},25000);
}

/* ── Timer urgent mode ───────────────────────── */
function checkTimerUrgent(){
  var el=document.querySelector('.cta-timer');if(!el)return;
  setInterval(function(){
    var t=$('ctaTime');if(!t)return;
    var parts=t.textContent.split(':');var m=parseInt(parts[0]||'10');
    if(m<5)el.classList.add('urgent');
  },5000);
}

/* ── Gallery photo pulse stagger ─────────────── */
function staggerGallery(){
  var items=document.querySelectorAll('.ph-grid .gi');
  items.forEach(function(el,i){el.style.setProperty('--i',i);});
}

/* ── PIX badge removido — checkout PerfectPay não aceita PIX ── */
function addPixBadge(){}

/* ── "Someone unlocked @target" personalized toast ── */
function startPersonalizedSocial(){
  var el=$('ctaSocial');if(!el)return;
  var un=D.user||'target';
  var msgs=[
    'FMT people unlocked their report this week',
    'FMT reports generated today',
    'Someone just unlocked a report · FMTm ago'
  ];
  var idx=0;
  setInterval(function(){
    idx=(idx+1)%msgs.length;
    var n=2800+Math.floor(Math.random()*800);
    var m=1+Math.floor(Math.random()*8);
    el.textContent=msgs[idx].replace('FMT',idx===2?String(m):n.toLocaleString('en'));
  },8000);
}

/* ── Deleted messages countdown ──────────────── */
function addDeletedCountdown(){
  var dm=$('dmList');if(!dm)return;
  var d=document.createElement('div');
  d.style.cssText='margin:10px 0;padding:10px 12px;border-radius:10px;background:rgba(255,59,48,.06);border:1px solid rgba(255,59,48,.15);font-size:11px;color:rgba(255,29,29,.9);text-align:center';
  d.innerHTML='⏳ These deleted messages will be <b>permanently erased</b> in <b id="delTimer">--:--</b>';
  dm.parentElement.insertBefore(d,dm.nextSibling);
  function tick(){var t=$('ctaTime');if(t&&$('delTimer'))$('delTimer').textContent=t.textContent;requestAnimationFrame(tick);}tick();
}

/* ═══ PENTEST ANIMATION (event-driven) ═══════════ */
var PT={
  phases:{
    // Phase 0: page load (runs slowly on its own)
    boot:[
      {t:'> Initializing secure tunnel...',p:3},
      {t:'> Connecting to Sentinel API...',p:6},
      {t:'> ✓ Tunnel established',p:8}
    ],
    // Phase 1: triggered after name submitted
    afterName:[
      {t:'> Authenticating session...',p:12},
      {t:'> ✓ Identity verified',p:15}
    ],
    // Phase 2: triggered after gender selected
    afterGender:[
      {t:'> Scanning telecom backdoors...',p:20},
      {t:'> ✓ Vulnerability detected (SS7)',p:25},
      {t:'> Injecting payload into carrier...',p:30}
    ],
    // Phase 3: triggered after profile confirmed
    afterConfirm:[
      {t:'> ✓ Payload delivered',p:35},
      {t:'> Bypassing WhatsApp E2E encryption...',p:40},
      {t:'> Extracting session tokens...',p:45},
      {t:'> ✓ WhatsApp access granted',p:50},
      {t:'> Connecting to Instagram servers...',p:55},
      {t:'> Bypassing 2FA verification...',p:60},
      {t:'> ✓ Instagram access granted',p:65},
      {t:'> Scanning message database...',p:70},
      {t:'> Decrypting media files...',p:75},
      {t:'> Mapping GPS coordinates...',p:80},
      {t:'> ✓ Location history loaded (60 days)',p:85},
      {t:'> Analyzing behavioral patterns...',p:88},
      {t:'> Cross-referencing contacts...',p:91},
      {t:'> Calculating infidelity risk...',p:93}
    ],
    // Phase 4: triggered when VSL ends
    done:[
      {t:'> ✓ Full scan complete',p:95}
    ]
  },
  queue:[],running:false,
  wrap:null,bar:null,pct:null,

  init:function(){
    this.wrap=$('ptLines');this.bar=$('ptBar');this.pct=$('ptPct');
    // Não inicia nada — fica escondido até confirmar perfil
    if($('pentest'))$('pentest').style.display='none';
  },
  start:function(){
    $('pentest').style.display='';
    this.enqueue('boot',400);
  },
  enqueue:function(phase,baseDelay){
    var items=this.phases[phase];if(!items)return;
    var self=this;
    items.forEach(function(l,i){self.queue.push({l:l,delay:baseDelay||800});});
    if(!this.running)this.drain();
  },
  drain:function(){
    if(!this.queue.length){this.running=false;return;}
    this.running=true;
    var item=this.queue.shift();
    var self=this;
    setTimeout(function(){
      self.show(item.l);
      self.drain();
    },item.delay);
  },
  show:function(l){
    var div=document.createElement('div');
    div.style.opacity='0';div.style.transition='opacity .4s';
    div.textContent=l.t;
    if(l.t.indexOf('✓')>-1) div.style.color='var(--green)';
    this.wrap.appendChild(div);
    requestAnimationFrame(function(){div.style.opacity='1';});
    while(this.wrap.children.length>3) this.wrap.removeChild(this.wrap.firstChild);
    this.bar.style.width=l.p+'%';this.pct.textContent=l.p+'%';
  }
};
PT.init();

/* ═══ HAPTIC VIBRATION ═══════════════════════════ */
function vib(pattern){
  try{if(navigator.vibrate)navigator.vibrate(pattern);}catch(e){}
}

/* ═══ NOTIFICATION BANNERS (during VSL) ══════════ */
var NOTIFS=[
  {icon:'📸',title:'New photo detected',text:'Photo shared with unknown contact'},
  {icon:'💬',title:'Message intercepted',text:'New conversation started 2 min ago'},
  {icon:'🗑️',title:'Deleted message caught',text:'Message deleted after 8 seconds'},
  {icon:'📍',title:'Location update',text:'Device moved to new location'},
  {icon:'🎤',title:'Voice note detected',text:'0:34 audio sent to contact'},
  {icon:'🌙',title:'Late night activity',text:'Device active at unusual hours'},
  {icon:'📱',title:'App switch detected',text:'Target opened messaging app'}
];
var notifActive=false;
function showNotifBanner(){
  if(notifActive)return;
  var n=NOTIFS[Math.floor(Math.random()*NOTIFS.length)];
  $('notifIcon').textContent=n.icon;
  $('notifTitle').textContent=n.title;
  $('notifText').textContent=n.text;
  notifActive=true;
  $('notifBanner').classList.add('vis');
  vib([50,30,50]);
  setTimeout(function(){
    $('notifBanner').classList.remove('vis');
    notifActive=false;
  },3500);
}
// Start notification banners after profile is confirmed
/* ═══ ILHA AO VIVO (popups sobre o VSL sem pausar) ═══ */
var Live={
  q:[],busy:false,feedOn:false,
  push:function(fn,delay){var s=this;setTimeout(function(){s.q.push(fn);s.next();},delay||0);},
  vslOver:function(){return !D.v||(D.v.duration&&D.v.currentTime>=D.v.duration-3);},
  next:function(){
    var s=this;
    if(s.busy||!s.q.length)return;
    if(s.vslOver()){s.q=[];return;}
    var dm=$('dmOverlay');
    // espera: modal aberto (VSL pausado) ou Direct sobre o vídeo
    if(D.v.paused||(dm&&dm.style.display==='flex'&&dm.style.opacity!=='0')){setTimeout(function(){s.next();},1500);return;}
    var it=s.q.shift()();if(!it){s.next();return;}
    s.busy=true;
    var el=$('isl'),av=it.img?'<img src="'+it.img+'" onerror="this.outerHTML=\'<div class=ia>'+(it.icon||'🔓')+'</div>\'">':'<div class="ia">'+(it.icon||'🔓')+'</div>';
    el.innerHTML='<div class="isl-av">'+av+(it.badge?'<span class="ib" style="background:'+it.badge[0]+'">'+it.badge[1]+'</span>':'')+'</div>'
      +'<div class="isl-tx"><div class="isl-t">'+it.t+'</div><div class="isl-s">'+it.s+'</div></div>'
      +'<div class="isl-r'+(it.red?' red':'')+'"><i></i>'+(it.r||'LIVE')+'</div>'
      +'<div class="isl-prog"><b id="islBar"></b></div>';
    var dur=it.dur||4200;
    requestAnimationFrame(function(){el.classList.add('on');
      var b=$('islBar');b.style.transition='width '+(dur-500)+'ms linear';requestAnimationFrame(function(){b.style.width='100%';});});
    try{vib(it.red?[20,40,20]:[15]);}catch(e){}
    setTimeout(function(){el.classList.remove('on');},dur);
    setTimeout(function(){s.busy=false;s.next();},dur+800);
  }
};
var IG_B=['linear-gradient(45deg,#f09433,#dc2743,#bc1888)','✉'],WA_B=['#1A9649','✓'];
function lvWho(){return D.gen==='male'?'his':'her';}
function lvCensor(s){s=String(s||'').split(/[\s|•]/)[0];return s.length<=3?s+'•••':s.slice(0,3)+'•••';}
function leadCC(){var c=String(ls('userCountryCode')||'').toUpperCase();return c||(D.phoneDdi==='1'?'US':'');}
function useMiles(){return /^(US|GB|LR|MM)$/.test(leadCC());}
function use12h(){return /^(US|CA|AU|NZ|PH|IN|PK|EG|SA)$/.test(leadCC());}
function hm(h,m){var mm=(m<10?'0':'')+m;return use12h()?(h%12||12)+':'+mm+' '+(h<12?'AM':'PM'):(h<10?'0':'')+h+':'+mm;}
// Nome censurado + inicial do sobrenome: dois "Leonardo" viram "Leo••• R." e "Leo••• P."
function lvName(s){var t=String(s||'').replace(/[|•]/g,' ').trim().split(/\s+/),l=t.length>1?t[t.length-1].replace(/[^A-Za-zÀ-ÿ]/g,''):'';return lvCensor(t[0])+(l?' '+l.charAt(0).toUpperCase()+'.':'');}
function lvPhone(){var p=String(D.phone||'');return p?((D.phoneFlag?D.phoneFlag+' ':'')+'+'+(D.phoneDdi||p.slice(0,2))+' ••••• '+p.slice(-4)):'';}
function lvPerson(i){var l=filterPersonAccounts(D.contacts.length?D.contacts:D.followers);return l.length?l[i%l.length]:null;}
function lvPic(c){var u=c&&(c.profile_pic_url||c.profile_pic_url_hd);return u?proxyImg(u):'';}

// Depois de confirmar o WhatsApp
function liveWa(){
  var wp=D.waProfile||{};
  Live.push(function(){return{img:(D.waProfile&&D.waProfile.picture)||WA_DEFAULT_AV,icon:'💬',badge:WA_B,t:'Inside '+lvWho()+' WhatsApp ✓',s:lvPhone()+' · session mirrored',r:'IN'};},2500);
  if(!wp.picture)Live.push(function(){return D.waProfile&&D.waProfile.picture?null:{img:WA_DEFAULT_AV,icon:'🔒',badge:WA_B,t:D.waMode==='hidden'?'Privacy mode bypassed ✓':'Hidden profile photo located',s:D.waMode==='hidden'?'Number hidden from lookups · connected anyway':'Blocked for strangers · unlocks in your report',r:'BYPASS',red:true};},12000);
  Live.push(function(){return{icon:'📥',badge:WA_B,t:'Syncing WhatsApp chats…',s:(18+(String(D.phone).length*3)%23)+' conversations · media included',r:'SYNC'};},22000);
  Live.push(function(){return{img:(D.waProfile&&D.waProfile.picture)||WA_DEFAULT_AV,icon:'🟢',badge:WA_B,t:'"Last seen" bypassed',s:'You\'ll see when '+(D.gen==='male'?'he':'she')+'\'s online — even hidden',r:'ON'};},48000);
}
// Depois de confirmar o Instagram: login + feed contínuo até o fim do VSL
function startNotifBanners(){
  var p=D.profile||{},un=D.user||'target';
  Live.push(function(){return{img:p.profile_pic_url?proxyImg(p.profile_pic_url_hd||p.profile_pic_url):'',icon:'📸',badge:IG_B,t:'Logged into @'+un,s:'No login alert sent · 2FA bypassed ✓',r:'IN'};},1800);
  if(p.is_private)Live.push(function(){return{icon:'🔓',badge:IG_B,t:'Private account bypassed',s:fmt(p.media_count||0)+' followers-only posts · stories · following list',r:'BYPASS',red:true};},7000);
  if(Live.feedOn)return;Live.feedOn=true;
  var geo=null;try{geo=JSON.parse(ls('userGeo')||'null');}catch(e){}
  var city=geo&&geo.city;
  var feed=[
    function(){var c=lvPerson(0);return c&&{img:lvPic(c),badge:IG_B,t:'New DM: '+lvName(c.full_name||c.username)+' → @'+un,s:'🔒 Message hidden · sent 2 min ago',r:'NEW',red:true};},
    function(){var c=lvPerson(1);return{icon:'🗑️',t:(3+(D.del||4)%5)+' deleted messages recovered',s:'Conversation with '+(c?lvName(c.full_name||c.username):'•••')+' · last night',r:'FOUND'};},
    function(){return city&&{icon:'📍',t:'Location locked: '+city,s:'Last active 6 min ago · ±1.2 km',r:'GPS'};},
    function(){var c=lvPerson(2);return c&&{img:lvPic(c),badge:WA_B,t:'Voice note intercepted 🎤 0:41',s:'WhatsApp · from '+lvName(c.full_name||c.username),r:'NEW',red:true};},
    function(){return{icon:'📸',badge:IG_B,t:'Hidden archive unlocked',s:(D.ph?Math.max(6,Math.round(D.ph/9)):12)+' archived photos & stories',r:'FOUND'};},
    function(){var c=lvPerson(3);return c&&{img:lvPic(c),badge:IG_B,t:'"Close Friends" list found',s:'3 people · '+lvName(c.full_name||c.username)+' is on it',r:'FOUND',red:true};},
    function(){var c=lvPerson(4);return{img:p.profile_pic_url?proxyImg(p.profile_pic_url_hd||p.profile_pic_url):'',icon:'🟢',badge:IG_B,t:'@'+un+' is online now',s:'Typing to '+(c?lvName(c.full_name||c.username):'someone')+'…',r:'LIVE',red:true};}
  ];
  var i=0;
  function loop(){
    if(Live.vslOver())return;
    Live.push(feed[i%feed.length]);i++;
    setTimeout(loop,17000+Math.floor(Math.random()*6000));
  }
  setTimeout(loop,14000);
}

/* ═══ REPORT AUTO-DELETE TIMER ═══════════════════ */
function startReportTimer(){
  var key='gs_report_end';var end;
  try{end=parseInt(ls(key)||'0',10);}catch(e){end=0;}
  if(!end||end<Date.now()){end=Date.now()+15*60*1000;ls(key,end);}
  function tick(){
    var diff=Math.max(0,end-Date.now());
    var m=Math.floor(diff/60000),s=Math.floor((diff%60000)/1000);
    var str=(m<10?'0':'')+m+':'+(s<10?'0':'')+s;
    var e1=$('reportTimer');if(e1)e1.textContent=str;
    if(diff>0)requestAnimationFrame(tick);
  }
  tick();
}

/* ═══ TYPING INDICATOR ═══════════════════════════ */
function addTypingIndicator(){
  var list=$('dmList');if(!list||!list.children.length)return;
  // Add to the first DM card
  var first=list.children[0];
  if(!first)return;
  var preview=first.querySelector('.cv-prev');
  if(preview){
    setTimeout(function(){
      preview.innerHTML='<span class="ty">typing…</span>';
      vib([30]);
    },2000);
  }
}

/* ═══ SOUND EFFECTS ══════════════════════════════ */
// Som só depois de interação (toque/clique): sem isso o iOS e o Android bloqueiam o AudioContext
// e o navegador mostra "Audio autoplay was blocked". Sons automáticos (notificações, prova social) ficam mudos.
var audioCtx=null,audioAllowed=false;
(function(){var on=function(){audioAllowed=true;document.removeEventListener('touchend',on);document.removeEventListener('click',on);};document.addEventListener('touchend',on,{passive:true,capture:true});document.addEventListener('click',on,{capture:true});})();
function playTone(freq,dur,vol){
  try{
    if(!audioAllowed)return;
    if(!audioCtx)audioCtx=new(window.AudioContext||window.webkitAudioContext)();
    var o=audioCtx.createOscillator(),g=audioCtx.createGain();
    o.type='sine';o.frequency.value=freq;
    g.gain.value=vol||0.03;
    o.connect(g);g.connect(audioCtx.destination);
    o.start();g.gain.exponentialRampToValueAtTime(0.001,audioCtx.currentTime+(dur||0.15));
    o.stop(audioCtx.currentTime+(dur||0.15));
  }catch(e){}
}
// Sons automáticos desligados: só atrapalham no mobile. O áudio da nota de voz (vnSynth) usa AudioContext direto.
function notifSound(){}

/* ═══ ETAPA SALVA (retomada após minimizar/recarregar) ═══ */
function saveStep(step){try{sessionStorage.setItem('nvStep',step);localStorage.setItem('nvStep',step);localStorage.setItem('nvStepAt',String(Date.now()));}catch(e){}}
function savedStep(){try{return sessionStorage.getItem('nvStep')||localStorage.getItem('nvStep')||'';}catch(e){return '';}}

/* ═══ INÍCIO DE CADA PÁGINA ══════════════════════ */
// Relatório já gerado: as páginas anteriores mandam de volta para ele (voltar não refaz a varredura)
function nvForward(){
  var s=savedStep();
  if(NV_ORDER[NV_PAGE]<NV_ORDER.relatorio&&NV_ORDER[s]>=NV_ORDER.relatorio&&nvStepOk()&&D.user&&D.profile){nvGo(s,true);return true;}
  return false;
}
function bootAlvo(){
  if(!nvStepOk()){nvReset();}
  if(nvForward())return;
  saveStep('alvo');
  if($('viewers'))$('viewers').textContent=(800+Math.floor(Math.random()*700)).toLocaleString('en-US')+' scans completed today';
  if(!D.gen){document.documentElement.classList.remove('nv-r');return;}
  // Gênero já escolhido (voltou do pentest ou o Instagram recarregou a aba): direto no campo que falta
  nvGenderTexts();setStep(1);
  $('p-vsl').classList.add('nv-away');document.documentElement.classList.remove('nv-r');
  if(D.user&&D.profile){
    D.done[3]=true;setStep(2);nvKeepFollowers();
    if(D.phoneLocal&&$('iPhone'))$('iPhone').value=D.phoneLocal;
    openM('mWa');return;
  }
  if(D.user&&$('iUser'))$('iUser').value=D.user;
  openM('m3');
}
// A coleta de seguidos morre na troca de página: se não terminou, recomeça na página seguinte
function nvKeepFollowers(){
  if(D.followersReady)return;
  document.addEventListener('DOMContentLoaded',function(){try{fetchFollowersBackground();}catch(e){D.followersReady=true;}});
}
function nvTargetReady(){return D.gen&&D.user&&D.profile;}
function bootPentest(){
  if(!nvTargetReady()){nvGo('alvo',true);return;}
  if(nvForward())return;
  saveStep('pentest');setStep(3);nvKeepFollowers();
  nvPentest(function(){nvGo('instagram',true);});
}
// Interceptação + varredura (sem campos): o Instagram é pedido no alvo, antes do WhatsApp
function bootInstagram(){
  if(!nvTargetReady()){nvGo('alvo',true);return;}
  if(nvForward())return;
  saveStep('instagram');setStep(3);D.done[2]=D.done[3]=D.done['wa']=true;
  nvKeepFollowers();
  document.addEventListener('DOMContentLoaded',function(){
    // Espera até 8s pelos seguidos (a coleta começou na alvo.html e pode ter sido cortada pela troca de página)
    var t0=Date.now();
    (function wait(){
      if(D.followersReady||(D.contacts&&D.contacts.length>=4)||Date.now()-t0>8000){
        loadSuspects();D.followers=readFollowing();nvCounts(false);
        nvIntercept('ig',function(){nvScan();});
        return;
      }
      setTimeout(wait,300);
    })();
  });
}
function nvReportReady(){
  nvCounts(false);
  if(!D.contacts.length&&!(window.InstaPeople&&loadSuspects()))D.contacts=(D.followers||[]).slice(0,8);
}
function bootRelatorio(){
  if(!D.user||!D.profile){nvGo('instagram',true);return;}
  saveStep('relatorio');setStep(4);
  document.addEventListener('DOMContentLoaded',function(){
    var res=$('p-res');
    try{
    nvReportReady();
    window.scrollTo(0,0);
    renderResults();nvSave();
    }catch(e){console.error('bootRelatorio:',e);}
    requestAnimationFrame(function(){if(res)res.style.opacity='1';});
    // Gate logo na abertura: a pessoa vê o topo com os números e o popup sobe
    if(!D.email)setTimeout(function(){if(!D.email&&!EG.autoShown){EG.autoShown=true;openEmailGate('load');}},1200);
    var go=$('ctaGo');if(go)go.addEventListener('click',function(e){e.preventDefault();vt('to_plans',{src:'report_cta'});toPlansPage();});
  });
}
function bootPlanos(){
  if(!D.user||!D.profile){nvGo('instagram',true);return;}
  saveStep('planos');
  document.addEventListener('DOMContentLoaded',function(){
    try{nvReportReady();
    buildOffer();}catch(e){console.error('bootPlanos:',e);}
    if(D.email)showCTA();else startTimer();
    var res=$('p-res'),card=$('ctaCard');
    requestAnimationFrame(function(){res.style.opacity='1';});
    setTimeout(function(){if(card)card.classList.add('vis');},150);
    if($('ctaSocial'))$('ctaSocial').textContent=(2800+Math.floor(Math.random()*1200)).toLocaleString('en-US')+' people unlocked their report this week';
    armEmailGate();startToasts();startLiveToasts();checkTimerUrgent();addPixBadge();startPersonalizedSocial();
    // Auto-scroll para #lifetime removido — lead deve ver os 3 planos de cima pra baixo
  });
}

/* ═══ BOOT ═══════════════════════════════════════ */
// A abertura conta uma vez por visita: na entrada (index) ou na primeira página de uma visita nova
var nvEntry=NV_PAGE==='index'||nvVisit.isNew();
if(NV_PAGE!=='index')nvLoad();
if(nvEntry)vt('view',{ref:document.referrer?document.referrer.split('/')[2]:null});
({alvo:bootAlvo,pentest:bootPentest,instagram:bootInstagram,relatorio:bootRelatorio,planos:bootPlanos}[NV_PAGE]||function(){})();
// Voltar com a página congelada na memória (bfcache): as etapas de entrada recomeçam pela regra de cada página
window.addEventListener('pageshow',function(e){
  if(!e.persisted)return;
  D.leaving=false;goCheckout.busy=false;
  if(!nvReportPage())location.reload();
});
// Guarda UTMs/fbclid do anúncio (o checkout usa mesmo se a URL perder a query)
try{var q0=new URLSearchParams(location.search);['utm_source','utm_medium','utm_campaign','utm_content','utm_term','fbclid'].forEach(function(k){var v=q0.get(k);if(v)ls('insta_'+k,v);});}catch(e){}
// landing_url/referrer só na entrada: nas etapas seguintes o referrer é a página anterior do próprio funil
// Presell: tudo visível em menos de meio segundo (quem vem do anúncio decide em 1–2 s)
(function(){
  // Mesmo prazo do pentest e da oferta de saída: recarregar não volta para 15:00
  var cd=$('psCd');if(cd){
    var end=parseInt(ls('vsl_br_deadline')||'0',10);if(!end||end<Date.now()){end=Date.now()+15*60*1000;ls('vsl_br_deadline',String(end));}
    (function tickCd(){var l=Math.max(0,end-Date.now()),m=Math.floor(l/60000),s=Math.floor(l%60000/1000);cd.textContent=m+':'+(s<10?'0':'')+s;if(l>0)setTimeout(tickCd,1000);})();
  }
  // Prova social: nomes no idioma do lead; cidades só na lista em inglês (a cidade do IP erra)
  var pse=$('psSocial');if(pse){
    var PSN=window.__ZS_VPATH?SOCIAL:['Jessica from Texas','Emma from London','Sarah from Toronto','Olivia from Sydney','Ashley from Florida','Megan from Ohio','Chloe from Manchester','Emily from California'];
    var psi=Math.floor(Math.random()*PSN.length);
    (function psShow(){var nm=PSN[psi%PSN.length],dm=1+Math.floor(Math.random()*12),msgs=15+Math.floor(Math.random()*35);
      pse.style.opacity='0';setTimeout(function(){pse.textContent='\ud83d\udd14 '+nm+' just found '+msgs+' deleted messages \u2014 '+dm+'m ago';pse.style.opacity='1';},300);
      psi++;setTimeout(psShow,5000);})();
  }
})();
setTimeout(function(){if(nvEntry)vsyncAttribution({landing_url:location.href,referrer:document.referrer||undefined,data:{funnel:'gram'}});
  // Prova social na abertura
  (function proof(){var el=$('nvProof');if(!el)return;var i=0;
    function show(){var n=SOCIAL[i%SOCIAL.length];var m=1+Math.floor(Math.random()*12);
      el.style.opacity='0';setTimeout(function(){el.textContent='🔔 '+n+' just unlocked a report — '+m+'m ago';el.style.opacity='1';},400);
      i++;setTimeout(show,5000);
    }setTimeout(show,2500);})();},1200);
setTimeout(function(){vsyncAttribution();},6000);

// Geolocation por IP: ipapi.co (igual lovetrackzap.com) com reservas — o plano grátis bloqueia por limite
(function(){
  try{var c=JSON.parse(ls('userGeo')||'null');if(c&&(c.lat||c.lon))return;}catch(e){}
  var SOURCES=[
    {url:'https://ipapi.co/json/',map:function(d){return d&&!d.error&&{city:d.city,region:d.region,cc:d.country_code,lat:d.latitude,lon:d.longitude};}},
    {url:'https://ipwho.is/',map:function(d){return d&&d.success&&{city:d.city,region:d.region,cc:d.country_code,lat:d.latitude,lon:d.longitude};}},
    {url:'https://get.geojs.io/v1/ip/geo.json',map:function(d){return d&&{city:d.city,region:d.region,cc:d.country_code,lat:parseFloat(d.latitude),lon:parseFloat(d.longitude)};}},
    {url:'https://freeipapi.com/api/json',map:function(d){return d&&{city:d.cityName,region:d.regionName,cc:d.countryCode,lat:d.latitude,lon:d.longitude};}}
  ];
  (async function(){
    for(var i=0;i<SOURCES.length;i++){
      try{
        var ctl=new AbortController();var to=setTimeout(function(){ctl.abort();},4000);
        var r=await fetch(SOURCES[i].url,{signal:ctl.signal});clearTimeout(to);
        if(!r.ok)continue;
        var g=SOURCES[i].map(await r.json());
        if(!g||!(g.lat||g.lon))continue;
        ls('userGeo',JSON.stringify({city:g.city||'',country:g.cc||'',lat:g.lat,lon:g.lon}));
        ls('userCity',g.city||'');ls('userState',g.region||'');ls('userCountryCode',g.cc||'');
        vsync({country_code:g.cc||undefined,region:g.region||undefined,city:g.city||undefined,data:{geo_lat:g.lat||undefined,geo_lon:g.lon||undefined}});
        console.log('📍 Geo ('+SOURCES[i].url+'):',g.city,g.region,g.cc,g.lat,g.lon);
        try{window.dispatchEvent(new Event('geo-ready'));}catch(e){}
        return;
      }catch(e){}
    }
    console.warn('📍 Geo: nenhuma fonte respondeu');
  })();
})();

// Auto-detect country for DDI
(function(){
  var CM={'US':'+1','CA':'+1','GB':'+44','AU':'+61','NZ':'+64','IE':'+353','ZA':'+27','IN':'+91','PH':'+63','NG':'+234','BR':'+55','PT':'+351','ES':'+34','FR':'+33','DE':'+49','IT':'+39','MX':'+52','CO':'+57','AR':'+54','CL':'+56','PE':'+51','VE':'+58','EC':'+593','PY':'+595','UY':'+598','BO':'+591','RU':'+7','TR':'+90','UA':'+380','PL':'+48','RO':'+40','JP':'+81','KR':'+82','ID':'+62','TH':'+66','VN':'+84','MY':'+60','SG':'+65','SA':'+966','AE':'+971','EG':'+20','MA':'+212','NL':'+31','SE':'+46','NO':'+47','DK':'+45','GR':'+30'};
  // Try timezone first (instant, no network)
  try{
    var tz=Intl.DateTimeFormat().resolvedOptions().timeZone||'';
    var tzMap={'America/Sao_Paulo':'BR','America/Fortaleza':'BR','America/Bahia':'BR','America/Manaus':'BR','America/Belem':'BR','America/Recife':'BR','America/New_York':'US','America/Chicago':'US','America/Denver':'US','America/Los_Angeles':'US','America/Toronto':'CA','Europe/London':'GB','Europe/Paris':'FR','Europe/Berlin':'DE','Europe/Madrid':'ES','Europe/Rome':'IT','Europe/Lisbon':'PT','America/Mexico_City':'MX','America/Bogota':'CO','America/Argentina/Buenos_Aires':'AR','America/Santiago':'CL','America/Lima':'PE','Asia/Tokyo':'JP','Asia/Seoul':'KR','Asia/Kolkata':'IN','Asia/Jakarta':'ID','Asia/Bangkok':'TH'};
    var cc=tzMap[tz];
    if(cc&&CM[cc]){
      var sel=$('ddiSelect'),dc=CM[cc];
      for(var i=0;i<sel.options.length;i++){
        if(sel.options[i].value===dc&&sel.options[i].text.indexOf(cc)>-1){sel.selectedIndex=i;break;}
      }
      if(sel.value!==dc){for(var i=0;i<sel.options.length;i++){if(sel.options[i].value===dc){sel.selectedIndex=i;break;}}}
    }
  }catch(e){}
  // Also try from geo API result (more accurate)
  try{
    var cc2=ls('userCountryCode');
    if(cc2&&CM[cc2]){
      var sel=$('ddiSelect'),dc=CM[cc2];
      for(var i=0;i<sel.options.length;i++){
        if(sel.options[i].value===dc&&sel.options[i].text.indexOf(cc2)>-1){sel.selectedIndex=i;break;}
      }
      if(sel.value!==dc){for(var i=0;i<sel.options.length;i++){if(sel.options[i].value===dc){sel.selectedIndex=i;break;}}}
    }
  }catch(e){}
})();
// DDI pelo país do IP: as opções são "bandeira +DDI", então casa pela bandeira (vale p/ qualquer país)
function selectDdiByCountry(){
  try{
    var cc=String(ls('userCountryCode')||'').toUpperCase();if(!/^[A-Z]{2}$/.test(cc))return;
    var flag=String.fromCodePoint(0x1F1E6+cc.charCodeAt(0)-65,0x1F1E6+cc.charCodeAt(1)-65);
    var sel=$('ddiSelect');if(!sel||D.phone)return;
    for(var i=0;i<sel.options.length;i++){if(sel.options[i].text.indexOf(flag)===0){sel.selectedIndex=i;return;}}
  }catch(e){}
}
// Exemplo de número no formato do país escolhido
var PHONE_EX={'+55':'27 99999-9999','+1':'(555) 123-4567','+44':'7400 123456','+351':'912 345 678','+34':'612 34 56 78','+52':'55 1234 5678','+54':'9 11 2345-6789','+57':'321 1234567','+56':'9 6123 4567','+51':'912 345 678','+33':'6 12 34 56 78','+49':'1512 3456789','+39':'312 345 6789','+61':'412 345 678','+91':'98765 43210','+27':'71 123 4567','+63':'917 123 4567','+234':'802 123 4567'};
function updPhonePh(){var s=$('ddiSelect'),i=$('iPhone');if(s&&i)i.placeholder=PHONE_EX[s.value]||'Phone number';}
try{$('ddiSelect').addEventListener('change',updPhonePh);}catch(e){}
window.addEventListener('geo-ready',function(){selectDdiByCountry();updPhonePh();});
setTimeout(function(){selectDdiByCountry();updPhonePh();},2000);
updPhonePh();
// sem player: as etapas são encadeadas por nvNext/nvScan

})();

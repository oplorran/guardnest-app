const fs=require('fs');
const langs=['es','pt','fr','it','de','es-iso','pt-iso'];
const novo=`    // Eventos que saem pro Meta (browser ou CAPI). Lead e CompleteRegistration
    // voltaram: o funil EN chama os dois (analyzing/lead-capture) e sem eles o
    // topo marcava e o lead sumia. ViewContent e AddToCart entram junto — o
    // \`trackProfileSearch\` e o \`backredirect\` já os disparam.
    const ALLOWED_EVENTS = {
        PageView: 1, ViewContent: 1, Lead: 1, CompleteRegistration: 1,
        AddToCart: 1, InitiateCheckout: 1, Purchase: 1
    };`;
const re=/    \/\/ Só estes 3 eventos saem pro Meta[\s\S]*?const ALLOWED_EVENTS = \{[^}]*\};/;
let n=0;
for(const l of langs){
  const f=`backend/public/insta-stalker/${l}/js/pixel-loader.js`;
  if(!fs.existsSync(f)){console.log('sem arquivo '+l);continue}
  const c=fs.readFileSync(f,'utf8');
  if(!re.test(c)){console.log('padrao nao casou em '+l);continue}
  fs.writeFileSync(f,c.replace(re,novo));
  n++;
}
console.log('aplicado em '+n+' idioma(s)');

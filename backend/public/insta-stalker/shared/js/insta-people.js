/* =============================================================
   ZappDetect — shared "suspects" selector
   Cruza o genero do alvo (definido no quiz) com a lista REAL de
   quem o alvo segue (instagram_following da API) para mostrar
   pessoas do genero OPOSTO — as pessoas que a namorada/namorado
   do usuario vai reconhecer. Usado em feed, direct e chats para
   manter os mesmos "suspeitos" em todas as telas.
   ============================================================= */
(function (w) {
    'use strict';

    /* ---- Dicionarios compactos de primeiros nomes (EN/ES/PT) ---- */
    var FEMALE = ('maria ana julia sofia sophia isabella isabela laura valentina camila mariana '
        + 'gabriela sara sarah paula andrea daniela carolina carol fernanda beatriz bruna larissa '
        + 'leticia amanda juliana patricia claudia sandra monica carla luana livia manuela helena '
        + 'alice cecilia clara emma emily olivia ava mia charlotte amelia harper evelyn abigail '
        + 'ella scarlett grace chloe victoria riley aria lily zoe hannah lillian addison layla '
        + 'natalie madison eleanor lucia martina elena carmen rosa cristina raquel nuria marta '
        + 'irene alba noa vega jimena valeria ximena regina renata alejandra guadalupe '
        // ---- BR/PT extras (cobertura ampla p/ barrar homens no feed feminino) ----
        + 'aline adriana agatha alessandra amora anaclara anabeatriz bianca barbara carolzinha '
        + 'catarina cibele cintia dandara debora eduarda elaine eliane emanuela emanuelly fabiana '
        + 'flavia gabrielle geovana gessica giovana jaqueline jessica joana joyce karina katia '
        + 'kelly ketlin ketlyn lara larah laryssa lorena luana luciana luiza luna maisa marcela '
        + 'margarida marina marisa maya mayara michele michelle milena mirella natalia nathalia '
        + 'nayara nicole patricia priscila rafaela raiane rayane rayssa rebeca rita roberta sabrina '
        + 'simone stephanie stefany tais taina tatiane thais thaina thainara vanessa vitoria vivian '
        + 'viviane yara yasmin isadora isabel isabelly ingrid heloisa hadassa gizele erica denise '
        + 'cristiane aparecida polyana polly poliana sabrine dayane dayana suelen suellen sabrinna '
        + 'brenda bruninha carolaine caroline duda dudinha franciele francieli graziela greice '
        + 'hellen helo jenifer jennifer kamila camyla lais leidiane liviaa lorrany maiara mari '
        + 'marianne nathaly rihanna sammy samara sarinha thabata thayna vitorinha yanca yanka '
        // ---- EN extras ----
        + 'mackenzie brooklyn savannah paisley kinsley naomi aubrey allison aaliyah gabriella anna '
        + 'leah audrey bella claire skylar lucy paige alaia stella nova aurora hailey '
        // ---- lote extra (BR/PT/ES/EN) p/ cobertura ~95% ----
        + 'elisa elis elisama elisangela elisabete elizabeth gisele giselle gyselle gisela jaciara '
        + 'lorrane lorraine marcele marcelle maju mayla nicoli nicolly rhayssa sheila suzana suzane '
        + 'valesca vitorinha wanda zilda neusa ivone rute dulce edna celia sonia solange rosana '
        + 'rosangela vania vilma zelia darlene joelma lidia lourdes lucimar marcia marlene nair neide '
        + 'odete rosimar sueli terezinha cleide creuza divina elza eunice geni ilza iracema ivani '
        + 'jandira lindalva luzia marinalva nilza orlanda rosilene sebastiana vilmaria zenaide '
        + 'agatha agata analu analuiza anajulia catarina cecilia cristal esther ester jade kamilly '
        + 'laisa lavinia liz lohana maite melissa mirela pietra sophya valentinna ysabella '
        + 'abbie addie ariana brianna brittany cassandra courtney destiny gemma gwen heidi jade '
        + 'jasmine jenna jordyn kayla kendra kiara kylie mallory marley mckenna mila miley molly '
        + 'penelope piper rosie selena sienna summer tiffany vivienne willow '
        + 'allana alana alanna jessika jessica kaylany kassyane gardenia micaela daniela gabriela rafaela manuela ');
    var MALE = ('joao jose antonio francisco carlos pedro paulo lucas luiz marcos rafael daniel '
        + 'marcelo bruno felipe rodrigo gabriel gustavo eduardo leonardo mateus matheus vinicius '
        + 'thiago tiago andre fernando fabio diego alex alexandre ricardo roberto sergio miguel '
        + 'james john robert michael william david richard joseph thomas charles chris christopher '
        + 'matthew anthony mark donald steven paul andrew josh joshua kevin brian george '
        + 'edward ronald tim jason jeff ryan jacob gary nicholas eric jonathan stephen larry justin '
        + 'juan luis jorge manuel pablo alberto alejandro javier '
        // ---- BR/PT extras (nomes/apelidos masculinos comuns) ----
        + 'arthur artur ramon raimundo caio davi davy enzo heitor bernardo murilo gael theo '
        + 'benicio benjamin benny guilherme gui henrique igor ivan joaquim kaua kauan kaua caue '
        + 'lorenzo nicolas otavio pietro samuel vitor victor wesley wellington wallace emerson '
        + 'everton anderson alan allan cristiano cristian jonas juliano leandro marlon mauricio '
        + 'nelson renan ronaldo wagner washington cauan erick erik hugo raul valentim yuri wender '
        + 'wanderson claudio cesar sidney silas saulo tomas vagner adriano edson elias evandro '
        + 'fabricio geraldo gilberto guto ismael jefferson kleber luan magno magnun natan osvaldo '
        + 'reginaldo rogerio rubens sandro sebastiao valdir wladimir well wellinton weslei douglas '
        + 'denis dennis welington maicon maykon jhon jhonatan jonatan robson rodolfo rian '
        // ---- nomes masculinos terminados em -ano/-iano (evita colisao c/ prefixo feminino) ----
        + 'luciano mariano feliciano emiliano sebastiano cipriano graciano severiano floriano '
        + 'adriano damiano fabiano christiano '
        // ---- lote extra masculino (BR/PT/ES/EN) p/ cobertura ~95% ----
        + 'danuzio dario dauri delci dirceu edison edmilson edvaldo elton euclides evaristo ewerton '
        + 'genesio gentil gilmar gilson haroldo helio hernane hildo ildo itamar ivanildo jadir jair jader jaderson jadson '
        + 'jonathas joelson josias josue jucelino laercio lindomar lourival marcio marcius nivaldo '
        + 'odair oseias osmar ozeias quintino reinaldo reni ronaldinho rosivaldo sidnei tarcisio '
        + 'ubirajara valdemar valmir vanderson vicente vitorino wanderley wilson zeca ze '
        + 'aaron adam blake brandon brett cody cole colin cooper dalton dean dillon dustin dylan '
        + 'ethan grant hunter ian jake jared jax jayden jesse kai kyle liam logan mason maxwell '
        + 'nathan nolan owen parker preston reed reid seth shane shawn tanner travis trevor tyler '
        + 'wyatt xavier zachary zane kaio caio davi davy enzo gael heitor pietro '
        + 'luca noa akira yuta custodio breno kaique kaike cayo yago iago thales tales matias '
        + 'ezequiel israel misael natanael emanuel manoel joel abel uriel micael ravi bento octavio welker ');
    var FEMALE_SET = toSet(FEMALE);
    var MALE_SET = toSet(MALE);
    // listas ordenadas do maior p/ menor nome (prefixo mais especifico primeiro)
    var FEMALE_LIST = toList(FEMALE);
    var MALE_LIST = toList(MALE);

    function toSet(str) {
        var o = Object.create(null);
        str.trim().split(/\s+/).forEach(function (n) { if (n) o[n] = 1; });
        return o;
    }
    function toList(str) {
        return str.trim().split(/\s+/).filter(function (n) { return n && n.length >= 4; })
            .sort(function (a, b) { return b.length - a.length; });
    }
    // Retorna 'female'/'male' se o token (handle concatenado) comeca com um
    // primeiro nome conhecido. Ex.: "mariacosta" -> female, "carloslima" -> male.
    // Usa o MAIOR prefixo que casa nas DUAS listas (nao a 1a lista): assim
    // "jaderpinheiro" casa "jader"(M,5) e nao "jade"(F,4) -> homem, nao mulher.
    function startsWithKnown(tk) {
        var bestLen = 0, bestG = null;
        for (var i = 0; i < FEMALE_LIST.length; i++) if (FEMALE_LIST[i].length > bestLen && tk.indexOf(FEMALE_LIST[i]) === 0) { bestLen = FEMALE_LIST[i].length; bestG = 'female'; }
        for (var j = 0; j < MALE_LIST.length; j++) if (MALE_LIST[j].length > bestLen && tk.indexOf(MALE_LIST[j]) === 0) { bestLen = MALE_LIST[j].length; bestG = 'male'; }
        return bestG;
    }

    function normalize(s) {
        return String(s || '')
            .toLowerCase()
            .normalize ? String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            : String(s || '').toLowerCase();
    }

    function firstToken(name) {
        var t = normalize(name).replace(/[^a-z\s._]/g, ' ').trim().split(/[\s._]+/);
        return t[0] || '';
    }

    /* ---- Heuristica de genero de uma pessoa ----
       strict=true: NAO usa o fallback fraco por terminacao (a/o). Usado no
       balde de "suspeitos" (genero oposto) p/ nunca deixar um nome ambiguo
       (ex.: "Luca"/"Elisha" — homens terminando em 'a') vazar como mulher no
       feed de um alvo homem. Sinais confiaveis apenas: dicionario ou prefixo. */
    function guessGender(person, strict) {
        if (!person) return 'unknown';
        // Visão (rosto) é o sinal GOLD e culturalmente neutro: se já resolvemos o
        // gênero pela foto (_vg), ele vence o dicionário de nomes.
        if (person._vg === 'male' || person._vg === 'female') return person._vg;
        var candidates = [];
        if (person.full_name) candidates.push(firstToken(person.full_name));
        if (person.username) {
            // tenta separar nome no username (ex.: "ana.souza", "carlos_lima")
            candidates.push(firstToken(person.username));
        }
        for (var i = 0; i < candidates.length; i++) {
            var t = candidates[i];
            if (!t || t.length < 2) continue;
            if (FEMALE_SET[t]) return 'female';
            if (MALE_SET[t]) return 'male';
            // Nome masculino + 'a' = feminino (Allana<-Allan, Daniela<-Daniel,
            // Micaela<-Micael). Sem isso o match por PREFIXO abaixo via "allan"
            // em "allana" e marcava mulher como homem. Estrito: token inteiro =
            // nome masculino + 'a' (nao pega "carlossilva").
            if (t.length >= 5 && /a$/.test(t) && MALE_SET[t.slice(0, -1)]) return 'female';
        }
        // Handles concatenados (ex.: "mariacosta", "julianasilva", "carloslima"):
        // testa se o token COMECA com um nome conhecido (>=4 letras p/ evitar
        // falsos positivos curtos).
        for (var c = 0; c < candidates.length; c++) {
            var tk = candidates[c];
            if (!tk || tk.length < 5) continue;
            var g = startsWithKnown(tk);
            // Correcao PT/ES: nomes masculinos que COMECAM com um nome feminino
            // mas TERMINAM em 'o' (ex.: "luciano"<-lucia, "juliano"<-julia,
            // "mariano"<-maria, "emiliano"<-emilia) eram marcados como mulher por
            // engano e vazavam como "suspeitas" de um alvo homem. Terminacao em
            // 'o' e sinal forte de masculino em PT/ES -> corrige o falso positivo.
            if (g === 'female' && /o$/.test(tk)) g = 'male';
            if (g) return g;
        }
        if (strict) return 'unknown';
        // Fallback fraco por terminacao (nomes latinos): termina em 'a' -> feminino
        var main = candidates[0] || '';
        if (main.length >= 3) {
            var last = main.charAt(main.length - 1);
            if (last === 'a') return 'female';
            if (last === 'o') return 'male';
        }
        return 'unknown';
    }

    /* ---- Detector de MARCA / NÃO-PESSOA ----
       A API não devolve is_business, então inferimos pelo nome. Contas de
       marca/empresa/perfil-profissional não devem entrar como "mulheres que o
       alvo segue" (quebram o gatilho). Sinais: símbolos de marca (™/®), palavras
       de negócio/mídia, coletivos (gêmeos/irmãos) e handles tipo .ai/.io.
       Conservador: só exclui com sinal CLARO (não derruba pessoa com bio longa). */
    var BRAND_RE = new RegExp(
        '[™®©]|\\b(oficial|official|store|shop|loja|news|journal|midia|media|press|'
        + 'agency|agencia|studio|estudio|academy|academia|invest|investem|investimentos|'
        + 'trader|traders|team|brand|marca|ltda|eireli|mei|group|grupo|podcast|'
        + 'games?|gaming|tech|oficialll|canal|channel|tv|fc|club|clube|records|'
        + 'produtora|editora|consultoria|solutions|labs?|company|co|inc|corp)\\b'
        + '|\\.(ai|io|app|com|net|org|store|shop|br|online|site|digital|co|me|us|uk|es|mx)\\b'
        + '|\\b(g[eê]meos|irm[ãa]os|irm[ãa]s)\\b', 'i');
    // Substring (sem limite de palavra) — pega marcas coladas: "carclub",
    // "Carros Capixabas", "petshop...", etc. Palavras de negocio comuns.
    var BRAND_SUB_RE = /club|clube|carros|autos|motos|motors|im[oó]ve|imobili|ve[íi]cul|petshop|barbear|tattoo|burger|lanch|atacad|distribuidora|underground|paralelo|resultados|tech\b|\bpics\b|surfboard|mec[âa]nic|programa|funilaria|lavajato|lava\s?jato|transportes?|log[íi]stic/i;
    // Prefixos tipicos de PAGINA colados no handle (explicandoX, dicasX...).
    var PAGE_PREFIX_RE = /^(explicando|aprendendo|ensinando|dicas|mundo|universo|receitas|noticia|tudosobre|frases|humor|memes|curiosidade|pagina|canal|use(?=[a-z]{3,})|loja|shop|store)/i;
    // Palavras de ORG / LUGAR / INSTITUICAO / COMERCIO (nao-pessoa).
    var BRAND_WORD_RE = /\b(governo|prefeitura|c[âa]mara|secretaria|instituto|conselho|federal|funda[çc][ãa]o|associa[çc][ãa]o|sindicato|igreja|par[óo]quia|minist[ée]rio|asilo|abrigo|ong|terra[çc]o|restaurante|lanchonete|hamburgueria|pizzaria|hotel|pousada|hospital|cl[íi]nica|consult[óo]rio|escola|col[ée]gio|faculdade|universidade|prefeito|vereador|deputad[oa]|senador|sebrae|senai|sesc|sesi|supermercado|mercado|farm[áa]cia|banda|skincare|barbershop|version|psic[óo]log[oa]?|terapeuta|coach|coaching|nutri|nutricionista|advogad[oa]|dentista|personal|mentor|consultor[ia]?|relacionament[o]?|narcisist[ao]?|gazeta|revista|portal|projeto|oficina|surf|boards?|pranchas?|festival|eventos?|festas|coletivo|movimento|espa[çc]o|centro|ponto|rede|p[áa]gina|casa|arena|galeria|cafeteria|padaria|confeitaria|a[çc]ougue|boutique|outlet|veterin[áa]ri[oa]|turismo|viagens|decor|arquitetura|engenharia|constru[çc][ãa]o|reformas?|psicologia|educa[çc][ãa]o|facebook|ads|conting[êe]ncia|marketing|tr[áa]fego)\b/i;
    // Deteccao de ESCRITA do nome, pra casar a REGIAO das sugestoes com a do ALVO
    // (o funil e GLOBAL). Mantemos a escrita do alvo + latim (base universal) e
    // descartamos regiao alheia (ruido que a API injeta: 'りーもー'/'원재' num alvo
    // brasileiro, por ex.). Assim serve pra QUALQUER perfil do mundo: alvo arabe
    // mantem arabes, alvo japones mantem japoneses, alvo latino dropa o CJK.
    // Nome escrito em LATIM mas típico de OUTRA região (persa, árabe/magrebe,
    // turco, indiano/paquistanês, vietnamita, chinês em pinyin, coreano). A API
    // de "similares" injeta esses num alvo latino e o lead estranha ("quem é
    // Pourya?"). Comparação por TOKEN exato — nunca substring/palavra curta:
    // "das", "ma", "li", "nair", "anita", "omar" são latinos e já derrubaram
    // gente de verdade. Só prenomes/sobrenomes bem característicos.
    var FOREIGN_TOKENS = toSet(
        // persa
        'pourya soha hojeri sahami reza hossein hosein hossin hussein mehdi mahdi hamid hamed '
        + 'amir arash kian kourosh nima parsa sina shahin farhad fatemeh fateme zahra maryam narges '
        + 'niloufar niloofar ahmadi rezaei hosseini moradi karimi rahimi jafari ebrahimi mousavi '
        + 'hashemi ghasemi mohammadi akbari sadeghi '
        // árabe / magrebe / áfrica ocidental
        + 'mohammad mohammed muhammad mohamed mohamad ahmad ahmed ali mustapha mustafa mostafa moustafa '
        + 'abdel abdul abdellah abdallah abdullah abdo abdou yassine yacine hamza bilal ayoub oussama '
        + 'osama othmane othman anas ilyas ilias soufiane sofiane brahim ibrahim ismail tarek tariq '
        + 'nabil hakim khalid khaled mahmoud mahmood mohsen amine youssef yousef yusuf walid oualid '
        + 'rachid zineb khadija imane ikram hajar wissal chaima hanane souad naima siham hocine '
        + 'mamadou ousmane moussa aminata fatou ibrahima abdoulaye seydou modou lamine cheikh '
        // turco
        + 'yilmaz kaya demir celik sahin yildiz ozturk aydin arslan dogan mehmet ahmet emre burak '
        + 'kerem gokhan serkan hakan murat tolga umut ayse elif zeynep merve busra fatma '
        // indiano / paquistanês / bengali
        + 'singh kaur sharma patel kumar gupta verma reddy iyer khan malik sheikh shaikh siddiqui '
        + 'ansari qureshi chaudhary chaudhry chowdhury hossain hussain rahman islam uddin '
        + 'pratap sangram onkar deshmukh bhagwat patil pawar shinde jadhav kulkarni deshpande joshi '
        + 'chavan sawant kadam jagtap gaikwad mishra tiwari yadav pandey chauhan rajput thakur mehta '
        + 'jain agarwal agrawal bansal goyal mittal saxena srivastava dubey shukla bhatt menon pillai '
        + 'krishnan raman suresh ramesh mahesh ganesh rajesh mukesh dinesh naresh rakesh umesh yogesh '
        + 'prakash akash aakash vikas vijay ajay sanjay rahul rohit amit sumit ankit mohit nikhil sachin '
        + 'deepak manoj anil sunil arjun aditya abhishek aman ankur arun ashish gaurav karan kunal '
        + 'manish mayank neeraj nitin pankaj pawan piyush pradeep prashant rajat rajeev rajiv ritesh '
        + 'sandeep saurabh shubham shivam siddharth tarun varun vikram vinay vishal vivek raj shah '
        + 'priya pooja neha sneha anjali kavita sunita shreya swati divya nisha ritu meena rekha geeta '
        + 'seema aarti komal payal pallavi poonam preeti shweta kajal sonam riya tanvi bhavna manisha '
        + 'deepika bhaiyya bhai '
        // vietnamita / chinês (pinyin) / coreano romanizado
        + 'nguyen tran pham hoang bui zhang zhao zhou zhu huang wang liu chen yang guo xu '
        + 'hyun seo yeon eun hye jin soo');
    // Sufixos bem característicos (token com 5+ letras). Evita os que colidem
    // com latim: "-rao" só após consoante (Yashwantrao sim, Serrão/Mourão não),
    // "-kar"/"-wal" só em palavra longa (Patankar/Agarwal sim, Oskar/Kowal não).
    var FOREIGN_SUFFIX_RE = /(?:[tdmnkv]rao|mukh|wat|patil|kumar|singh|naidu|[a-z]{4,}wala|bhai|deep|preet|jeet|jit|nath|prasad|jee|[a-z]{4,}wal|[a-z]{4,}kar|swamy|swami|raju|murthy|murti|gowda|shetty|hegde|bhatt?|shastri|ullah|uddin|zaman|begum|zadeh|pour|nejad|nezhad|oglu)$/;
    var FOREIGN_SUB_RE = /krishna|lakshm|venkat|mohamm|muhamm|abdul|abdel/;
    // Coreano romanizado: "Kim Min-ji" / "Minji Kim" / "Park Ji-hyun".
    var KOREAN_RE = /\b(?:kim|park|lee|choi|jung|kang|cho|yoon|jang|lim)\s+(?:min|ji|hyun|soo|young|jin|seo|yeon|eun|hye|sung|dong|jae|woo|ho|hee)\b|\b(?:min|ji|hyun|soo|young|jin|seo|yeon|eun|hye|sung|dong|jae|woo)[\s-]?(?:ho|jun|woo|hee|young|soo|jin|ah|a|bin|seok|hyun|min|ji|yeon|eun|hye)\s+(?:kim|park|lee|choi|jung|kang|cho|yoon|jang|lim)\b/;
    function nameTokens(s) {
        return stripDia(s).replace(/[^a-z\s]/g, ' ').trim().split(/\s+/).filter(Boolean);
    }
    function looksForeignLatin(p) {
        var fn = stripDia((p && p.full_name) || '');
        var un = stripDia((p && p.username) || '');
        if (KOREAN_RE.test(fn)) return true;
        if (FOREIGN_SUB_RE.test(fn) || FOREIGN_SUB_RE.test(un)) return true;
        var toks = nameTokens(fn).concat(nameTokens(un.replace(/[._0-9]+/g, ' ')));
        for (var i = 0; i < toks.length; i++) {
            var t = toks[i];
            if (FOREIGN_TOKENS[t]) return true;
            if (t.length >= 5 && FOREIGN_SUFFIX_RE.test(t)) return true;
        }
        return false;
    }

    // ---- Sinal POSITIVO de região (latim: PT/ES/IT/FR/EN/DE) — só p/ ORDENAR ----
    // Quem tem prenome conhecido + sobrenome da região vai primeiro; nome sem
    // sinal nenhum (estrangeiro que escapou da lista, página, apelido) fica no
    // fim e só aparece se faltar gente. Nunca derruba ninguém sozinho.
    var LATIN_SURNAMES = toSet(
        'silva santos oliveira souza sousa rodrigues ferreira alves pereira lima gomes costa ribeiro '
        + 'martins carvalho almeida lopes soares fernandes vieira barbosa rocha dias nascimento andrade '
        + 'moreira nunes marques machado mendes freitas cardoso ramos goncalves santana teixeira araujo '
        + 'melo barros pinto monteiro moura cavalcante correia correa cunha campos castro reis azevedo '
        + 'batista duarte farias medeiros rezende resende guimaraes tavares neves nogueira borges leite '
        + 'franco pires schmidt schneider muller mueller fischer weber meyer wagner becker hoffmann koch '
        + 'richter klein wolf braun kruger hartmann lange werner krause meier lehmann schulz schulze '
        + 'garcia martinez hernandez lopez gonzalez perez sanchez ramirez torres flores rivera diaz cruz '
        + 'morales reyes gutierrez ortiz chavez ruiz jimenez mendoza vargas castillo romero herrera medina '
        + 'aguilar moreno munoz rojas navarro dominguez gil serrano blanco molina delgado ortega vega leon '
        + 'rossi russo ferrari esposito bianchi romano colombo ricci marino greco bruno gallo conti '
        + 'fontana caruso mancini rizzo lombardi moretti martin bernard dubois thomas robert richard '
        + 'petit durand leroy moreau simon laurent lefebvre michel roux david bertrand fournier morel '
        + 'girard andre mercier dupont lambert bonnet francois smith johnson williams brown jones miller '
        + 'davis wilson anderson taylor moore jackson white harris clark lewis robinson walker young '
        + 'allen king wright scott green baker adams nelson hill campbell mitchell roberts carter '
        + 'phillips evans turner parker collins edwards stewart morris murphy cook rogers morgan cooper '
        + 'peterson reed bailey bell kelly howard ward cox richardson wood watson brooks bennett gray '
        + 'james hughes price sanders myers long ross foster powell jenkins perry russell sullivan');
    var LATIN_SUFFIX_RE = /(?:ez|es|eira|eiro|inho|inha|ao|oes|aes|son|sen|ini|elli|etti|ucci|otti|azzi|izzi|one|oni|berg|mann|ski|sky|eau|ier|ard|ault|oux)$/;
    var CONNECTOR_RE = /^(?:de|da|do|dos|das|del|della|di|van|von|der|den|la|le|du|des|y|e)$/;
    function regionalScore(p) {
        var toks = nameTokens((p && p.full_name) || '');
        if (!toks.length) return 0;
        var score = 0, t0 = toks[0];
        if (FEMALE_SET[t0] || MALE_SET[t0] || (t0.length >= 5 && startsWithKnown(t0))) score += 2;
        for (var i = 1; i < toks.length; i++) {
            var t = toks[i];
            if (LATIN_SURNAMES[t]) { score += 2; continue; }
            if (CONNECTOR_RE.test(t)) { score += 1; continue; }
            if (t.length >= 5 && LATIN_SUFFIX_RE.test(t)) score += 1;
        }
        if (p && p.is_verified) score -= 1; // famoso/pago: depois dos comuns
        return score;
    }
    // Ordena por sinal de região; ESTÁVEL (empates mantêm a ordem já sorteada
    // por seed), então continua determinístico por alvo.
    function rankRegional(list) {
        return list.map(function (p, i) { return { p: p, i: i, s: regionalScore(p) }; })
            .sort(function (a, b) { return (b.s - a.s) || (a.i - b.i); })
            .map(function (x) { return x.p; });
    }

    function scriptOf(name) {
        var s = String(name || '');
        if (/[\u3040-\u30ff\u3400-\u9fff]/.test(s)) return 'cjk';        // kana/kanji
        if (/[\uac00-\ud7af]/.test(s)) return 'hangul';                 // coreano
        if (/[\u0600-\u06ff]/.test(s)) return 'arabic';
        if (/[\u0400-\u04ff]/.test(s)) return 'cyrillic';
        if (/[\u0e00-\u0e7f]/.test(s)) return 'thai';
        if (/[\u0900-\u097f]/.test(s)) return 'devanagari';
        if (/[a-zA-Z]/.test(s)) return 'latin';
        return 'other';
    }
    // Remove acentos (inclusive NFD decomposto, que o IG costuma mandar: "ç" => "c" + combinante).
    function stripDia(s) { try { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); } catch (e) { return String(s || '').toLowerCase(); } }
    function firstTokenIsName(fnN) {
        var t0 = (fnN.replace(/[^0-9a-z\s]/g, ' ').trim().split(/\s+/)[0]) || '';
        return !!t0 && guessGender({ full_name: t0 }, true) !== 'unknown';
    }
    function looksLikeBrand(p) {
        if (!p) return false;
        var fn = String(p.full_name || '').trim();
        var un = String(p.username || '');
        var fnN = stripDia(fn), unN = stripDia(un);     // sem acento (NFD-safe)
        var known = firstTokenIsName(fnN);              // 1o token e nome proprio conhecido?
        if (BRAND_RE.test(fn) || BRAND_RE.test(fnN) || BRAND_RE.test(un)) return true;
        if (BRAND_SUB_RE.test(fn) || BRAND_SUB_RE.test(fnN) || BRAND_SUB_RE.test(unN)) return true;
        if (BRAND_WORD_RE.test(fn) || BRAND_WORD_RE.test(fnN)) return true;
        // Separador de pagina/marca ("X | Y", "X - Y") SO quando o 1o token NAO e
        // nome proprio (mantem "Leonardo Pessanha | Psicologo"; pega "BBC News | Brasil").
        if (/\s[-|\u2013\u2014]\s/.test(fn) && !known) return true;
        // full_name = handle concatenado, tudo minusculo e longo => PAGINA (ex: explicandoastronomia).
        if (/^[a-z0-9._]{14,}$/.test(fn)) return true;
        if (PAGE_PREFIX_RE.test(un)) return true;
        // Sigla institucional entre parenteses: "(CFP)", "(CRP-06)" => org.
        if (/\([A-Z]{2,6}[-0-9]*\)/.test(fn)) return true;
        // Conector "de/do/da" em QUALQUER posicao quando o 1o token NAO e nome
        // proprio => lugar/org ("Governo do...", "Asilo de...", "Conselho Federal
        // de Psicologia"). Mantem "Rafael Santos de Oliveira" (Rafael e nome).
        if (!known) {
            var toks = fnN.replace(/[^0-9a-z\s]/g, ' ').trim().split(/\s+/);
            for (var ti = 1; ti < toks.length; ti++) {
                if (/^(de|do|da|dos|das|of|the|for)$/.test(toks[ti])) return true;
            }
        }
        // "Fulano e Beltrano" / "A & B" => dupla/coletivo (não é 1 pessoa).
        if (/\b\w{3,}\s+(e|&|and|y)\s+\w{3,}/i.test(fn)) return true;
        return false;
    }

    function getTargetGender() {
        try {
            var g = localStorage.getItem('insta_target_gender');
            if (g === 'male' || g === 'female') return g;
            var quiz = JSON.parse(localStorage.getItem('insta_quiz') || '{}');
            if (quiz && (quiz.gender === 'male' || quiz.gender === 'female')) return quiz.gender;
        } catch (e) {}
        // Fallback: sem quiz, inferimos o genero do PROPRIO alvo pelo perfil e
        // mostramos o oposto. Evita mostrar o genero errado em acesso direto.
        try {
            var p = JSON.parse(localStorage.getItem('instagram_profile') || '{}');
            var tg = guessGender({ full_name: p.full_name, username: p.username });
            if (tg === 'male' || tg === 'female') return tg;
        } catch (e) {}
        return null;
    }

    function opposite(g) { return g === 'male' ? 'female' : g === 'female' ? 'male' : null; }

    /* ---- Sorteio ESTAVEL por perfil (seeded shuffle) ----
       Antes pegavamos sempre os PRIMEIROS da lista (ordem da API) -> sempre as
       mesmas pessoas. Agora embaralhamos com uma semente derivada do @ do alvo:
       espalha a escolha por TODO o acervo, mas de forma deterministica -> o
       MESMO perfil mostra sempre o mesmo conjunto (feed/stories/direct batem),
       e perfis diferentes trazem gente diferente. */
    function hashStr(s) {
        var h = 2166136261 >>> 0;
        for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
        return h >>> 0;
    }
    function mulberry32(a) {
        return function () {
            a |= 0; a = (a + 0x6D2B79F5) | 0;
            var t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }
    function seededShuffle(arr, seedStr) {
        var a = arr.slice();
        var rnd = mulberry32(hashStr(String(seedStr || 'zapspy')));
        for (var i = a.length - 1; i > 0; i--) {
            var j = Math.floor(rnd() * (i + 1));
            var t = a[i]; a[i] = a[j]; a[j] = t;
        }
        return a;
    }
    /* Intercala os fakes do acervo UNIFORMEMENTE entre as pessoas reais, para
       nunca aparecerem em bloco (o lead percebe "um monte de desconhecidas
       juntas"). Determinístico: a ordem de entrada já vem embaralhada por seed. */
    function spreadFillers(reals, fakes) {
        if (!fakes || !fakes.length) return reals.slice();
        if (!reals || !reals.length) return fakes.slice();
        var total = reals.length + fakes.length;
        var gap = total / fakes.length;      // espaçamento ideal entre fakes
        var out = [], ri = 0, fi = 0;
        var nextFake = gap - 1;              // 1º fake não logo no começo
        for (var i = 0; i < total; i++) {
            if (fi < fakes.length && ri < reals.length && i >= Math.round(nextFake)) {
                out.push(fakes[fi++]); nextFake += gap;
            } else if (ri < reals.length) {
                out.push(reals[ri++]);
            } else {
                out.push(fakes[fi++]);
            }
        }
        return out;
    }

    function targetSeed() {
        try {
            var o = localStorage.getItem('instagram_data_owner');
            if (o) return o.toLowerCase();
            var p = JSON.parse(localStorage.getItem('instagram_profile') || '{}');
            if (p && p.username) return String(p.username).toLowerCase();
            var e = localStorage.getItem('espionado_username') || localStorage.getItem('instagram_username');
            if (e) return String(e).toLowerCase();
        } catch (e) {}
        return 'zapspy';
    }

    function readArr(key) {
        try { var a = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(a) ? a : []; }
        catch (e) { return []; }
    }

    function dedupe(list) {
        var seen = Object.create(null), seenName = Object.create(null), out = [];
        list.forEach(function (p) {
            var k = (p && p.username || '').toLowerCase();
            // nome de exibicao normalizado: pega "perfil repetido" (contas
            // diferentes com o MESMO nome), que ficava feio na caixa.
            var nm = stripDia(String(p && p.full_name || '')).replace(/[^a-z0-9]/g, '');
            if (k && seen[k]) return;
            if (nm && nm.length >= 4 && seenName[nm]) return;
            if (!k && !nm) return;
            if (k) seen[k] = 1;
            if (nm && nm.length >= 4) seenName[nm] = 1;
            out.push(p);
        });
        return out;
    }

    /* Fallback names — ULTIMO recurso, so se a API nao trouxe NINGUEM (nem
       following, nem followers, nem similar users). Agora com FOTO local do
       nosso acervo para nunca aparecer caixa cinza / foto quebrada. */
    var IMG = '/insta-stalker/shared/imagens/';
    // Acervo GRANDE de rostos realistas (foto de perfil) p/ perfis privados —
    // 16 mulheres + 16 homens, etnias/idades/cenarios variados. Global.
    // Sao embaralhados por seed do alvo, entao cada perfil privado ve um
    // subconjunto diferente (evita "sempre os mesmos" entre alvos distintos).
    var FB_NAMES = {
        pt: {
            f: ['Mariana Silva','Júlia Ferreira','Amanda Rocha','Rafaela Oliveira','Isabela Moreira','Camila Torres','Larissa Souza','Beatriz Costa','Gabriela Lima','Letícia Alves','Fernanda Dias','Carolina Mendes','Aline Ramos','Natália Rocha','Patrícia Nunes','Bruna Martins'],
            m: ['Lucas Oliveira','Thiago Alves','Bruno Costa','Rafael Lima','Pedro Alves','Caio Santos','Felipe Moreira','Gabriel Reis','Matheus Souza','Rodrigo Dias','André Santos','Vinícius Rocha','Diego Ramos','Leonardo Martins','Guilherme Nunes','Eduardo Lima']
        },
        en: {
            f: ['Sophia Bennett','Emma Carter','Chloe Walker','Hannah Cole','Olivia Brooks','Mia Robinson','Ava Mitchell','Grace Turner','Lily Parker','Ella Hughes','Zoe Bennett','Lauren Scott','Nina Reed','Ruby Collins','Isla Morgan','Daisy Ward'],
            m: ['Lucas Bennett','Ryan Cole','Marcus Johnson','Matthew Brooks','Ethan Carter','Noah Mitchell','Liam Turner','Jack Parker','Dylan Hughes','Nathan Scott','Caleb Reed','Owen Collins','Luke Morgan','Aaron Ward','Jacob Hayes','Connor Bell']
        },
        es: {
            f: ['Sofía Martínez','Valentina Cruz','Camila Torres','Lucía Fernández','Daniela Gómez','Mariana López','Paula Ramírez','Carla Díaz','Andrea Morales','Natalia Castro','Elena Ruiz','Laura Jiménez','Marta Vargas','Sara Romero','Alba Navarro','Clara Ortega'],
            m: ['Diego Ramírez','Mateo Torres','Javier Gómez','Carlos Fernández','Sergio Morales','Andrés López','Pablo Díaz','Alejandro Ruiz','Daniel Castro','Fernando Vargas','Hugo Romero','Álvaro Navarro','Iván Ortega','Rubén Jiménez','Marcos Herrera','Adrián Gil']
        },
        fr: {
            f: ['Emma Dubois','Léa Martin','Chloé Bernard','Manon Petit','Camille Durand','Sarah Moreau','Julie Laurent','Léna Simon','Clara Michel','Inès Girard','Jade Roux','Louise Fontaine','Alice Mercier','Juliette Blanc','Anaïs Garnier','Océane Faure'],
            m: ['Lucas Martin','Hugo Bernard','Nathan Petit','Enzo Durand','Léo Moreau','Louis Laurent','Jules Simon','Gabriel Michel','Théo Girard','Mathis Roux','Antoine Fontaine','Maxime Mercier','Thomas Blanc','Clément Garnier','Alexandre Faure','Romain Lefèvre']
        },
        de: {
            f: ['Mia Müller','Emma Schmidt','Hannah Fischer','Lena Weber','Lea Wagner','Lina Becker','Marie Schulz','Laura Hoffmann','Anna Koch','Sophie Richter','Clara Wolf','Johanna Neumann','Emilia Braun','Lara Krüger','Nele Hartmann','Paula Schäfer'],
            m: ['Leon Müller','Luca Schmidt','Paul Fischer','Finn Weber','Jonas Wagner','Noah Becker','Felix Schulz','Max Hoffmann','Tim Koch','Lukas Richter','Elias Wolf','David Neumann','Niklas Braun','Jan Krüger','Moritz Hartmann','Ben Schäfer']
        },
        it: {
            f: ['Giulia Rossi','Sofia Russo','Aurora Ferrari','Alice Esposito','Martina Bianchi','Chiara Romano','Sara Colombo','Francesca Ricci','Giorgia Marino','Elisa Greco','Beatrice Conti','Alessia Gallo','Valentina Costa','Noemi Fontana','Emma Rizzo','Ludovica Moretti'],
            m: ['Lorenzo Rossi','Francesco Russo','Leonardo Ferrari','Alessandro Esposito','Matteo Bianchi','Andrea Romano','Riccardo Colombo','Davide Ricci','Gabriele Marino','Luca Greco','Simone Conti','Federico Gallo','Marco Costa','Tommaso Fontana','Giuseppe Rizzo','Antonio Moretti']
        }
    };
    function fbDetectLang() {
        try { var m = ((window.__ZS_VPATH||location.pathname) || '').toLowerCase().match(/\/(en|es|pt|fr|de|it)(\/|$)/); if (m) return m[1]; } catch (e) {}
        // Domínio próprio serve o funil na raiz (sem idioma no caminho).
        try { var hl = (document.documentElement.lang || '').toLowerCase().slice(0, 2); if (FB_NAMES[hl]) return hl; } catch (e) {}
        return 'en';
    }
    function fbUser(name) {
        var s = name;
        try { s = name.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) {}
        return s.toLowerCase().replace(/[^a-z ]/g, '').trim().split(/\s+/).slice(0, 2).join('.');
    }
    // Acervo de ROSTOS (fw01..16 / fm01..16) com NOMES localizados por idioma —
    // ultimo recurso quando nao ha reais nem semente. Mesmas fotos, nomes do pais.
    function buildFallback(gender) {
        var set = FB_NAMES[fbDetectLang()] || FB_NAMES.en;
        var names = set[gender] || FB_NAMES.en[gender];
        var prefix = (gender === 'f') ? 'fw' : 'fm';
        return names.map(function (nm, i) {
            var n = i + 1, num = (n < 10 ? '0' + n : '' + n);
            return { username: fbUser(nm), full_name: nm, profile_pic_url: IMG + prefix + num + '.jpg', _fake: true };
        });
    }
    // Perfil do acervo (não é alguém que o alvo segue de verdade): foto e nome
    // aparecem borrados. A foto local do acervo identifica mesmo se o objeto
    // perdeu a marca (ex.: veio de cache antigo).
    var FAKE_PIC_RE = /\/insta-stalker\/shared\/imagens\/f[wm]\d+\.jpg/i;
    function isFake(p) {
        return !!p && (p._fake === true || FAKE_PIC_RE.test(String(p.profile_pic_url || '')));
    }
    (function injectFakeBlurCss() {
        try {
            if (document.getElementById('zs-fake-blur')) return;
            var st = document.createElement('style');
            st.id = 'zs-fake-blur';
            st.textContent =
                'img[src*="/insta-stalker/shared/imagens/fw"],img[src*="/insta-stalker/shared/imagens/fm"]' +
                '{filter:blur(6px);transform:scale(1.12)}' +
                '.zs-fake-name{filter:blur(4.5px);-webkit-user-select:none;user-select:none}';
            (document.head || document.documentElement).appendChild(st);
        } catch (e) {}
    })();
    var FALLBACK_F = buildFallback('f');
    var FALLBACK_M = buildFallback('m');

    /**
     * Retorna a lista ordenada de "suspeitos": pessoas REAIS do genero
     * oposto ao alvo que o alvo segue. Cai para qualquer pessoa seguida
     * e por fim para nomes de fallback do genero certo.
     * @param {number} min minimo desejado (default 6)
     */
    function getSuspects(min) {
        min = min || 6;
        var targetG = getTargetGender();
        var want = opposite(targetG); // genero que queremos mostrar (mulheres p/ alvo homem)

        // ESCRITA do alvo: casamos a regiao das sugestoes com a do alvo (funil
        // global). Mantemos a MESMA escrita do alvo + latim (base universal) e
        // descartamos regiao alheia (ruido da API). Funciona p/ qualquer perfil.
        var targetScript = 'latin';
        try { var _tp = JSON.parse(localStorage.getItem('instagram_profile') || '{}'); if (_tp && _tp.full_name) targetScript = scriptOf(_tp.full_name); } catch (e) {}
        function scriptOK(p) {
            var sc = scriptOf((p && p.full_name) || '');
            if (!(sc === 'latin' || sc === targetScript)) return false;
            // Nome em latim mas de outra região (persa/árabe/indiano transliterado):
            // alvo latino não deve ver "Pourya Sahami" / "Soha hojeri" como sugestão.
            if (targetScript === 'latin' && sc === 'latin' && looksForeignLatin(p)) return false;
            return true;
        }
        // Foto de perfil VÁLIDA (sem ela o direct mostra o avatar cinza do IG).
        function hasPic(p) {
            if (!p) return false;
            // Conta sem foto: o IG manda o boneco cinza como URL normal (id de
            // arquivo variável), mas marca has_anonymous_profile_picture / vem
            // sem profile_pic_id. O backend repassa a flag; aqui descartamos.
            if (p.has_anonymous_profile_picture) return false;
            if (p.profile_pic_id === null) return false;
            var u = String(p.profile_pic_url || '');
            return u.length > 20 && /^https?:\/\//.test(u) && !/anonymous|default|placeholder|44884218_345707102882519/.test(u);
        }

        // SO usamos quem o alvo SEGUE (following). Seguidores (quem segue o
        // alvo) NUNCA entram como "suspeitos": sao estranhos que o alvo nem
        // segue de volta e o lead reconhece na hora ("ela nem segue esse cara").
        // A ideia do funil e mostrar QUEM O ALVO SEGUE (ex.: os homens que a
        // namorada segue), nunca quem a segue.
        var following = readArr('instagram_following');

        // Verificados ENTRAM no pool (muita gente real paga o selo Meta Verified),
        // mas vão para o FIM da fila dos reais (famosos/influencers só aparecem se
        // faltar gente comum) — ver separação wantedV/wantedWeakV abaixo.
        var pool = dedupe(following)
            .filter(function (p) { return p && p.username && !looksLikeBrand(p) && scriptOK(p); });

        var withGender = pool.filter(hasPic);

        // Separa em: genero desejado (ex.: mulheres), ambiguos (unknown) e o
        // MESMO genero do alvo (ex.: homens). Nunca queremos "encher" a lista
        // de suspeitos com o mesmo genero do alvo — isso quebra o gatilho de
        // ciume ("as mulheres que ELE segue"). Preferimos: desejado > ambiguo,
        // e so caimos para mesmo-genero/fallback se nao houver NADA.
        // Tier 1 (wanted): genero oposto por sinal CONFIAVEL (dicionario/prefixo).
        // Tier 2 (wantedWeak): so terminacao (a/o) alinhada ao genero desejado —
        //   completa o minimo com gente real antes de recorrer ao fallback.
        // sameG: confiantemente do MESMO genero do alvo (nunca entra nos suspeitos).
        // unknowns: sem sinal nenhum.
        // wanted/wantedWeak: mulheres reais (não-verificadas). wantedV/wantedWeakV:
        // mulheres reais VERIFICADAS (podem ser "famosas"/Meta Verified) — entram
        // só DEPOIS das comuns, nunca nos primeiros slots.
        var wanted = [], wantedV = [], wantedWeak = [], wantedWeakV = [], unknowns = [], sameG = [];
        withGender.forEach(function (p) {
            var gs = guessGender(p, true); // estrito
            if (want && gs === want) { (p.is_verified ? wantedV : wanted).push(p); return; }
            if (want && gs && gs !== 'unknown') { sameG.push(p); return; } // mesmo genero do alvo
            var gw = guessGender(p, false); // fraco (terminacao)
            if (want && gw === want) { (p.is_verified ? wantedWeakV : wantedWeak).push(p); }
            else unknowns.push(p);
        });

        // Espalha a escolha por TODO o acervo (estavel por perfil).
        // Sorteio por seed e, por cima, ORDEM POR REGIÃO (nome claramente da
        // região do alvo primeiro; sem sinal nenhum por último). Estável.
        var seed = targetSeed();
        wanted = rankRegional(seededShuffle(wanted, seed + '|w'));
        wantedV = rankRegional(seededShuffle(wantedV, seed + '|wv'));
        wantedWeak = rankRegional(seededShuffle(wantedWeak, seed + '|ww'));
        wantedWeakV = rankRegional(seededShuffle(wantedWeakV, seed + '|wwv'));
        unknowns = rankRegional(seededShuffle(unknowns, seed + '|u'));
        sameG = rankRegional(seededShuffle(sameG, seed + '|sg'));

        // CONTAS SEMELHANTES (reais, relacionadas ao alvo) — completam a lista
        // quando o alvo (publico) segue POUCAS pessoas do genero desejado, ANTES
        // de recorrer ao acervo fake. Mesma estrategia do perfil privado.
        var followSet = {};
        pool.forEach(function (p) { var k = (p.username || '').toLowerCase(); if (k) followSet[k] = 1; });
        var simWanted = [], simWeak = [], simUnknowns = [];
        dedupe(readArr('instagram_similar'))
            .filter(function (p) { return p && p.username && !p.is_verified && hasPic(p) && !looksLikeBrand(p) && scriptOK(p) && !followSet[(p.username || '').toLowerCase()]; })
            .forEach(function (p) {
                var gs = guessGender(p, true);
                if (want && gs === want) { simWanted.push(p); return; }
                if (want && gs && gs !== 'unknown') return; // mesmo genero do alvo -> fora
                if (want && guessGender(p, false) === want) { simWeak.push(p); return; }
                simUnknowns.push(p); // semelhante REAL de genero ambiguo (completa a caixa)
            });
        simWanted = rankRegional(seededShuffle(simWanted, seed + '|sw'));
        simWeak = rankRegional(seededShuffle(simWeak, seed + '|swk'));
        simUnknowns = rankRegional(seededShuffle(simUnknowns, seed + '|swu'));

        var result;

        if (want) {
            // Prioridade: MULHERES REAIS (sinal confiável + fraco por terminação)
            // são a MAIORIA. O acervo de rostos só COMPLETA o que faltar — e é
            // ESPALHADO uniformemente entre as reais (nunca em bloco no fim, que
            // denunciava "um monte de desconhecidas juntas").
            // Ordem dos REAIS: mulheres comuns > comuns por terminação >
            // verificadas (famosas por último). Tudo ANTES do acervo fake.
            // PRIORIZA quem o alvo REALMENTE segue: genero oposto (confiavel >
            // terminacao > verificadas) + follows de genero AMBIGUO (nomes incomuns/
            // estrangeiros, reais e nao-marca) — TUDO antes de semelhantes. Assim
            // perfil publico fica cheio com gente que o alvo segue de verdade.
            // Semelhantes so completam o que faltar; acervo fake e o ULTIMO recurso.
            // Ordem: HOMENS/mulheres reais (oposto) primeiro — follows antes de
            // semelhantes — depois AMBIGUOS reais (follows e semelhantes) pra
            // encher a caixa. Tudo real; acervo fake so abaixo do piso.
            // ENDURECIDO: SÓ gênero oposto DETECTADO (confiável + terminação +
            // verificadas + semelhantes). Ambíguos (unknowns/simUnknowns) ficam de
            // fora — eram eles que vazavam homens/marcas não-detectadas no alvo
            // homem e "muita mulher" (nome em -a) no alvo mulher. Falta → acervo.
            // SEM_VERIFICADOS: famosos/verificados (ex.: Leandro Karnal) nunca entram —
            // "amante" verificado quebra a credibilidade. wantedV/wantedWeakV ficam fora.
            var reals = wanted.concat(wantedWeak)
                .concat(simWanted).concat(simWeak);
            var fillers = seededShuffle((want === 'male') ? FALLBACK_M : FALLBACK_F, seed + '|fb');
            var nReal = Math.min(reals.length, min);
            // Piso: abaixo disso completamos (com REAIS ambiguos/mesmo-genero ou, so
            // em ultimo caso, acervo fake) pra caixa nao parecer vazia/quebrada.
            var FLOOR_MIN = Math.min(min, 6);
            var fromSimilar = false;
            try { fromSimilar = localStorage.getItem('stories_source') === 'similar'; } catch (e) {}
            if (fromSimilar) {
                // PRIVADO: so existem "sugestoes". Preenche com QUALIDADE pra
                // qualquer perfil do mundo: (1) reais do GENERO desejado, (2)
                // acervo LOCALIZADO (limpo, genero certo) pra completar a caixa,
                // (3) ambiguos reais so no fim, se ainda faltar. NUNCA o mesmo
                // genero do alvo (quebra o ciume) — sameG fica de fora de proposito.
                // PRIVADO: só existem "sugestões" — pode misturar gênero, desde
                // que seja gente REAL. Ordem: gênero oposto > ambíguos > mesmo
                // gênero (todos reais) > acervo fake SÓ se ainda faltar.
                // Antes o fake entrava antes dos ambíguos e enchia a caixa com
                // "Ava Mitchell / Hannah Cole" enquanto sobravam reais de fora.
                var realWanted = wanted.concat(wantedWeak).concat(simWanted).concat(simWeak); // sem verificados
                var ambig = unknowns.concat(simUnknowns);
                // Similares do MESMO gênero do alvo (descartados acima no forEach;
                // recupera aqui só pro privado).
                var simSameG = dedupe(readArr('instagram_similar'))
                    .filter(function (p) { return p && p.username && !p.is_verified && hasPic(p) && !looksLikeBrand(p) && scriptOK(p) && !followSet[(p.username || '').toLowerCase()]; })
                    .filter(function (p) { var gs = guessGender(p, true); return want && gs && gs !== 'unknown' && gs !== want; });
                var allReal = realWanted.concat(ambig).concat(rankRegional(seededShuffle(sameG.concat(simSameG), seed + '|sgp')));
                var out = allReal.slice(0, min);
                if (out.length < min) out = spreadFillers(out, fillers.slice(0, min - out.length));
                return out;
            }
            // PUBLICO: com reais suficientes (>= piso), ZERO acervo fake — a tela
            // mostra exatamente os reais que existirem (o direct ajusta a qtde de
            // linhas). Abaixo do piso, completa so o necessario com acervo.
            // Completa com acervo (fotos do gênero desejado) até `min` — antes só
            // enchia abaixo do piso; agora a caixa fica cheia com gênero certo em vez
            // de ambíguos. FLOOR_MIN segue valendo como piso mínimo garantido.
            // SÓ gênero oposto CONFIRMADO (nome/visão) — que já é sem verificados,
            // sem marcas e sem mesmo-gênero. Ambíguos NÃO entram (vazavam
            // verificado/famoso/marca e homem no alvo homem). O que faltar é
            // completado com foto de acervo do gênero certo (on-premise), nunca
            // com real de gênero errado/verificado.
            var nFake = Math.max(0, Math.min(fillers.length, min - nReal));
            result = spreadFillers(reals.slice(0, nReal), fillers.slice(0, nFake));
        } else {
            // Acesso direto sem quiz (genero-alvo desconhecido): usa ambiguos.
            result = wanted.slice();
            for (var i = 0; i < unknowns.length && result.length < min; i++) result.push(unknowns[i]);
        }
        if (result.length === 0) {
            for (var k = 0; k < sameG.length && result.length < min; k++) result.push(sameG[k]);
        }
        return result;
    }

    /** Pega um suspeito por indice estavel (mesma pessoa entre as telas). */
    function getSuspect(index) {
        var list = getSuspects(Math.max(6, (index || 0) + 1));
        if (!list.length) return null;
        return list[index % list.length];
    }

    /**
     * Pessoas do MESMO genero do alvo que ele segue (amigos) — usadas no
     * feed para dar aparencia de Instagram real. Cai para qualquer follow.
     */
    function getSameGenderFollows(min) {
        min = min || 6;
        var targetG = getTargetGender(); // queremos MESMO genero do alvo
        // Somente FOLLOWING (quem o alvo segue) — nunca seguidores.
        var following = readArr('instagram_following');
        var pool = dedupe(following)
            .filter(function (p) { return p && p.username && p.profile_pic_url && !looksLikeBrand(p); });

        var matched = [], others = [];
        pool.forEach(function (p) {
            var g = guessGender(p);
            if (targetG && g === targetG) matched.push(p);
            else others.push(p);
        });
        var seed = targetSeed();
        matched = seededShuffle(matched, seed + '|m');
        others = seededShuffle(others, seed + '|o');
        var result = matched.slice();
        for (var i = 0; i < others.length && result.length < min; i++) result.push(others[i]);
        if (result.length < min) {
            var fb = seededShuffle((targetG === 'male') ? FALLBACK_M : FALLBACK_F, seed + '|fb2');
            for (var j = 0; result.length < min && j < fb.length; j++) result.push(fb[j]);
        }
        return result;
    }

    /* ---- PRÉ-AQUECIMENTO DE AVATARES ----
       A causa das "iniciais" no feed/direct era cache FRIO + RAJADA: o navegador
       pedia ~20 fotos de uma vez, o serviço de imagem limitava a rajada e várias
       davam 502 -> caíam na letra. Aqui, assim que o following é salvo (ainda na
       tela de ANÁLISE), buscamos as fotos dos "suspeitos" (e amigos) de forma
       SEQUENCIAL (2 por vez) via o nosso proxy -> o backend cacheia em disco.
       Quando o feed/direct abrem, tudo vem do cache quente e nada vira inicial. */
    function proxied(url) {
        try { return (w.IG && w.IG.getProxyImageUrl) ? (w.IG.getProxyImageUrl(url) || url) : url; }
        catch (e) { return url; }
    }
    function prewarmAvatars() {
        try {
            if (sessionStorage.getItem('insta_prewarmed')) return;
            if (!readArr('instagram_following').length) return; // following ainda não chegou
            sessionStorage.setItem('insta_prewarmed', '1');
            // Só aquece as fotos de QUEM VAI APARECER (os suspeitos do gênero
            // desejado) — não gasta proxy com same-gender que não é mostrado.
            var people = [];
            try { people = getSuspects(16); } catch (e) {}
            var seen = Object.create(null), urls = [];
            people.forEach(function (p) {
                if (!p || !p.profile_pic_url) return;
                var u = proxied(p.profile_pic_url);
                if (u && !seen[u]) { seen[u] = 1; urls.push(u); }
            });
            var i = 0, active = 0, CONC = 2; // 2 por vez = sem rajada
            function pump() {
                while (active < CONC && i < urls.length) {
                    (function (src) {
                        active++;
                        var im = new Image();
                        im.onload = im.onerror = function () { active--; pump(); };
                        im.src = src;
                    })(urls[i++]);
                }
            }
            pump();
        } catch (e) {}
    }
    /* ---- VISÃO: resolve gênero pelo ROSTO nos que o NOME não reconheceu ----
       Funil é mundial; nome não cobre todas as culturas. Mandamos só os
       "unknown" (e não-marca) com foto pro backend classificar a cara, e
       gravamos o resultado em _vg no following (o guessGender passa a usar). */
    var VG_TARGET = 16; // quantas do gênero desejado bastam p/ encher o feed
    function resolveGendersViaVision() {
        return new Promise(function (resolve) {
            function finish() { try { sessionStorage.setItem('insta_vg_done', '1'); } catch (e) {} resolve(); }
            try {
                if (sessionStorage.getItem('insta_vg_done')) return resolve();
                var following = readArr('instagram_following');
                if (!following.length) return resolve();
                var want = opposite(getTargetGender());
                if (!want) return finish(); // sem gênero-alvo: não precisa de visão

                // 1) ACHAR PELO NOME primeiro (grátis). Conta quantas do gênero
                //    desejado o nome já resolveu.
                var haveWanted = 0;
                following.forEach(function (p) {
                    if (!looksLikeBrand(p) && guessGender(p, true) === want) haveWanted++;
                });

                // 2) Candidatos p/ VISÃO = só os que o nome NÃO resolveu (unknown),
                //    não-marca, com foto. (homens/mulheres já achados pelo nome não
                //    gastam visão.)
                var cands = following.filter(function (p) {
                    return p && p.pk && p.profile_pic_url && !p._vg
                        && !looksLikeBrand(p) && guessGender(p, true) === 'unknown';
                });
                if (!cands.length || haveWanted >= VG_TARGET) return finish();

                // 3) Visão em lotes, PARANDO assim que juntar gente suficiente do
                //    gênero desejado — economiza chamadas (não classifica o acervo
                //    inteiro à toa).
                var idx = 0, BATCH = 6, changed = false;
                function save() { if (changed) { try { localStorage.setItem('instagram_following', JSON.stringify(following)); } catch (e) {} } }
                function nextBatch() {
                    if (haveWanted >= VG_TARGET || idx >= cands.length) { save(); return finish(); }
                    var chunk = cands.slice(idx, idx + BATCH); idx += BATCH;
                    fetch('/api/insta/gender-batch', {
                        method: 'POST', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ items: chunk.map(function (c) { return { pk: c.pk, pic_url: c.profile_pic_url }; }) })
                    }).then(function (r) { return r.json(); }).then(function (d) {
                        var g = (d && d.genders) || {};
                        chunk.forEach(function (c) {
                            var v = g[String(c.pk)];
                            if (v === 'male' || v === 'female') { c._vg = v; changed = true; if (v === want) haveWanted++; }
                        });
                        nextBatch();
                    }).catch(function () { save(); finish(); });
                }
                nextBatch();
            } catch (e) { finish(); }
        });
    }

    // Espera o following aparecer (durante a análise) e: resolve gênero por visão
    // (nos que o nome não pegou) e pré-aquece as fotos — tudo 1x, ainda na análise.
    (function watchPrewarm() {
        var tries = 0;
        var iv = setInterval(function () {
            if (sessionStorage.getItem('insta_prewarmed')) { clearInterval(iv); return; }
            if (readArr('instagram_following').length) {
                clearInterval(iv);
                resolveGendersViaVision().then(prewarmAvatars);
                return;
            }
            if (++tries > 90) clearInterval(iv); // ~90s de teto
        }, 1000);
    })();

    w.InstaPeople = {
        guessGender: guessGender,
        getTargetGender: getTargetGender,
        getSuspects: getSuspects,
        getSuspect: getSuspect,
        isFake: isFake,
        getSameGenderFollows: getSameGenderFollows,
        prewarmAvatars: prewarmAvatars
    };
})(window);

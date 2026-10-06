(function () {
    var T = {
        'Skip to content': { pt: 'Pular para o conteúdo', es: 'Saltar al contenido', fr: 'Aller au contenu', it: 'Vai al contenuto', de: 'Zum Inhalt' },
        'Home': { pt: 'Início', es: 'Inicio', fr: 'Accueil', it: 'Home', de: 'Start' },
        'Articles': { pt: 'Artigos', es: 'Artículos', fr: 'Articles', it: 'Articoli', de: 'Artikel' },
        'Platforms': { pt: 'Plataformas', es: 'Plataformas', fr: 'Plateformes', it: 'Piattaforme', de: 'Plattformen' },
        'Tools': { pt: 'Ferramentas', es: 'Herramientas', fr: 'Outils', it: 'Strumenti', de: 'Werkzeuge' },
        'Alerts': { pt: 'Alertas', es: 'Alertas', fr: 'Alertes', it: 'Avvisi', de: 'Warnungen' },
        'Updated Content for 2026': { pt: 'Conteúdo atualizado para 2026', es: 'Contenido actualizado para 2026', fr: 'Contenu mis à jour pour 2026', it: 'Contenuti aggiornati per il 2026', de: 'Aktualisierte Inhalte für 2026' },
        'Master': { pt: 'Domine', es: 'Domina', fr: 'Maîtrisez', it: 'Padroneggia', de: 'Meistern Sie' },
        'Digital Security': { pt: 'a segurança digital', es: 'la seguridad digital', fr: 'la sécurité numérique', it: 'la sicurezza digitale', de: 'die digitale Sicherheit' },
        'on Social Media': { pt: 'nas redes sociais', es: 'en las redes sociales', fr: 'sur les réseaux sociaux', it: 'sui social network', de: 'in sozialen Netzwerken' },
        'Practical guides for WhatsApp, Instagram and your other accounts. What to do when someone asks for a code, a click or a payment.': {
            pt: 'Guias práticos para WhatsApp, Instagram e suas outras contas. O que fazer quando alguém pede um código, um clique ou um pagamento.',
            es: 'Guías prácticas para WhatsApp, Instagram y tus otras cuentas. Qué hacer cuando alguien pide un código, un clic o un pago.',
            fr: 'Guides pratiques pour WhatsApp, Instagram et vos autres comptes. Que faire quand quelqu’un demande un code, un clic ou un paiement.',
            it: 'Guide pratiche per WhatsApp, Instagram e gli altri account. Cosa fare quando qualcuno chiede un codice, un clic o un pagamento.',
            de: 'Praktische Leitfäden für WhatsApp, Instagram und Ihre anderen Konten. Was tun, wenn jemand einen Code, einen Klick oder eine Zahlung verlangt.'
        },
        'Get Started': { pt: 'Começar', es: 'Empezar', fr: 'Commencer', it: 'Inizia', de: 'Loslegen' },
        'View Tools': { pt: 'Ver ferramentas', es: 'Ver herramientas', fr: 'Voir les outils', it: 'Vedi gli strumenti', de: 'Werkzeuge ansehen' },
        'Scroll to explore': { pt: 'Role para explorar', es: 'Desplázate para explorar', fr: 'Faites défiler pour explorer', it: 'Scorri per esplorare', de: 'Scrollen zum Entdecken' },
        'Protection by': { pt: 'Proteção por', es: 'Protección por', fr: 'Protection par', it: 'Protezione per', de: 'Schutz pro' },
        'Platform': { pt: 'plataforma', es: 'plataforma', fr: 'plateforme', it: 'piattaforma', de: 'Plattform' },
        'Specialized guides for each social network. Learn specific vulnerabilities and how to protect yourself.': {
            pt: 'Guias específicos para cada rede. Veja os riscos de cada uma e como se proteger.',
            es: 'Guías específicas para cada red. Conoce los riesgos de cada una y cómo protegerte.',
            fr: 'Guides propres à chaque réseau. Comprenez les risques de chacun et comment vous protéger.',
            it: 'Guide specifiche per ogni social. Scopri i rischi di ciascuno e come proteggerti.',
            de: 'Eigene Leitfäden für jedes Netzwerk. Lernen Sie die Risiken kennen und wie Sie sich schützen.'
        },
        'Cloning, spying and scams. Learn to identify and protect yourself from major threats.': {
            pt: 'Clonagem, espionagem e golpes. Aprenda a identificar e se proteger das principais ameaças.',
            es: 'Clonación, espionaje y estafas. Aprende a identificarlas y a protegerte de las principales amenazas.',
            fr: 'Clonage, espionnage et arnaques. Apprenez à les reconnaître et à vous en protéger.',
            it: 'Clonazione, spionaggio e truffe. Impara a riconoscerli e a proteggerti.',
            de: 'Klonen, Ausspähen und Betrug. Lernen Sie, die wichtigsten Gefahren zu erkennen und sich zu schützen.'
        },
        'Two-step verification': { pt: 'Verificação em duas etapas', es: 'Verificación en dos pasos', fr: 'Validation en deux étapes', it: 'Verifica in due passaggi', de: 'Bestätigung in zwei Schritten' },
        'Cloning protection': { pt: 'Proteção contra clonagem', es: 'Protección contra clonación', fr: 'Protection contre le clonage', it: 'Protezione dalla clonazione', de: 'Schutz vor Klonen' },
        'Most common scams': { pt: 'Golpes mais comuns', es: 'Estafas más comunes', fr: 'Arnaques les plus courantes', it: 'Truffe più comuni', de: 'Die häufigsten Betrugsmaschen' },
        'End-to-end encryption': { pt: 'Criptografia de ponta a ponta', es: 'Cifrado de extremo a extremo', fr: 'Chiffrement de bout en bout', it: 'Crittografia end-to-end', de: 'Ende-zu-Ende-Verschlüsselung' },
        'Explore Guide': { pt: 'Ver guia', es: 'Ver guía', fr: 'Voir le guide', it: 'Apri la guida', de: 'Leitfaden öffnen' },
        'Account hacking, phishing and identity theft. Protect your profile and privacy.': {
            pt: 'Invasão de conta, phishing e roubo de identidade. Proteja seu perfil e sua privacidade.',
            es: 'Hackeo de cuentas, phishing y robo de identidad. Protege tu perfil y tu privacidad.',
            fr: 'Piratage de compte, hameçonnage et vol d’identité. Protégez votre profil et votre vie privée.',
            it: 'Account violati, phishing e furto d’identità. Proteggi il profilo e la privacy.',
            de: 'Kontoübernahme, Phishing und Identitätsdiebstahl. Schützen Sie Profil und Privatsphäre.'
        },
        'Two-factor authentication': { pt: 'Autenticação de dois fatores', es: 'Autenticación de dos factores', fr: 'Authentification à deux facteurs', it: 'Autenticazione a due fattori', de: 'Zwei-Faktor-Authentifizierung' },
        'Hacked account recovery': { pt: 'Recuperar conta invadida', es: 'Recuperar una cuenta hackeada', fr: 'Récupérer un compte piraté', it: 'Recuperare un account violato', de: 'Gehacktes Konto wiederherstellen' },
        'Privacy settings': { pt: 'Ajustes de privacidade', es: 'Ajustes de privacidad', fr: 'Réglages de confidentialité', it: 'Impostazioni privacy', de: 'Privatsphäre-Einstellungen' },
        'Suspicious DM links': { pt: 'Links suspeitos no direct', es: 'Enlaces sospechosos en DM', fr: 'Liens suspects en message privé', it: 'Link sospetti nei DM', de: 'Verdächtige Links in Direktnachrichten' },
        'Data privacy, compromised accounts and security for content creators.': {
            pt: 'Privacidade de dados, contas comprometidas e segurança para quem cria conteúdo.',
            es: 'Privacidad de datos, cuentas comprometidas y seguridad para creadores de contenido.',
            fr: 'Confidentialité des données, comptes compromis et sécurité pour les créateurs.',
            it: 'Privacy dei dati, account compromessi e sicurezza per chi crea contenuti.',
            de: 'Datenschutz, kompromittierte Konten und Sicherheit für Creator.'
        },
        'Personal data protection': { pt: 'Proteção de dados pessoais', es: 'Protección de datos personales', fr: 'Protection des données personnelles', it: 'Protezione dei dati personali', de: 'Schutz personenbezogener Daten' },
        'Private account settings': { pt: 'Conta privada', es: 'Cuenta privada', fr: 'Compte privé', it: 'Account privato', de: 'Privates Konto' },
        'Live stream scams': { pt: 'Golpes em lives', es: 'Estafas en directos', fr: 'Arnaques en live', it: 'Truffe nelle live', de: 'Betrug in Livestreams' },
        'Child safety': { pt: 'Segurança de crianças', es: 'Seguridad infantil', fr: 'Sécurité des enfants', it: 'Sicurezza dei minori', de: 'Kindersicherheit' },
        'Secret screenshots, location and leaks. Understand the platform\'s risks.': {
            pt: 'Capturas secretas, localização e vazamentos. Entenda os riscos da plataforma.',
            es: 'Capturas secretas, ubicación y filtraciones. Entiende los riesgos de la plataforma.',
            fr: 'Captures d’écran, localisation et fuites. Comprenez les risques de la plateforme.',
            it: 'Screenshot nascosti, posizione e fughe di dati. Capisci i rischi della piattaforma.',
            de: 'Geheime Screenshots, Standort und Leaks. Verstehen Sie die Risiken der Plattform.'
        },
        'Snap Map and location': { pt: 'Snap Map e localização', es: 'Snap Map y ubicación', fr: 'Snap Map et localisation', it: 'Snap Map e posizione', de: 'Snap Map und Standort' },
        'Screenshot detection': { pt: 'Aviso de captura de tela', es: 'Aviso de captura de pantalla', fr: 'Détection des captures d’écran', it: 'Avviso di screenshot', de: 'Hinweis bei Screenshots' },
        'Disappearing messages': { pt: 'Mensagens que somem', es: 'Mensajes que desaparecen', fr: 'Messages éphémères', it: 'Messaggi che spariscono', de: 'Verschwindende Nachrichten' },
        'Fake profiles, account hijacking and personal information leaks.': {
            pt: 'Perfis falsos, sequestro de conta e vazamento de dados pessoais.',
            es: 'Perfiles falsos, secuestro de cuentas y filtración de datos personales.',
            fr: 'Faux profils, vol de compte et fuite d’informations personnelles.',
            it: 'Profili falsi, furto di account e fughe di dati personali.',
            de: 'Fake-Profile, Kontodiebstahl und Leaks persönlicher Daten.'
        },
        'Login alerts': { pt: 'Alertas de login', es: 'Alertas de inicio de sesión', fr: 'Alertes de connexion', it: 'Avvisi di accesso', de: 'Anmeldewarnungen' },
        'Trusted contacts': { pt: 'Contatos de confiança', es: 'Contactos de confianza', fr: 'Contacts de confiance', it: 'Contatti fidati', de: 'Vertrauenswürdige Kontakte' },
        'Cloned profiles': { pt: 'Perfis clonados', es: 'Perfiles clonados', fr: 'Profils clonés', it: 'Profili clonati', de: 'Geklonte Profile' },
        'Safe Marketplace': { pt: 'Marketplace seguro', es: 'Marketplace seguro', fr: 'Marketplace plus sûr', it: 'Marketplace più sicuro', de: 'Sicherer Marketplace' },
        'Secret chats, malicious bots and security in groups and channels.': {
            pt: 'Conversas secretas, bots maliciosos e segurança em grupos e canais.',
            es: 'Chats secretos, bots maliciosos y seguridad en grupos y canales.',
            fr: 'Discussions secrètes, bots malveillants et sécurité dans les groupes et canaux.',
            it: 'Chat segrete, bot dannosi e sicurezza in gruppi e canali.',
            de: 'Geheime Chats, schädliche Bots und Sicherheit in Gruppen und Kanälen.'
        },
        'Secret vs regular chats': { pt: 'Chat secreto e chat normal', es: 'Chat secreto y chat normal', fr: 'Discussion secrète ou normale', it: 'Chat segreta o normale', de: 'Geheimer oder normaler Chat' },
        'Two-step password': { pt: 'Senha de duas etapas', es: 'Contraseña de dos pasos', fr: 'Mot de passe en deux étapes', it: 'Password in due passaggi', de: 'Passwort in zwei Schritten' },
        'Dangerous bots': { pt: 'Bots perigosos', es: 'Bots peligrosos', fr: 'Bots dangereux', it: 'Bot pericolosi', de: 'Gefährliche Bots' },
        'Active sessions': { pt: 'Sessões ativas', es: 'Sesiones activas', fr: 'Sessions actives', it: 'Sessioni attive', de: 'Aktive Sitzungen' },
        'Trending': { pt: 'Em alta', es: 'Tendencias', fr: 'Tendances', it: 'Di tendenza', de: 'Beliebt' },
        'Most Read': { pt: 'Principais', es: 'Principales', fr: 'Meilleurs', it: 'Principali', de: 'Meistgelesene' },
        'Updated content on the latest techniques and vulnerabilities discovered.': {
            pt: 'Conteúdo atualizado sobre os riscos mais recentes e como se proteger.',
            es: 'Contenido actualizado sobre los riesgos más recientes y cómo protegerte.',
            fr: 'Contenu à jour sur les risques récents et comment vous en protéger.',
            it: 'Contenuti aggiornati sui rischi recenti e su come proteggerti.',
            de: 'Aktuelle Inhalte zu neuen Risiken und dazu, wie Sie sich schützen.'
        },
        'All': { pt: 'Todos', es: 'Todos', fr: 'Tous', it: 'Tutti', de: 'Alle' },
        'Protection': { pt: 'Proteção', es: 'Protección', fr: 'Protection', it: 'Protezione', de: 'Schutz' },
        'Hot': { pt: 'Destaque', es: 'Destacado', fr: 'À la une', it: 'In evidenza', de: 'Highlight' },
        'New': { pt: 'Novo', es: 'Nuevo', fr: 'Nouveau', it: 'Nuovo', de: 'Neu' },
        'Alert': { pt: 'Alerta', es: 'Alerta', fr: 'Alerte', it: 'Allerta', de: 'Alarm' },
        '5 min read': { pt: '5 min de leitura', es: '5 min de lectura', fr: '5 min de lecture', it: '5 min di lettura', de: '5 Min. Lesezeit' },
        '8 min read': { pt: '8 min de leitura', es: '8 min de lectura', fr: '8 min de lecture', it: '8 min di lettura', de: '8 Min. Lesezeit' },
        '12 min read': { pt: '12 min de leitura', es: '12 min de lectura', fr: '12 min de lecture', it: '12 min di lettura', de: '12 Min. Lesezeit' },
        '6 min read': { pt: '6 min de leitura', es: '6 min de lectura', fr: '6 min de lecture', it: '6 min di lettura', de: '6 Min. Lesezeit' },
        '7 min read': { pt: '7 min de leitura', es: '7 min de lectura', fr: '7 min de lecture', it: '7 min di lettura', de: '7 Min. Lesezeit' },
        'How to protect your WhatsApp if someone asks for a code': {
            pt: 'Como proteger seu WhatsApp se pedirem um código',
            es: 'Cómo proteger tu WhatsApp si te piden un código',
            fr: 'Comment protéger votre WhatsApp si l’on vous demande un code',
            it: 'Come proteggere WhatsApp se ti chiedono un codice',
            de: 'WhatsApp schützen, wenn jemand einen Code verlangt'
        },
        'Discover the 7 most used techniques to clone WhatsApp, how the verification code scam works and step-by-step to shield your account.': {
            pt: 'Como reconhecer o golpe do código de verificação e o que fazer para blindar a conta.',
            es: 'Cómo reconocer la estafa del código de verificación y qué hacer para blindar la cuenta.',
            fr: 'Comment reconnaître l’arnaque du code de vérification et quoi faire pour protéger le compte.',
            it: 'Come riconoscere la truffa del codice di verifica e cosa fare per proteggere l’account.',
            de: 'Wie Sie den Betrug mit dem Bestätigungscode erkennen und das Konto absichern.'
        },
        'CyberShield Desk': { pt: 'Redação CyberShield', es: 'Redacción CyberShield', fr: 'Rédaction CyberShield', it: 'Redazione CyberShield', de: 'CyberShield Redaktion' },
        'Read Article': { pt: 'Ler artigo', es: 'Leer artículo', fr: 'Lire l’article', it: 'Leggi l’articolo', de: 'Artikel lesen' },
        'Instagram Account Hacked? The Ultimate Recovery Guide': {
            pt: 'Conta do Instagram invadida? O guia para recuperar',
            es: '¿Hackearon tu Instagram? La guía para recuperarla',
            fr: 'Compte Instagram piraté ? Le guide pour le récupérer',
            it: 'Account Instagram violato? La guida per recuperarlo',
            de: 'Instagram-Konto gehackt? So stellen Sie es wieder her'
        },
        'Complete step-by-step to recover your account, even when the email was changed. Includes direct support contact.': {
            pt: 'Passo a passo para recuperar a conta, mesmo se o e-mail foi trocado. Com o contato do suporte.',
            es: 'Paso a paso para recuperar la cuenta, incluso si cambiaron el correo. Incluye el contacto de soporte.',
            fr: 'Les étapes pour récupérer le compte, même si l’e-mail a été changé. Avec le contact du support.',
            it: 'I passaggi per recuperare l’account, anche se l’e-mail è stata cambiata. Con il contatto dell’assistenza.',
            de: 'Schritte zur Wiederherstellung, auch wenn die E-Mail geändert wurde. Mit Support-Kontakt.'
        },
        'Two-Factor Authentication: The Complete Guide for All Networks': {
            pt: 'Autenticação de dois fatores: o guia para todas as redes',
            es: 'Autenticación de dos factores: la guía para todas las redes',
            fr: 'Authentification à deux facteurs : le guide pour tous les réseaux',
            it: 'Autenticazione a due fattori: la guida per tutti i social',
            de: 'Zwei-Faktor-Authentifizierung: der Leitfaden für alle Netzwerke'
        },
        'Set up 2FA correctly on all your accounts. SMS, Authenticator or physical key? Find out which one to use.': {
            pt: 'Ative o 2FA do jeito certo em todas as contas. SMS, aplicativo ou chave física: qual usar.',
            es: 'Activa el 2FA bien en todas tus cuentas. SMS, app o llave física: cuál usar.',
            fr: 'Activez la double authentification sur tous vos comptes. SMS, application ou clé physique : que choisir.',
            it: 'Attiva il 2FA nel modo giusto su tutti gli account. SMS, app o chiave fisica: quale usare.',
            de: 'Richten Sie 2FA richtig ein. SMS, App oder Sicherheitsschlüssel: was Sie nutzen sollten.'
        },
        'Money Transfer Scams on WhatsApp: How to Identify and Never Fall For Them': {
            pt: 'Golpes de transferência no WhatsApp: como identificar e não cair',
            es: 'Estafas de transferencia en WhatsApp: cómo identificarlas y no caer',
            fr: 'Arnaques de virement sur WhatsApp : comment les reconnaître',
            it: 'Truffe di bonifico su WhatsApp: come riconoscerle',
            de: 'Überweisungsbetrug auf WhatsApp: so erkennen Sie ihn'
        },
        'Complete analysis of social engineering tactics used. Real conversation examples and warning signs.': {
            pt: 'Como esses golpes conversam com você e quais sinais devem fazer você parar.',
            es: 'Cómo hablan estas estafas y qué señales deben hacerte parar.',
            fr: 'Comment ces arnaques vous parlent et quels signes doivent vous arrêter.',
            it: 'Come ti parlano queste truffe e quali segnali devono farti fermare.',
            de: 'Wie diese Betrugsmaschen schreiben und welche Zeichen Sie stoppen sollten.'
        },
        'Privacy on TikTok: Your Data Is More Exposed Than You Think': {
            pt: 'Privacidade no TikTok: seus dados ficam mais expostos do que parece',
            es: 'Privacidad en TikTok: tus datos están más expuestos de lo que crees',
            fr: 'Confidentialité sur TikTok : vos données sont plus exposées que vous ne le pensez',
            it: 'Privacy su TikTok: i tuoi dati sono più esposti di quanto pensi',
            de: 'Privatsphäre auf TikTok: Ihre Daten sind exponierter, als Sie denken'
        },
        'What TikTok collects about you, where that data goes and how to minimize your exposure on the platform.': {
            pt: 'O que o TikTok coleta, para onde esses dados vão e como reduzir sua exposição.',
            es: 'Qué recoge TikTok, a dónde van esos datos y cómo reducir tu exposición.',
            fr: 'Ce que TikTok collecte, où vont ces données et comment limiter votre exposition.',
            it: 'Cosa raccoglie TikTok, dove finiscono quei dati e come ridurre l’esposizione.',
            de: 'Was TikTok sammelt, wohin die Daten gehen und wie Sie die Preisgabe verringern.'
        },
        'Phishing on Instagram: The Fake Pages That Steal Thousands of Accounts': {
            pt: 'Phishing no Instagram: as páginas falsas que roubam contas',
            es: 'Phishing en Instagram: las páginas falsas que roban cuentas',
            fr: 'Hameçonnage sur Instagram : les fausses pages qui volent des comptes',
            it: 'Phishing su Instagram: le pagine false che rubano account',
            de: 'Phishing auf Instagram: die gefälschten Seiten, die Konten stehlen'
        },
        'How to identify phishing links in DMs, stories and bio. Real examples of exposed fake pages.': {
            pt: 'Como identificar links falsos no direct, nos stories e na bio.',
            es: 'Cómo identificar enlaces falsos en los DM, las historias y la bio.',
            fr: 'Comment repérer les faux liens en message privé, dans les stories et dans la bio.',
            it: 'Come riconoscere i link falsi nei DM, nelle storie e nella bio.',
            de: 'Wie Sie falsche Links in Direktnachrichten, Storys und in der Bio erkennen.'
        },
        'View All Articles': { pt: 'Ver todos os artigos', es: 'Ver todos los artículos', fr: 'Voir tous les articles', it: 'Vedi tutti gli articoli', de: 'Alle Artikel ansehen' },
        'Techniques': { pt: 'Técnicas', es: 'Técnicas', fr: 'Techniques', it: 'Tecniche', de: 'Methoden' },
        'Know the': { pt: 'Conheça os', es: 'Conoce los', fr: 'Comprendre les', it: 'Scopri i', de: 'Diese' },
        'Attack Methods': { pt: 'métodos de ataque', es: 'métodos de ataque', fr: 'méthodes d’attaque', it: 'metodi di attacco', de: 'Angriffsmethoden' },
        'Understanding how hackers attack is the first step to protect yourself. Knowledge is your best defense.': {
            pt: 'Entender o golpe é o primeiro passo para se proteger. Conhecimento é a melhor defesa.',
            es: 'Entender el ataque es el primer paso para protegerte. El conocimiento es la mejor defensa.',
            fr: 'Comprendre l’attaque est le premier pas pour vous protéger. La connaissance est votre meilleure défense.',
            it: 'Capire l’attacco è il primo passo per proteggerti. La conoscenza è la difesa migliore.',
            de: 'Den Angriff zu verstehen ist der erste Schritt zum Schutz. Wissen ist die beste Verteidigung.'
        },
        'Fake pages identical to the original that capture your credentials. The most common and effective method.': {
            pt: 'Páginas falsas, idênticas à original, que capturam sua senha. O método mais comum.',
            es: 'Páginas falsas, idénticas a la original, que capturan tu contraseña. El método más común.',
            fr: 'De fausses pages, identiques à l’originale, qui capturent votre mot de passe. La méthode la plus courante.',
            it: 'Pagine false, identiche all’originale, che catturano la password. Il metodo più comune.',
            de: 'Gefälschte Seiten, die wie das Original aussehen und Ihr Passwort abfangen. Die häufigste Methode.'
        },
        'Frequency': { pt: 'Frequência', es: 'Frecuencia', fr: 'Fréquence', it: 'Frequenza', de: 'Häufigkeit' },
        'Danger': { pt: 'Perigo', es: 'Peligro', fr: 'Danger', it: 'Pericolo', de: 'Gefahr' },
        'Learn more': { pt: 'Saiba mais', es: 'Saber más', fr: 'En savoir plus', it: 'Scopri di più', de: 'Mehr erfahren' },
        'Social Engineering': { pt: 'Engenharia social', es: 'Ingeniería social', fr: 'Ingénierie sociale', it: 'Ingegneria sociale', de: 'Social Engineering' },
        'Psychological manipulation to obtain information or access. Hackers exploit human trust.': {
            pt: 'Manipulação para conseguir informação ou acesso. O golpe explora a confiança.',
            es: 'Manipulación para conseguir información o acceso. El ataque explota la confianza.',
            fr: 'Manipulation pour obtenir une information ou un accès. L’attaque exploite la confiance.',
            it: 'Manipolazione per ottenere informazioni o accesso. L’attacco sfrutta la fiducia.',
            de: 'Manipulation, um an Informationen oder Zugang zu kommen. Der Angriff nutzt Vertrauen aus.'
        },
        'SIM Swapping': { pt: 'Troca de chip', es: 'Duplicado de SIM', fr: 'Échange de SIM', it: 'SIM swap', de: 'SIM-Tausch' },
        'Phone chip cloning to intercept SMS and verification codes. Extremely dangerous.': {
            pt: 'Alguém pede um chip novo no seu número para receber SMS e códigos. Muito perigoso.',
            es: 'Alguien pide un chip nuevo con tu número para recibir SMS y códigos. Muy peligroso.',
            fr: 'Quelqu’un demande une nouvelle carte SIM à votre numéro pour recevoir les SMS et les codes. Très dangereux.',
            it: 'Qualcuno chiede una nuova SIM con il tuo numero per ricevere SMS e codici. Molto pericoloso.',
            de: 'Jemand lässt eine neue SIM auf Ihre Nummer ausstellen, um SMS und Codes zu erhalten. Sehr gefährlich.'
        },
        'Brute Force': { pt: 'Força bruta', es: 'Fuerza bruta', fr: 'Force brute', it: 'Forza bruta', de: 'Brute Force' },
        'Automatic attempts of thousands of password combinations. Weak passwords are vulnerable.': {
            pt: 'Tentativas automáticas de milhares de senhas. Senha fraca não segura a conta.',
            es: 'Intentos automáticos de miles de contraseñas. Una contraseña débil no sostiene la cuenta.',
            fr: 'Des milliers de mots de passe essayés automatiquement. Un mot de passe faible ne tient pas.',
            it: 'Migliaia di password provate in automatico. Una password debole non regge.',
            de: 'Tausende Passwörter werden automatisch probiert. Ein schwaches Passwort hält nicht stand.'
        },
        'Man-in-the-Middle': { pt: 'Interceptação', es: 'Interceptación', fr: 'Interception', it: 'Intercettazione', de: 'Man-in-the-Middle' },
        'Interception of communications on public Wi-Fi networks. Your data can be captured.': {
            pt: 'Alguém no meio da conexão, sobretudo em Wi-Fi público, pode ler o que você envia.',
            es: 'Alguien en medio de la conexión, sobre todo en Wi-Fi público, puede leer lo que envías.',
            fr: 'Quelqu’un au milieu de la connexion, surtout sur un Wi-Fi public, peut lire ce que vous envoyez.',
            it: 'Qualcuno in mezzo alla connessione, soprattutto su Wi-Fi pubblico, può leggere ciò che invii.',
            de: 'Jemand in der Verbindung, vor allem im öffentlichen WLAN, kann mitlesen, was Sie senden.'
        },
        'Malware & Spyware': { pt: 'Malware e spyware', es: 'Malware y spyware', fr: 'Malware et spyware', it: 'Malware e spyware', de: 'Malware und Spyware' },
        'Malicious software installed on the device that monitors everything. Keyloggers are common.': {
            pt: 'Programa instalado no aparelho que observa o que você faz. Registrador de teclado é comum.',
            es: 'Programa instalado en el dispositivo que observa lo que haces. El registrador de teclado es común.',
            fr: 'Logiciel installé sur l’appareil qui observe ce que vous faites. L’enregistreur de frappe est courant.',
            it: 'Programma installato sul dispositivo che osserva ciò che fai. Il registratore di tasti è comune.',
            de: 'Programm auf dem Gerät, das beobachtet, was Sie tun. Tastatur-Logger sind üblich.'
        },
        'Free and paid resources to increase your digital security.': {
            pt: 'Recursos gratuitos e pagos para aumentar sua segurança digital.',
            es: 'Recursos gratuitos y de pago para aumentar tu seguridad digital.',
            fr: 'Ressources gratuites et payantes pour renforcer votre sécurité.',
            it: 'Risorse gratuite e a pagamento per aumentare la tua sicurezza.',
            de: 'Kostenlose und kostenpflichtige Mittel, um Ihre digitale Sicherheit zu erhöhen.'
        },
        'Manager': { pt: 'Gerenciador', es: 'Gestor', fr: 'Gestionnaire', it: 'Gestore', de: 'Manager' },
        'Password Managers': { pt: 'Gerenciadores de senha', es: 'Gestores de contraseñas', fr: 'Gestionnaires de mots de passe', it: 'Gestori di password', de: 'Passwort-Manager' },
        'Store all your passwords securely and automatically generate strong passwords.': {
            pt: 'Guarde todas as senhas com segurança e gere senhas fortes automaticamente.',
            es: 'Guarda todas tus contraseñas de forma segura y genera contraseñas fuertes.',
            fr: 'Rangez tous vos mots de passe en sécurité et générez-en de solides automatiquement.',
            it: 'Conserva tutte le password in sicurezza e generane di forti in automatico.',
            de: 'Speichern Sie alle Passwörter sicher und lassen Sie starke Passwörter erzeugen.'
        },
        'View Comparison': { pt: 'Ver comparação', es: 'Ver comparación', fr: 'Voir la comparaison', it: 'Vedi il confronto', de: 'Vergleich ansehen' },
        'Authentication': { pt: 'Autenticação', es: 'Autenticación', fr: 'Authentification', it: 'Autenticazione', de: 'Authentifizierung' },
        'Authenticator Apps': { pt: 'Apps autenticadores', es: 'Apps de autenticación', fr: 'Applications d’authentification', it: 'App di autenticazione', de: 'Authenticator-Apps' },
        'Verification codes more secure than SMS. Essential for account protection.': {
            pt: 'Códigos mais seguros que o SMS. Essencial para proteger a conta.',
            es: 'Códigos más seguros que el SMS. Esencial para proteger la cuenta.',
            fr: 'Des codes plus sûrs que le SMS. Indispensable pour protéger le compte.',
            it: 'Codici più sicuri dell’SMS. Essenziali per proteggere l’account.',
            de: 'Codes, die sicherer sind als SMS. Wichtig für den Kontoschutz.'
        },
        'Privacy': { pt: 'Privacidade', es: 'Privacidad', fr: 'Confidentialité', it: 'Privacy', de: 'Privatsphäre' },
        'Trusted VPNs': { pt: 'VPNs confiáveis', es: 'VPN de confianza', fr: 'VPN de confiance', it: 'VPN affidabili', de: 'Vertrauenswürdige VPNs' },
        'Browse with privacy and protect your data on public networks.': {
            pt: 'Navegue com mais privacidade e proteja seus dados em redes públicas.',
            es: 'Navega con más privacidad y protege tus datos en redes públicas.',
            fr: 'Naviguez plus discrètement et protégez vos données sur les réseaux publics.',
            it: 'Naviga con più privacy e proteggi i dati sulle reti pubbliche.',
            de: 'Surfen Sie privater und schützen Sie Ihre Daten in öffentlichen Netzen.'
        },
        'Verification': { pt: 'Verificação', es: 'Verificación', fr: 'Vérification', it: 'Verifica', de: 'Prüfung' },
        'Breach Checkers': { pt: 'Consulta de vazamentos', es: 'Consulta de filtraciones', fr: 'Vérification de fuites', it: 'Controllo delle fughe di dati', de: 'Leak-Prüfung' },
        'Find out if your data has already been exposed in data breaches.': {
            pt: 'Veja se seus dados já apareceram em algum vazamento.',
            es: 'Comprueba si tus datos ya aparecieron en alguna filtración.',
            fr: 'Vérifiez si vos données sont déjà apparues dans une fuite.',
            it: 'Controlla se i tuoi dati sono già comparsi in una fuga.',
            de: 'Prüfen Sie, ob Ihre Daten schon in einem Leak aufgetaucht sind.'
        },
        'Check Now': { pt: 'Consultar agora', es: 'Consultar ahora', fr: 'Vérifier maintenant', it: 'Controlla ora', de: 'Jetzt prüfen' },
        'Test': { pt: 'Teste', es: 'Test', fr: 'Test', it: 'Test', de: 'Test' },
        'Are Your Accounts': { pt: 'Suas contas estão', es: '¿Tus cuentas están', fr: 'Vos comptes sont-ils', it: 'I tuoi account sono', de: 'Sind Ihre Konten' },
        'Secure?': { pt: 'seguras?', es: 'seguras?', fr: 'sûrs ?', it: 'al sicuro?', de: 'sicher?' },
        'Take our quick test and discover your security level on social media. Get personalized recommendations.': {
            pt: 'Faça o teste rápido e veja seu nível de segurança nas redes. Você recebe recomendações práticas.',
            es: 'Haz el test rápido y ve tu nivel de seguridad en redes. Recibes recomendaciones prácticas.',
            fr: 'Faites le test rapide et voyez votre niveau de sécurité. Vous recevez des conseils pratiques.',
            it: 'Fai il test rapido e vedi il tuo livello di sicurezza. Ricevi consigli pratici.',
            de: 'Machen Sie den kurzen Test und sehen Sie Ihr Sicherheitsniveau. Sie bekommen praktische Tipps.'
        },
        '10 critical points analysis': { pt: 'Análise de 10 pontos críticos', es: 'Análisis de 10 puntos críticos', fr: 'Analyse de 10 points critiques', it: 'Analisi di 10 punti critici', de: 'Prüfung von 10 kritischen Punkten' },
        'Instant result': { pt: 'Resultado na hora', es: 'Resultado al instante', fr: 'Résultat immédiat', it: 'Risultato subito', de: 'Sofortiges Ergebnis' },
        'Practical recommendations': { pt: 'Recomendações práticas', es: 'Recomendaciones prácticas', fr: 'Recommandations pratiques', it: 'Raccomandazioni pratiche', de: 'Praktische Empfehlungen' },
        '100% free and anonymous': { pt: '100% grátis e anônimo', es: '100% gratis y anónimo', fr: '100 % gratuit et anonyme', it: '100% gratis e anonimo', de: '100 % kostenlos und anonym' },
        'Start Free Test': { pt: 'Começar o teste grátis', es: 'Empezar el test gratis', fr: 'Commencer le test gratuit', it: 'Inizia il test gratuito', de: 'Kostenlosen Test starten' },
        'Your Score': { pt: 'Sua nota', es: 'Tu puntuación', fr: 'Votre score', it: 'Il tuo punteggio', de: 'Ihr Wert' },
        'Critical (0-30)': { pt: 'Crítico (0-30)', es: 'Crítico (0-30)', fr: 'Critique (0-30)', it: 'Critico (0-30)', de: 'Kritisch (0-30)' },
        'Medium (31-70)': { pt: 'Médio (31-70)', es: 'Medio (31-70)', fr: 'Moyen (31-70)', it: 'Medio (31-70)', de: 'Mittel (31-70)' },
        'Secure (71-100)': { pt: 'Seguro (71-100)', es: 'Seguro (71-100)', fr: 'Sûr (71-100)', it: 'Sicuro (71-100)', de: 'Sicher (71-100)' },
        'Your digital security portal. Knowledge is the best protection against online threats.': {
            pt: 'Seu portal de segurança digital. Conhecimento é a melhor proteção contra ameaças online.',
            es: 'Tu portal de seguridad digital. El conocimiento es la mejor protección contra las amenazas en línea.',
            fr: 'Votre portail de sécurité numérique. La connaissance est la meilleure protection contre les menaces en ligne.',
            it: 'Il tuo portale di sicurezza digitale. La conoscenza è la migliore protezione contro le minacce online.',
            de: 'Ihr Portal für digitale Sicherheit. Wissen ist der beste Schutz vor Bedrohungen im Netz.'
        },
        'Resources': { pt: 'Recursos', es: 'Recursos', fr: 'Ressources', it: 'Risorse', de: 'Ressourcen' },
        'All Articles': { pt: 'Todos os artigos', es: 'Todos los artículos', fr: 'Tous les articles', it: 'Tutti gli articoli', de: 'Alle Artikel' },
        'Glossary': { pt: 'Glossário', es: 'Glosario', fr: 'Glossaire', it: 'Glossario', de: 'Glossar' },
        'Security Test': { pt: 'Teste de segurança', es: 'Test de seguridad', fr: 'Test de sécurité', it: 'Test di sicurezza', de: 'Sicherheitstest' },
        'Contact': { pt: 'Contato', es: 'Contacto', fr: 'Contact', it: 'Contatto', de: 'Kontakt' },
        'Legal': { pt: 'Legal', es: 'Legal', fr: 'Mentions', it: 'Note legali', de: 'Rechtliches' },
        'Terms of Use': { pt: 'Termos de uso', es: 'Términos de uso', fr: 'Conditions d’utilisation', it: 'Termini di utilizzo', de: 'Nutzungsbedingungen' },
        'Privacy Policy': { pt: 'Política de privacidade', es: 'Política de privacidad', fr: 'Politique de confidentialité', it: 'Informativa privacy', de: 'Datenschutz' },
        'Disclaimer': { pt: 'Aviso', es: 'Aviso', fr: 'Avertissement', it: 'Avvertenza', de: 'Hinweis' },
        'Notice:': { pt: 'Aviso:', es: 'Aviso:', fr: 'Avis :', it: 'Avviso:', de: 'Hinweis:' },
        'All content is provided for educational purposes only. Misuse of described techniques may be illegal. Be responsible.': {
            pt: 'Todo o conteúdo é apenas educativo. O uso indevido das técnicas descritas pode ser ilegal. Seja responsável.',
            es: 'Todo el contenido es solo educativo. El mal uso de las técnicas descritas puede ser ilegal. Sé responsable.',
            fr: 'Tout le contenu est fourni à des fins éducatives. Un usage abusif des techniques décrites peut être illégal. Soyez responsable.',
            it: 'Tutti i contenuti sono solo educativi. L’uso improprio delle tecniche descritte può essere illegale. Sii responsabile.',
            de: 'Alle Inhalte dienen nur der Bildung. Missbrauch der beschriebenen Techniken kann illegal sein. Handeln Sie verantwortungsvoll.'
        },
        '© 2026 CyberShield. All rights reserved.': { pt: '© 2026 CyberShield. Todos os direitos reservados.', es: '© 2026 CyberShield. Todos los derechos reservados.', fr: '© 2026 CyberShield. Tous droits réservés.', it: '© 2026 CyberShield. Tutti i diritti riservati.', de: '© 2026 CyberShield. Alle Rechte vorbehalten.' },
        // Rótulos de páginas internas (artigos / plataformas)
        'Newsletter': { pt: 'Novidades', es: 'Boletín', fr: 'Newsletter', it: 'Newsletter', de: 'Newsletter' },
        'Common Scams': { pt: 'Golpes comuns', es: 'Estafas comunes', fr: 'Arnaques courantes', it: 'Truffe comuni', de: 'Häufige Betrugsmaschen' },
        'Cloning': { pt: 'Clonagem', es: 'Clonación', fr: 'Clonage', it: 'Clonazione', de: 'Klonen' },
        'Recovery': { pt: 'Recuperação', es: 'Recuperación', fr: 'Récupération', it: 'Recupero', de: 'Wiederherstellung' },
        'Related Articles': { pt: 'Artigos relacionados', es: 'Artículos relacionados', fr: 'Articles liés', it: 'Articoli correlati', de: 'Ähnliche Artikel' },
        'Security Alerts': { pt: 'Alertas de segurança', es: 'Alertas de seguridad', fr: 'Alertes de sécurité', it: 'Avvisi di sicurezza', de: 'Sicherheitswarnungen' },
        'Get notified about new scams first.': { pt: 'Saiba primeiro sobre novos golpes.', es: 'Entérate primero de las nuevas estafas.', fr: 'Soyez informé en premier des nouvelles arnaques.', it: 'Scopri per primo le nuove truffe.', de: 'Erfahren Sie als Erster von neuen Betrugsmaschen.' },
        'Subscribe': { pt: 'Inscrever-se', es: 'Suscribirse', fr: 'S’abonner', it: 'Iscriviti', de: 'Abonnieren' },
        'Share:': { pt: 'Compartilhar:', es: 'Compartir:', fr: 'Partager :', it: 'Condividi:', de: 'Teilen:' },
        'Read more': { pt: 'Ler mais', es: 'Leer más', fr: 'Lire la suite', it: 'Leggi di più', de: 'Weiterlesen' }
    };

    var TITLES = {
        en: 'CyberShield | Digital Security & Social Media Protection',
        pt: 'CyberShield | Segurança digital e proteção nas redes',
        es: 'CyberShield | Seguridad digital y protección en redes',
        fr: 'CyberShield | Sécurité numérique et protection des comptes',
        it: 'CyberShield | Sicurezza digitale e protezione degli account',
        de: 'CyberShield | Digitale Sicherheit und Schutz der Konten'
    };

    var DESCS = {
        en: 'Learn advanced digital protection techniques, social media security and how to protect your accounts from hackers.',
        pt: 'Guias práticos de proteção digital para WhatsApp, Instagram e outras contas.',
        es: 'Guías prácticas de protección digital para WhatsApp, Instagram y otras cuentas.',
        fr: 'Guides pratiques de protection numérique pour WhatsApp, Instagram et les autres comptes.',
        it: 'Guide pratiche di protezione digitale per WhatsApp, Instagram e gli altri account.',
        de: 'Praktische Leitfäden zum digitalen Schutz für WhatsApp, Instagram und andere Konten.'
    };

    function skipped(node) {
        var p = node.parentElement;
        while (p) {
            if (p.classList && (p.classList.contains('lang-selector') || p.classList.contains('lang-suggestion'))) return true;
            p = p.parentElement;
        }
        return false;
    }

    var BLOCKS = {
        'articles-title': {
            pt: 'Artigos <span class="gradient-text">mais lidos</span>',
            es: 'Artículos <span class="gradient-text">más leídos</span>',
            fr: 'Articles <span class="gradient-text">les plus lus</span>',
            it: 'Articoli <span class="gradient-text">più letti</span>',
            de: 'Meistgelesene <span class="gradient-text">Artikel</span>'
        },
        'tools-title': {
            pt: 'Ferramentas de <span class="gradient-text">proteção</span>',
            es: 'Herramientas de <span class="gradient-text">protección</span>',
            fr: 'Outils de <span class="gradient-text">protection</span>',
            it: 'Strumenti di <span class="gradient-text">protezione</span>',
            de: '<span class="gradient-text">Schutz</span>-Werkzeuge'
        }
    };

    function apply(lang) {
        if (!document.body) return;
        var isShell = document.documentElement.getAttribute('data-cs-shell') === 'en';
        var blocks = document.querySelectorAll('[data-cs-block]');
        for (var b = 0; b < blocks.length; b++) {
            if (!blocks[b].__csHtml) blocks[b].__csHtml = blocks[b].innerHTML;
            else blocks[b].innerHTML = blocks[b].__csHtml;
        }
        // Na home (shell completo) traduzimos a página inteira. Nas páginas
        // internas (artigos/plataformas) só traduzimos o "chrome" (menu,
        // breadcrumb, rodapé, barra lateral) para não misturar idiomas no
        // meio do texto do artigo.
        var roots = isShell ? [document.body]
            : Array.prototype.slice.call(document.querySelectorAll('nav, header, footer, aside, .breadcrumb, .breadcrumbs, .nav-actions'));
        var nodes = [];
        for (var r = 0; r < roots.length; r++) {
            var walker = document.createTreeWalker(roots[r], NodeFilter.SHOW_TEXT, null);
            while (walker.nextNode()) nodes.push(walker.currentNode);
        }
        for (var i = 0; i < nodes.length; i++) {
            var n = nodes[i];
            if (skipped(n)) continue;
            if (!n.__csOrig) n.__csOrig = n.nodeValue;
            var raw = n.__csOrig;
            var trimmed = raw.trim();
            var norm = trimmed.replace(/\s+/g, ' ');
            if (!norm || !T[norm] || lang === 'en' || !T[norm][lang]) {
                n.nodeValue = raw;
                continue;
            }
            var lead = raw.match(/^\s*/)[0];
            var trail = raw.match(/\s*$/)[0];
            n.nodeValue = lead + T[norm][lang] + trail;
        }
        if (TITLES[lang]) document.title = TITLES[lang];
        var meta = document.querySelector('meta[name="description"]');
        if (meta && DESCS[lang]) meta.setAttribute('content', DESCS[lang]);
        for (var j = 0; j < blocks.length; j++) {
            var id = blocks[j].getAttribute('data-cs-block');
            if (lang !== 'en' && BLOCKS[id] && BLOCKS[id][lang]) blocks[j].innerHTML = BLOCKS[id][lang];
        }
    }

    window.csApplyLang = apply;

    // Idioma efetivo:
    // - Home (servida inline): o servidor marca data-cs-lang pelo país do IP.
    //   Guardamos esse idioma para as páginas internas herdarem.
    // - Páginas internas (artigos, plataformas): não têm data-cs-lang, então
    //   lêem o idioma guardado e traduzem o "miolo" (menu, rodapé, cookie, CTAs).
    // - Escolha manual no seletor tem prioridade.
    var el = document.documentElement;
    var serverLang = el.getAttribute('data-cs-lang');
    var lang = 'en';
    try {
        var chosen = localStorage.getItem('cyberShieldLangChosen') === '1';
        var saved = localStorage.getItem('cyberShieldLang');
        if (serverLang && TITLES[serverLang]) {
            lang = serverLang;
            if (!chosen) { try { localStorage.setItem('cyberShieldLang', serverLang); } catch (e2) {} }
            else if (saved && TITLES[saved]) { lang = saved; }
        } else if (saved && TITLES[saved]) {
            lang = saved;
        }
    } catch (e) {}
    if (lang !== 'en') {
        el.setAttribute('data-cs-lang', lang);
        el.lang = lang;
        if (document.body) apply(lang);
        else document.addEventListener('DOMContentLoaded', function () { apply(lang); });
    }
})();

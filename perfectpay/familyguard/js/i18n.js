/**
 * FamilyGuard — motor de idiomas.
 *
 * Ordem de resolução do idioma:
 *   1. ?lang=xx na URL          (link direto / anúncio segmentado)
 *   2. escolha manual salva     (localStorage fg_lang)
 *   3. país do IP via /api/geo  (assíncrono, só refina se não houve escolha manual)
 *   4. navigator.language       (palpite síncrono, evita tela em branco)
 *   5. inglês
 *
 * Uso no HTML: <h1 data-i18n="hero.title"></h1>
 *              <input data-i18n-ph="e.email">
 *              <p data-i18n-html="o.sub">  (permite <b>, <br>)
 */
(function () {
    var LANGS = ['en', 'es', 'pt', 'fr', 'it', 'de'];

    var LANG_NAMES = {
        en: 'English', es: 'Español', pt: 'Português',
        fr: 'Français', it: 'Italiano', de: 'Deutsch'
    };

    // País → idioma. Só os que importam; o resto cai em inglês.
    var BY_COUNTRY = {
        BR: 'pt', PT: 'pt', AO: 'pt', MZ: 'pt',
        ES: 'es', MX: 'es', AR: 'es', CO: 'es', CL: 'es', PE: 'es', VE: 'es',
        EC: 'es', GT: 'es', BO: 'es', DO: 'es', HN: 'es', PY: 'es', SV: 'es',
        NI: 'es', CR: 'es', PA: 'es', UY: 'es', PR: 'es', CU: 'es',
        FR: 'fr', BE: 'fr', LU: 'fr', MC: 'fr', SN: 'fr', CI: 'fr', CM: 'fr',
        IT: 'it', SM: 'it', VA: 'it',
        DE: 'de', AT: 'de', CH: 'de', LI: 'de'
    };

    var DICT = {
        en: {
            'brand': 'FamilyGuard',
            'nav.lang': 'Language',
            'nav.privacy': 'Privacy',
            'nav.terms': 'Terms',
            'title.home': 'FamilyGuard — Parental monitoring, done right',
            'title.quiz': 'FamilyGuard — Build your family plan',
            'title.offer': 'FamilyGuard — Your family plan',
            'title.welcome': 'FamilyGuard — You\u2019re all set',
            'title.privacy': 'FamilyGuard — Privacy Policy',
            'title.terms': 'FamilyGuard — Terms of Service',
            'back': 'Back',
            'continue': 'Continue',
            'progress.step': 'Step',
            'progress.of': 'of',
            'transparent': 'Transparent by design — your child always knows it is on.',

            'hero.badge': 'Parental monitoring, done right',
            'hero.title': 'Protect your kids online — without spying on them',
            'hero.sub': 'Screen-time limits, content filters and risk alerts that your child can see. No hidden tracking, ever.',
            'q.who': 'Who would you like to protect?',
            'opt.son': 'My son',
            'opt.daughter': 'My daughter',
            'opt.both': 'More than one child',
            'trust.1': 'Works on iPhone & Android',
            'trust.2': 'No hidden tracking',
            'trust.3': 'Cancel anytime',
            'footnote': 'FamilyGuard is for parents and legal guardians monitoring their own minor children, with the child\u2019s awareness.',

            'q.age': 'How old is your child?',
            'age.hint': 'Age changes what we recommend — stronger filters for younger kids, risk alerts for teens.',
            'age.u8': 'Under 8',
            'age.8': '8 to 11',
            'age.12': '12 to 14',
            'age.15': '15 to 17',

            'q.apps': 'Which apps does your child use the most?',
            'apps.hint': 'Select all that apply — we tune the alerts to these.',

            'q.concern': 'What worries you the most right now?',
            'c.strangers': 'Strangers contacting them',
            'c.bully': 'Cyberbullying',
            'c.content': 'Inappropriate content',
            'c.screen': 'Too much screen time',
            'c.where': 'Not knowing where they are',

            'q.device': 'Which device does your child use?',
            'dev.android': 'Android',
            'dev.iphone': 'iPhone',
            'q.phone': 'Where should we send the setup link?',
            'phone.hint': 'We text a one-time setup link to your child\u2019s device. Setup takes about 2 minutes.',
            'phone.invalid': 'Enter a valid phone number.',
            'consent': 'I am the parent or legal guardian, and I will let my child know that FamilyGuard is active on their device.',
            'consent.req': 'Please confirm this to continue.',
            'cta.build': 'Build my family plan',

            'b.title': 'Building your family plan',
            'b.1': 'Matching content filters to your child\u2019s age',
            'b.2': 'Setting healthy screen-time defaults',
            'b.3': 'Enabling risk alerts for the apps you selected',
            'b.4': 'Preparing your parent dashboard',
            'b.done': 'Your plan is ready',

            'o.badge': 'Recommended for your family',
            'o.title': 'Your family plan is ready',
            'o.sub': 'Built from what you told us. You can change every setting later.',
            'o.includes': 'What every plan includes',
            'f.1': 'Screen-time limits per app and category, with gentle countdowns',
            'f.2': 'Content filters that adapt to your child\u2019s age',
            'f.3': 'Risk alerts for bullying words and contact from strangers',
            'f.4': 'Arrival notifications when they get home, to school or practice',
            'f.5': 'Weekly reports written to start a conversation, not a fight',
            'f.6': '"Ask for more time" requests you approve from your phone',
            'o.popular': 'Most popular',
            'plan.basic': 'Basic',
            'plan.family': 'Family',
            'plan.premium': 'Premium',
            'plan.basic.d': 'Up to 3 devices',
            'plan.family.d': 'Up to 10 devices',
            'plan.premium.d': 'Unlimited devices',
            'plan.month': '/mo',
            'plan.b1': 'Screen-time limits',
            'plan.b2': 'Basic content filter',
            'plan.b3': 'Arrival notifications',
            'plan.b4': 'Email support',
            'plan.f1': 'Everything in Basic',
            'plan.f2': 'Risk alerts',
            'plan.f3': 'Weekly reports',
            'plan.f4': '"Ask for more time"',
            'plan.f5': 'Priority support',
            'plan.p1': 'Everything in Family',
            'plan.p2': 'Advanced location zones',
            'plan.p3': 'Social media insights',
            'plan.p4': 'Dedicated onboarding',
            'o.trial': 'Start 7-day free trial',
            'o.secure': 'Secure checkout · Cancel in one click · No card to start',
            'g.title': '30-day money-back guarantee',
            'g.text': 'Try FamilyGuard with your family. If it is not right for you, write to us within 30 days and we refund everything.',
            'faq.title': 'Questions, answered',
            'faq.q1': 'Will my child know FamilyGuard is installed?',
            'faq.a1': 'Yes — and that is on purpose. A small shield icon stays visible on their device. Transparency turns screen time into a conversation instead of a hunt for secrets.',
            'faq.q2': 'Can I read my child\u2019s private messages?',
            'faq.a2': 'No. FamilyGuard does not show message contents. It flags risk signals — contact from unknown accounts, bullying language, adult content — so you know when to talk to your child.',
            'faq.q3': 'Which devices are supported?',
            'faq.a3': 'iPhone, iPad, Android phones and tablets, and Chromebooks. Settings sync across every device on your family plan.',
            'faq.q4': 'What data do you store?',
            'faq.a4': 'App usage, visited domains (not full addresses) and location points. Everything is encrypted, never sold, and you can delete it at any time from your dashboard.',
            'faq.q5': 'Can I cancel anytime?',
            'faq.a5': 'Yes, in one click from your dashboard. No contract and no cancellation fee.',

            'e.title': 'Start your free trial',
            'e.sub': 'We will email your setup link. No card required.',
            'e.name': 'Your name',
            'e.email': 'Your email',
            'e.submit': 'Create my account',
            'e.invalid': 'Enter a valid email address.',
            'e.sending': 'Creating your account…',

            'w.title': 'You are all set',
            'w.text': 'Check your inbox — we sent your setup link plus a short guide on how to tell your child about FamilyGuard.',
            'w.home': 'Back to home'
        },

        es: {
            'brand': 'FamilyGuard',
            'nav.lang': 'Idioma',
            'nav.privacy': 'Privacidad',
            'nav.terms': 'Términos',
            'title.home': 'FamilyGuard — Control parental, bien hecho',
            'title.quiz': 'FamilyGuard — Arma tu plan familiar',
            'title.offer': 'FamilyGuard — Tu plan familiar',
            'title.welcome': 'FamilyGuard — Todo listo',
            'title.privacy': 'FamilyGuard — Política de privacidad',
            'title.terms': 'FamilyGuard — Términos de servicio',
            'back': 'Volver',
            'continue': 'Continuar',
            'progress.step': 'Paso',
            'progress.of': 'de',
            'transparent': 'Transparente por diseño: tu hijo siempre sabe que está activo.',

            'hero.badge': 'Control parental, bien hecho',
            'hero.title': 'Protege a tus hijos en internet — sin espiarlos',
            'hero.sub': 'Límites de pantalla, filtros de contenido y alertas de riesgo que tu hijo puede ver. Sin seguimiento oculto, nunca.',
            'q.who': '¿A quién quieres proteger?',
            'opt.son': 'Mi hijo',
            'opt.daughter': 'Mi hija',
            'opt.both': 'Más de un hijo',
            'trust.1': 'Funciona en iPhone y Android',
            'trust.2': 'Sin seguimiento oculto',
            'trust.3': 'Cancela cuando quieras',
            'footnote': 'FamilyGuard es para padres y tutores legales que supervisan a sus propios hijos menores, con conocimiento del menor.',

            'q.age': '¿Qué edad tiene tu hijo?',
            'age.hint': 'La edad cambia lo que recomendamos: filtros más fuertes para los pequeños, alertas de riesgo para adolescentes.',
            'age.u8': 'Menos de 8',
            'age.8': 'De 8 a 11',
            'age.12': 'De 12 a 14',
            'age.15': 'De 15 a 17',

            'q.apps': '¿Qué aplicaciones usa más tu hijo?',
            'apps.hint': 'Selecciona todas las que apliquen: ajustamos las alertas a ellas.',

            'q.concern': '¿Qué te preocupa más ahora mismo?',
            'c.strangers': 'Que desconocidos le escriban',
            'c.bully': 'Ciberacoso',
            'c.content': 'Contenido inapropiado',
            'c.screen': 'Demasiado tiempo de pantalla',
            'c.where': 'No saber dónde está',

            'q.device': '¿Qué dispositivo usa tu hijo?',
            'dev.android': 'Android',
            'dev.iphone': 'iPhone',
            'q.phone': '¿A dónde enviamos el enlace de instalación?',
            'phone.hint': 'Enviamos un enlace único al dispositivo de tu hijo. La instalación toma unos 2 minutos.',
            'phone.invalid': 'Introduce un número válido.',
            'consent': 'Soy el padre, madre o tutor legal, y le diré a mi hijo que FamilyGuard está activo en su dispositivo.',
            'consent.req': 'Confirma esto para continuar.',
            'cta.build': 'Crear mi plan familiar',

            'b.title': 'Creando tu plan familiar',
            'b.1': 'Ajustando los filtros a la edad de tu hijo',
            'b.2': 'Configurando límites de pantalla saludables',
            'b.3': 'Activando alertas de riesgo para las apps elegidas',
            'b.4': 'Preparando tu panel de familia',
            'b.done': 'Tu plan está listo',

            'o.badge': 'Recomendado para tu familia',
            'o.title': 'Tu plan familiar está listo',
            'o.sub': 'Creado con lo que nos contaste. Puedes cambiar cada ajuste después.',
            'o.includes': 'Lo que incluye cada plan',
            'f.1': 'Límites de pantalla por app y categoría, con avisos suaves',
            'f.2': 'Filtros de contenido que se adaptan a la edad',
            'f.3': 'Alertas de riesgo por acoso o contacto de desconocidos',
            'f.4': 'Avisos de llegada a casa, a la escuela o al entrenamiento',
            'f.5': 'Informes semanales para abrir una conversación, no una pelea',
            'f.6': 'Solicitudes de "más tiempo" que apruebas desde tu móvil',
            'o.popular': 'Más popular',
            'plan.basic': 'Básico',
            'plan.family': 'Familia',
            'plan.premium': 'Premium',
            'plan.basic.d': 'Hasta 3 dispositivos',
            'plan.family.d': 'Hasta 10 dispositivos',
            'plan.premium.d': 'Dispositivos ilimitados',
            'plan.month': '/mes',
            'plan.b1': 'Límites de tiempo de pantalla',
            'plan.b2': 'Filtro de contenido básico',
            'plan.b3': 'Avisos de llegada',
            'plan.b4': 'Soporte por email',
            'plan.f1': 'Todo lo de Básico',
            'plan.f2': 'Alertas de riesgo',
            'plan.f3': 'Informes semanales',
            'plan.f4': 'Solicitudes de "más tiempo"',
            'plan.f5': 'Soporte prioritario',
            'plan.p1': 'Todo lo de Familia',
            'plan.p2': 'Zonas de ubicación avanzadas',
            'plan.p3': 'Información de redes sociales',
            'plan.p4': 'Acompañamiento dedicado',
            'o.trial': 'Probar 7 días gratis',
            'o.secure': 'Pago seguro · Cancela con un clic · Sin tarjeta para empezar',
            'g.title': 'Garantía de 30 días',
            'g.text': 'Prueba FamilyGuard con tu familia. Si no es para ti, escríbenos en 30 días y te devolvemos todo.',
            'faq.title': 'Preguntas frecuentes',
            'faq.q1': '¿Sabrá mi hijo que FamilyGuard está instalado?',
            'faq.a1': 'Sí, y es a propósito. Un pequeño icono de escudo queda visible en su dispositivo. La transparencia convierte el tema en una conversación, no en una cacería de secretos.',
            'faq.q2': '¿Puedo leer los mensajes privados de mi hijo?',
            'faq.a2': 'No. FamilyGuard no muestra el contenido de los mensajes. Señala riesgos — contacto de cuentas desconocidas, lenguaje de acoso, contenido adulto — para que sepas cuándo hablar con tu hijo.',
            'faq.q3': '¿Qué dispositivos son compatibles?',
            'faq.a3': 'iPhone, iPad, teléfonos y tablets Android, y Chromebooks. Los ajustes se sincronizan en todos los dispositivos del plan.',
            'faq.q4': '¿Qué datos guardan?',
            'faq.a4': 'Uso de apps, dominios visitados (no direcciones completas) y puntos de ubicación. Todo cifrado, nunca vendido, y puedes borrarlo cuando quieras desde tu panel.',
            'faq.q5': '¿Puedo cancelar cuando quiera?',
            'faq.a5': 'Sí, con un clic desde tu panel. Sin contrato y sin penalización.',

            'e.title': 'Empieza tu prueba gratis',
            'e.sub': 'Te enviamos el enlace de instalación por email. Sin tarjeta.',
            'e.name': 'Tu nombre',
            'e.email': 'Tu email',
            'e.submit': 'Crear mi cuenta',
            'e.invalid': 'Introduce un email válido.',
            'e.sending': 'Creando tu cuenta…',

            'w.title': 'Todo listo',
            'w.text': 'Revisa tu correo — enviamos el enlace de instalación y una guía corta para hablar con tu hijo sobre FamilyGuard.',
            'w.home': 'Volver al inicio'
        },

        pt: {
            'brand': 'FamilyGuard',
            'nav.lang': 'Idioma',
            'nav.privacy': 'Privacidade',
            'nav.terms': 'Termos',
            'title.home': 'FamilyGuard — Controle parental, do jeito certo',
            'title.quiz': 'FamilyGuard — Monte seu plano familiar',
            'title.offer': 'FamilyGuard — Seu plano familiar',
            'title.welcome': 'FamilyGuard — Tudo pronto',
            'title.privacy': 'FamilyGuard — Política de privacidade',
            'title.terms': 'FamilyGuard — Termos de uso',
            'back': 'Voltar',
            'continue': 'Continuar',
            'progress.step': 'Etapa',
            'progress.of': 'de',
            'transparent': 'Transparente por princípio: seu filho sempre sabe que está ativo.',

            'hero.badge': 'Controle parental do jeito certo',
            'hero.title': 'Proteja seus filhos na internet — sem espionar',
            'hero.sub': 'Limites de tela, filtros de conteúdo e alertas de risco que seu filho pode ver. Sem rastreamento escondido, nunca.',
            'q.who': 'Quem você quer proteger?',
            'opt.son': 'Meu filho',
            'opt.daughter': 'Minha filha',
            'opt.both': 'Mais de um filho',
            'trust.1': 'Funciona em iPhone e Android',
            'trust.2': 'Sem rastreamento escondido',
            'trust.3': 'Cancele quando quiser',
            'footnote': 'O FamilyGuard é para pais e responsáveis legais acompanhando os próprios filhos menores, com o conhecimento da criança.',

            'q.age': 'Qual a idade do seu filho?',
            'age.hint': 'A idade muda o que recomendamos: filtros mais fortes para os menores, alertas de risco para adolescentes.',
            'age.u8': 'Menos de 8',
            'age.8': 'De 8 a 11',
            'age.12': 'De 12 a 14',
            'age.15': 'De 15 a 17',

            'q.apps': 'Quais aplicativos seu filho usa mais?',
            'apps.hint': 'Selecione todos que se aplicam — ajustamos os alertas a eles.',

            'q.concern': 'O que mais te preocupa hoje?',
            'c.strangers': 'Desconhecidos falando com ele',
            'c.bully': 'Cyberbullying',
            'c.content': 'Conteúdo inapropriado',
            'c.screen': 'Tempo de tela excessivo',
            'c.where': 'Não saber onde ele está',

            'q.device': 'Qual aparelho seu filho usa?',
            'dev.android': 'Android',
            'dev.iphone': 'iPhone',
            'q.phone': 'Para onde enviamos o link de instalação?',
            'phone.hint': 'Enviamos um link único para o aparelho do seu filho. A instalação leva cerca de 2 minutos.',
            'phone.invalid': 'Digite um número válido.',
            'consent': 'Sou o pai, mãe ou responsável legal e vou avisar meu filho que o FamilyGuard está ativo no aparelho dele.',
            'consent.req': 'Confirme para continuar.',
            'cta.build': 'Montar meu plano familiar',

            'b.title': 'Montando seu plano familiar',
            'b.1': 'Ajustando os filtros à idade do seu filho',
            'b.2': 'Definindo limites de tela saudáveis',
            'b.3': 'Ativando alertas de risco para os apps escolhidos',
            'b.4': 'Preparando seu painel de família',
            'b.done': 'Seu plano está pronto',

            'o.badge': 'Recomendado para a sua família',
            'o.title': 'Seu plano familiar está pronto',
            'o.sub': 'Montado com o que você nos contou. Você pode mudar cada ajuste depois.',
            'o.includes': 'O que todo plano inclui',
            'f.1': 'Limites de tela por app e categoria, com avisos suaves',
            'f.2': 'Filtros de conteúdo que se adaptam à idade',
            'f.3': 'Alertas de risco para bullying e contato de desconhecidos',
            'f.4': 'Aviso de chegada em casa, na escola ou no treino',
            'f.5': 'Relatórios semanais feitos para abrir conversa, não briga',
            'f.6': 'Pedidos de "mais tempo" que você aprova pelo celular',
            'o.popular': 'Mais popular',
            'plan.basic': 'Básico',
            'plan.family': 'Família',
            'plan.premium': 'Premium',
            'plan.basic.d': 'Até 3 aparelhos',
            'plan.family.d': 'Até 10 aparelhos',
            'plan.premium.d': 'Aparelhos ilimitados',
            'plan.month': '/mês',
            'plan.b1': 'Limites de tempo de tela',
            'plan.b2': 'Filtro de conteúdo básico',
            'plan.b3': 'Avisos de chegada',
            'plan.b4': 'Suporte por email',
            'plan.f1': 'Tudo do Básico',
            'plan.f2': 'Alertas de risco',
            'plan.f3': 'Relatórios semanais',
            'plan.f4': 'Pedidos de "mais tempo"',
            'plan.f5': 'Suporte prioritário',
            'plan.p1': 'Tudo do Família',
            'plan.p2': 'Zonas de localização avançadas',
            'plan.p3': 'Panorama de redes sociais',
            'plan.p4': 'Acompanhamento dedicado',
            'o.trial': 'Testar 7 dias grátis',
            'o.secure': 'Pagamento seguro · Cancele com um clique · Sem cartão para começar',
            'g.title': 'Garantia de 30 dias',
            'g.text': 'Teste o FamilyGuard com sua família. Se não for para você, escreva em até 30 dias e devolvemos tudo.',
            'faq.title': 'Perguntas frequentes',
            'faq.q1': 'Meu filho vai saber que o FamilyGuard está instalado?',
            'faq.a1': 'Sim — e isso é de propósito. Um pequeno ícone de escudo fica visível no aparelho dele. Transparência transforma o assunto em conversa, não em caça a segredos.',
            'faq.q2': 'Consigo ler as mensagens privadas do meu filho?',
            'faq.a2': 'Não. O FamilyGuard não mostra o conteúdo das mensagens. Ele sinaliza riscos — contato de contas desconhecidas, linguagem de bullying, conteúdo adulto — para você saber quando conversar.',
            'faq.q3': 'Quais aparelhos são compatíveis?',
            'faq.a3': 'iPhone, iPad, celulares e tablets Android e Chromebooks. Os ajustes sincronizam em todos os aparelhos do plano.',
            'faq.q4': 'Quais dados vocês guardam?',
            'faq.a4': 'Uso de apps, domínios visitados (não endereços completos) e pontos de localização. Tudo criptografado, nunca vendido, e você pode apagar quando quiser no painel.',
            'faq.q5': 'Posso cancelar quando quiser?',
            'faq.a5': 'Sim, com um clique no painel. Sem contrato e sem multa.',

            'e.title': 'Comece seu teste grátis',
            'e.sub': 'Enviamos o link de instalação por email. Sem cartão.',
            'e.name': 'Seu nome',
            'e.email': 'Seu email',
            'e.submit': 'Criar minha conta',
            'e.invalid': 'Digite um email válido.',
            'e.sending': 'Criando sua conta…',

            'w.title': 'Tudo pronto',
            'w.text': 'Confira seu email — enviamos o link de instalação e um guia curto de como falar com seu filho sobre o FamilyGuard.',
            'w.home': 'Voltar ao início'
        },

        fr: {
            'brand': 'FamilyGuard',
            'nav.lang': 'Langue',
            'nav.privacy': 'Confidentialité',
            'nav.terms': 'Conditions',
            'title.home': 'FamilyGuard — Le contrôle parental, bien fait',
            'title.quiz': 'FamilyGuard — Créez votre plan famille',
            'title.offer': 'FamilyGuard — Votre plan famille',
            'title.welcome': 'FamilyGuard — Tout est prêt',
            'title.privacy': 'FamilyGuard — Politique de confidentialité',
            'title.terms': 'FamilyGuard — Conditions d\u2019utilisation',
            'back': 'Retour',
            'continue': 'Continuer',
            'progress.step': 'Étape',
            'progress.of': 'sur',
            'transparent': 'Transparent par conception : votre enfant sait toujours que c\u2019est actif.',

            'hero.badge': 'Le contrôle parental, bien fait',
            'hero.title': 'Protégez vos enfants en ligne — sans les espionner',
            'hero.sub': 'Limites d\u2019écran, filtres de contenu et alertes de risque que votre enfant peut voir. Jamais de suivi caché.',
            'q.who': 'Qui souhaitez-vous protéger ?',
            'opt.son': 'Mon fils',
            'opt.daughter': 'Ma fille',
            'opt.both': 'Plusieurs enfants',
            'trust.1': 'Fonctionne sur iPhone et Android',
            'trust.2': 'Aucun suivi caché',
            'trust.3': 'Annulez à tout moment',
            'footnote': 'FamilyGuard est destiné aux parents et tuteurs légaux qui accompagnent leurs propres enfants mineurs, à la connaissance de l\u2019enfant.',

            'q.age': 'Quel âge a votre enfant ?',
            'age.hint': 'L\u2019âge change nos recommandations : filtres renforcés pour les plus jeunes, alertes de risque pour les ados.',
            'age.u8': 'Moins de 8 ans',
            'age.8': 'De 8 à 11 ans',
            'age.12': 'De 12 à 14 ans',
            'age.15': 'De 15 à 17 ans',

            'q.apps': 'Quelles applications votre enfant utilise-t-il le plus ?',
            'apps.hint': 'Sélectionnez tout ce qui s\u2019applique — nous adaptons les alertes.',

            'q.concern': 'Qu\u2019est-ce qui vous inquiète le plus aujourd\u2019hui ?',
            'c.strangers': 'Des inconnus qui le contactent',
            'c.bully': 'Le cyberharcèlement',
            'c.content': 'Le contenu inapproprié',
            'c.screen': 'Trop de temps d\u2019écran',
            'c.where': 'Ne pas savoir où il est',

            'q.device': 'Quel appareil utilise votre enfant ?',
            'dev.android': 'Android',
            'dev.iphone': 'iPhone',
            'q.phone': 'Où envoyer le lien d\u2019installation ?',
            'phone.hint': 'Nous envoyons un lien unique sur l\u2019appareil de votre enfant. L\u2019installation prend environ 2 minutes.',
            'phone.invalid': 'Saisissez un numéro valide.',
            'consent': 'Je suis le parent ou tuteur légal, et je préviendrai mon enfant que FamilyGuard est actif sur son appareil.',
            'consent.req': 'Merci de confirmer pour continuer.',
            'cta.build': 'Créer mon plan familial',

            'b.title': 'Création de votre plan familial',
            'b.1': 'Adaptation des filtres à l\u2019âge de votre enfant',
            'b.2': 'Réglage de limites d\u2019écran saines',
            'b.3': 'Activation des alertes pour les applications choisies',
            'b.4': 'Préparation de votre tableau de bord',
            'b.done': 'Votre plan est prêt',

            'o.badge': 'Recommandé pour votre famille',
            'o.title': 'Votre plan familial est prêt',
            'o.sub': 'Construit à partir de vos réponses. Vous pourrez tout modifier ensuite.',
            'o.includes': 'Inclus dans toutes les formules',
            'f.1': 'Limites d\u2019écran par application et catégorie, avec rappels doux',
            'f.2': 'Filtres de contenu adaptés à l\u2019âge',
            'f.3': 'Alertes en cas de harcèlement ou de contact inconnu',
            'f.4': 'Notifications d\u2019arrivée à la maison, à l\u2019école ou au sport',
            'f.5': 'Rapports hebdomadaires pour ouvrir le dialogue, pas le conflit',
            'f.6': 'Demandes de « plus de temps » que vous validez depuis votre téléphone',
            'o.popular': 'Le plus choisi',
            'plan.basic': 'Essentiel',
            'plan.family': 'Famille',
            'plan.premium': 'Premium',
            'plan.basic.d': 'Jusqu\u2019à 3 appareils',
            'plan.family.d': 'Jusqu\u2019à 10 appareils',
            'plan.premium.d': 'Appareils illimités',
            'plan.month': '/mois',
            'plan.b1': 'Limites de temps d\u2019écran',
            'plan.b2': 'Filtre de contenu de base',
            'plan.b3': 'Notifications d\u2019arrivée',
            'plan.b4': 'Support par e-mail',
            'plan.f1': 'Tout de l\u2019Essentiel',
            'plan.f2': 'Alertes de risque',
            'plan.f3': 'Rapports hebdomadaires',
            'plan.f4': 'Demandes de « plus de temps »',
            'plan.f5': 'Support prioritaire',
            'plan.p1': 'Tout de Famille',
            'plan.p2': 'Zones de localisation avancées',
            'plan.p3': 'Aperçu des réseaux sociaux',
            'plan.p4': 'Accompagnement dédié',
            'o.trial': 'Essayer 7 jours gratuitement',
            'o.secure': 'Paiement sécurisé · Annulation en un clic · Sans carte pour commencer',
            'g.title': 'Garantie 30 jours',
            'g.text': 'Essayez FamilyGuard en famille. Si cela ne vous convient pas, écrivez-nous sous 30 jours et nous remboursons tout.',
            'faq.title': 'Questions fréquentes',
            'faq.q1': 'Mon enfant saura-t-il que FamilyGuard est installé ?',
            'faq.a1': 'Oui — et c\u2019est voulu. Une petite icône de bouclier reste visible sur son appareil. La transparence transforme le sujet en dialogue plutôt qu\u2019en chasse aux secrets.',
            'faq.q2': 'Puis-je lire les messages privés de mon enfant ?',
            'faq.a2': 'Non. FamilyGuard n\u2019affiche pas le contenu des messages. Il signale les risques — contact de comptes inconnus, langage de harcèlement, contenu adulte — pour que vous sachiez quand en parler.',
            'faq.q3': 'Quels appareils sont pris en charge ?',
            'faq.a3': 'iPhone, iPad, téléphones et tablettes Android, et Chromebooks. Les réglages se synchronisent sur tous les appareils de la formule.',
            'faq.q4': 'Quelles données conservez-vous ?',
            'faq.a4': 'L\u2019usage des applications, les domaines visités (pas les adresses complètes) et les points de localisation. Tout est chiffré, jamais vendu, et supprimable à tout moment.',
            'faq.q5': 'Puis-je annuler quand je veux ?',
            'faq.a5': 'Oui, en un clic depuis votre tableau de bord. Sans engagement ni frais.',

            'e.title': 'Commencez votre essai gratuit',
            'e.sub': 'Nous vous envoyons le lien d\u2019installation par e-mail. Sans carte.',
            'e.name': 'Votre nom',
            'e.email': 'Votre e-mail',
            'e.submit': 'Créer mon compte',
            'e.invalid': 'Saisissez une adresse e-mail valide.',
            'e.sending': 'Création de votre compte…',

            'w.title': 'Tout est prêt',
            'w.text': 'Consultez votre boîte mail — nous avons envoyé le lien d\u2019installation et un guide court pour en parler à votre enfant.',
            'w.home': 'Retour à l\u2019accueil'
        },

        it: {
            'brand': 'FamilyGuard',
            'nav.lang': 'Lingua',
            'nav.privacy': 'Privacy',
            'nav.terms': 'Termini',
            'title.home': 'FamilyGuard — Controllo parentale, fatto bene',
            'title.quiz': 'FamilyGuard — Crea il tuo piano famiglia',
            'title.offer': 'FamilyGuard — Il tuo piano famiglia',
            'title.welcome': 'FamilyGuard — Tutto pronto',
            'title.privacy': 'FamilyGuard — Informativa sulla privacy',
            'title.terms': 'FamilyGuard — Termini di servizio',
            'back': 'Indietro',
            'continue': 'Continua',
            'progress.step': 'Passo',
            'progress.of': 'di',
            'transparent': 'Trasparente per scelta: tuo figlio sa sempre che è attivo.',

            'hero.badge': 'Controllo genitori, fatto bene',
            'hero.title': 'Proteggi i tuoi figli online — senza spiarli',
            'hero.sub': 'Limiti di schermo, filtri sui contenuti e avvisi di rischio che tuo figlio può vedere. Nessun monitoraggio nascosto.',
            'q.who': 'Chi vuoi proteggere?',
            'opt.son': 'Mio figlio',
            'opt.daughter': 'Mia figlia',
            'opt.both': 'Più di un figlio',
            'trust.1': 'Funziona su iPhone e Android',
            'trust.2': 'Nessun monitoraggio nascosto',
            'trust.3': 'Disdici quando vuoi',
            'footnote': 'FamilyGuard è per genitori e tutori legali che seguono i propri figli minori, con la consapevolezza del minore.',

            'q.age': 'Quanti anni ha tuo figlio?',
            'age.hint': 'L\u2019età cambia i consigli: filtri più forti per i piccoli, avvisi di rischio per gli adolescenti.',
            'age.u8': 'Meno di 8',
            'age.8': 'Da 8 a 11',
            'age.12': 'Da 12 a 14',
            'age.15': 'Da 15 a 17',

            'q.apps': 'Quali app usa di più tuo figlio?',
            'apps.hint': 'Seleziona tutte quelle che valgono — adattiamo gli avvisi.',

            'q.concern': 'Cosa ti preoccupa di più adesso?',
            'c.strangers': 'Sconosciuti che lo contattano',
            'c.bully': 'Cyberbullismo',
            'c.content': 'Contenuti inappropriati',
            'c.screen': 'Troppo tempo sullo schermo',
            'c.where': 'Non sapere dov\u2019è',

            'q.device': 'Quale dispositivo usa tuo figlio?',
            'dev.android': 'Android',
            'dev.iphone': 'iPhone',
            'q.phone': 'Dove inviamo il link di installazione?',
            'phone.hint': 'Inviamo un link unico al dispositivo di tuo figlio. L\u2019installazione richiede circa 2 minuti.',
            'phone.invalid': 'Inserisci un numero valido.',
            'consent': 'Sono il genitore o tutore legale e dirò a mio figlio che FamilyGuard è attivo sul suo dispositivo.',
            'consent.req': 'Conferma per continuare.',
            'cta.build': 'Crea il mio piano famiglia',

            'b.title': 'Creazione del tuo piano famiglia',
            'b.1': 'Adattamento dei filtri all\u2019età di tuo figlio',
            'b.2': 'Impostazione di limiti di schermo sani',
            'b.3': 'Attivazione degli avvisi per le app scelte',
            'b.4': 'Preparazione della tua dashboard',
            'b.done': 'Il tuo piano è pronto',

            'o.badge': 'Consigliato per la tua famiglia',
            'o.title': 'Il tuo piano famiglia è pronto',
            'o.sub': 'Costruito su ciò che ci hai detto. Puoi cambiare ogni impostazione dopo.',
            'o.includes': 'Cosa include ogni piano',
            'f.1': 'Limiti di schermo per app e categoria, con avvisi graduali',
            'f.2': 'Filtri sui contenuti che si adattano all\u2019età',
            'f.3': 'Avvisi di rischio per bullismo e contatti sconosciuti',
            'f.4': 'Notifiche di arrivo a casa, a scuola o in palestra',
            'f.5': 'Report settimanali per aprire un dialogo, non un litigio',
            'f.6': 'Richieste di "più tempo" che approvi dal telefono',
            'o.popular': 'Più scelto',
            'plan.basic': 'Base',
            'plan.family': 'Famiglia',
            'plan.premium': 'Premium',
            'plan.basic.d': 'Fino a 3 dispositivi',
            'plan.family.d': 'Fino a 10 dispositivi',
            'plan.premium.d': 'Dispositivi illimitati',
            'plan.month': '/mese',
            'plan.b1': 'Limiti di tempo sullo schermo',
            'plan.b2': 'Filtro contenuti di base',
            'plan.b3': 'Notifiche di arrivo',
            'plan.b4': 'Supporto via e-mail',
            'plan.f1': 'Tutto del piano Base',
            'plan.f2': 'Avvisi di rischio',
            'plan.f3': 'Report settimanali',
            'plan.f4': 'Richieste di "più tempo"',
            'plan.f5': 'Supporto prioritario',
            'plan.p1': 'Tutto del piano Famiglia',
            'plan.p2': 'Zone di posizione avanzate',
            'plan.p3': 'Panoramica social',
            'plan.p4': 'Affiancamento dedicato',
            'o.trial': 'Prova 7 giorni gratis',
            'o.secure': 'Pagamento sicuro · Disdici con un clic · Senza carta per iniziare',
            'g.title': 'Garanzia di 30 giorni',
            'g.text': 'Prova FamilyGuard con la tua famiglia. Se non è per te, scrivici entro 30 giorni e rimborsiamo tutto.',
            'faq.title': 'Domande frequenti',
            'faq.q1': 'Mio figlio saprà che FamilyGuard è installato?',
            'faq.a1': 'Sì — ed è voluto. Una piccola icona a scudo resta visibile sul suo dispositivo. La trasparenza trasforma il tema in dialogo invece che in caccia ai segreti.',
            'faq.q2': 'Posso leggere i messaggi privati di mio figlio?',
            'faq.a2': 'No. FamilyGuard non mostra il contenuto dei messaggi. Segnala i rischi — contatti da account sconosciuti, linguaggio da bullismo, contenuti per adulti — così sai quando parlarne.',
            'faq.q3': 'Quali dispositivi sono supportati?',
            'faq.a3': 'iPhone, iPad, telefoni e tablet Android e Chromebook. Le impostazioni si sincronizzano su tutti i dispositivi del piano.',
            'faq.q4': 'Quali dati conservate?',
            'faq.a4': 'Uso delle app, domini visitati (non gli indirizzi completi) e punti di posizione. Tutto crittografato, mai venduto, e cancellabile quando vuoi.',
            'faq.q5': 'Posso disdire quando voglio?',
            'faq.a5': 'Sì, con un clic dalla dashboard. Nessun contratto e nessuna penale.',

            'e.title': 'Inizia la prova gratuita',
            'e.sub': 'Ti inviamo il link di installazione per e-mail. Senza carta.',
            'e.name': 'Il tuo nome',
            'e.email': 'La tua e-mail',
            'e.submit': 'Crea il mio account',
            'e.invalid': 'Inserisci un\u2019e-mail valida.',
            'e.sending': 'Creazione account…',

            'w.title': 'Tutto pronto',
            'w.text': 'Controlla la posta — abbiamo inviato il link di installazione e una guida breve per parlarne con tuo figlio.',
            'w.home': 'Torna alla home'
        },

        de: {
            'brand': 'FamilyGuard',
            'nav.lang': 'Sprache',
            'nav.privacy': 'Datenschutz',
            'nav.terms': 'AGB',
            'title.home': 'FamilyGuard — Kinderschutz, richtig gemacht',
            'title.quiz': 'FamilyGuard — Familienplan erstellen',
            'title.offer': 'FamilyGuard — Ihr Familienplan',
            'title.welcome': 'FamilyGuard — Alles bereit',
            'title.privacy': 'FamilyGuard — Datenschutzerklärung',
            'title.terms': 'FamilyGuard — Nutzungsbedingungen',
            'back': 'Zurück',
            'continue': 'Weiter',
            'progress.step': 'Schritt',
            'progress.of': 'von',
            'transparent': 'Transparent by Design: Ihr Kind weiß immer, dass es aktiv ist.',

            'hero.badge': 'Kinderschutz richtig gemacht',
            'hero.title': 'Schützen Sie Ihre Kinder online — ohne sie auszuspähen',
            'hero.sub': 'Bildschirmzeiten, Inhaltsfilter und Risiko-Hinweise, die Ihr Kind sehen kann. Niemals heimliche Überwachung.',
            'q.who': 'Wen möchten Sie schützen?',
            'opt.son': 'Meinen Sohn',
            'opt.daughter': 'Meine Tochter',
            'opt.both': 'Mehrere Kinder',
            'trust.1': 'Für iPhone und Android',
            'trust.2': 'Keine heimliche Überwachung',
            'trust.3': 'Jederzeit kündbar',
            'footnote': 'FamilyGuard ist für Eltern und Erziehungsberechtigte, die ihre eigenen minderjährigen Kinder begleiten — mit Wissen des Kindes.',

            'q.age': 'Wie alt ist Ihr Kind?',
            'age.hint': 'Das Alter bestimmt unsere Empfehlung: stärkere Filter für Kleinere, Risiko-Hinweise für Teenager.',
            'age.u8': 'Unter 8',
            'age.8': '8 bis 11',
            'age.12': '12 bis 14',
            'age.15': '15 bis 17',

            'q.apps': 'Welche Apps nutzt Ihr Kind am meisten?',
            'apps.hint': 'Wählen Sie alles Passende — wir stimmen die Hinweise darauf ab.',

            'q.concern': 'Was macht Ihnen aktuell die größten Sorgen?',
            'c.strangers': 'Fremde, die es kontaktieren',
            'c.bully': 'Cybermobbing',
            'c.content': 'Unpassende Inhalte',
            'c.screen': 'Zu viel Bildschirmzeit',
            'c.where': 'Nicht zu wissen, wo es ist',

            'q.device': 'Welches Gerät nutzt Ihr Kind?',
            'dev.android': 'Android',
            'dev.iphone': 'iPhone',
            'q.phone': 'Wohin sollen wir den Einrichtungslink senden?',
            'phone.hint': 'Wir senden einen einmaligen Link an das Gerät Ihres Kindes. Die Einrichtung dauert etwa 2 Minuten.',
            'phone.invalid': 'Bitte eine gültige Nummer eingeben.',
            'consent': 'Ich bin Elternteil oder Erziehungsberechtigter und werde meinem Kind sagen, dass FamilyGuard auf seinem Gerät aktiv ist.',
            'consent.req': 'Bitte bestätigen, um fortzufahren.',
            'cta.build': 'Meinen Familienplan erstellen',

            'b.title': 'Ihr Familienplan wird erstellt',
            'b.1': 'Filter werden auf das Alter Ihres Kindes abgestimmt',
            'b.2': 'Gesunde Bildschirmzeiten werden gesetzt',
            'b.3': 'Risiko-Hinweise für die gewählten Apps werden aktiviert',
            'b.4': 'Ihr Eltern-Dashboard wird vorbereitet',
            'b.done': 'Ihr Plan ist fertig',

            'o.badge': 'Empfohlen für Ihre Familie',
            'o.title': 'Ihr Familienplan ist fertig',
            'o.sub': 'Erstellt aus Ihren Angaben. Sie können später jede Einstellung ändern.',
            'o.includes': 'In jedem Tarif enthalten',
            'f.1': 'Bildschirmzeiten pro App und Kategorie, mit sanften Hinweisen',
            'f.2': 'Inhaltsfilter, die sich dem Alter anpassen',
            'f.3': 'Hinweise bei Mobbing-Sprache und Kontakt von Fremden',
            'f.4': 'Ankunfts-Meldungen zu Hause, in der Schule oder beim Training',
            'f.5': 'Wochenberichte, die ein Gespräch eröffnen statt Streit',
            'f.6': '"Mehr Zeit"-Anfragen, die Sie per Handy freigeben',
            'o.popular': 'Am beliebtesten',
            'plan.basic': 'Basis',
            'plan.family': 'Familie',
            'plan.premium': 'Premium',
            'plan.basic.d': 'Bis zu 3 Geräte',
            'plan.family.d': 'Bis zu 10 Geräte',
            'plan.premium.d': 'Unbegrenzte Geräte',
            'plan.month': '/Monat',
            'plan.b1': 'Bildschirmzeit-Limits',
            'plan.b2': 'Einfacher Inhaltsfilter',
            'plan.b3': 'Ankunfts-Meldungen',
            'plan.b4': 'E-Mail-Support',
            'plan.f1': 'Alles aus Basis',
            'plan.f2': 'Risiko-Hinweise',
            'plan.f3': 'Wochenberichte',
            'plan.f4': '"Mehr Zeit"-Anfragen',
            'plan.f5': 'Bevorzugter Support',
            'plan.p1': 'Alles aus Familie',
            'plan.p2': 'Erweiterte Standortzonen',
            'plan.p3': 'Social-Media-Einblicke',
            'plan.p4': 'Persönliche Einrichtung',
            'o.trial': '7 Tage kostenlos testen',
            'o.secure': 'Sichere Zahlung · Kündigung mit einem Klick · Ohne Karte starten',
            'g.title': '30-Tage-Geld-zurück-Garantie',
            'g.text': 'Testen Sie FamilyGuard mit Ihrer Familie. Passt es nicht, schreiben Sie uns innerhalb von 30 Tagen — wir erstatten alles.',
            'faq.title': 'Häufige Fragen',
            'faq.q1': 'Merkt mein Kind, dass FamilyGuard installiert ist?',
            'faq.a1': 'Ja — und das ist Absicht. Ein kleines Schild-Symbol bleibt auf dem Gerät sichtbar. Offenheit macht aus dem Thema ein Gespräch statt einer Suche nach Geheimnissen.',
            'faq.q2': 'Kann ich die privaten Nachrichten meines Kindes lesen?',
            'faq.a2': 'Nein. FamilyGuard zeigt keine Nachrichteninhalte. Es meldet Risiken — Kontakt von unbekannten Konten, Mobbing-Sprache, Inhalte für Erwachsene — damit Sie wissen, wann ein Gespräch nötig ist.',
            'faq.q3': 'Welche Geräte werden unterstützt?',
            'faq.a3': 'iPhone, iPad, Android-Handys und -Tablets sowie Chromebooks. Einstellungen synchronisieren sich über alle Geräte des Tarifs.',
            'faq.q4': 'Welche Daten speichern Sie?',
            'faq.a4': 'App-Nutzung, besuchte Domains (nicht die vollständigen Adressen) und Standortpunkte. Alles verschlüsselt, niemals verkauft und jederzeit löschbar.',
            'faq.q5': 'Kann ich jederzeit kündigen?',
            'faq.a5': 'Ja, mit einem Klick im Dashboard. Kein Vertrag, keine Gebühr.',

            'e.title': 'Kostenlose Testphase starten',
            'e.sub': 'Wir senden den Einrichtungslink per E-Mail. Ohne Karte.',
            'e.name': 'Ihr Name',
            'e.email': 'Ihre E-Mail',
            'e.submit': 'Konto erstellen',
            'e.invalid': 'Bitte eine gültige E-Mail eingeben.',
            'e.sending': 'Konto wird erstellt…',

            'w.title': 'Alles bereit',
            'w.text': 'Schauen Sie in Ihr Postfach — wir haben den Einrichtungslink und eine kurze Anleitung für das Gespräch mit Ihrem Kind gesendet.',
            'w.home': 'Zurück zur Startseite'
        }
    };

    var STORE = 'fg_lang';
    var current = 'en';
    var chosenByUser = false;

    function normalize(code) {
        var c = String(code || '').toLowerCase().slice(0, 2);
        return LANGS.indexOf(c) !== -1 ? c : null;
    }

    function fromQuery() {
        try {
            var m = location.search.match(/[?&]lang=([a-zA-Z-]{2,5})/);
            return m ? normalize(m[1]) : null;
        } catch (e) { return null; }
    }

    function fromStore() {
        try { return normalize(localStorage.getItem(STORE)); } catch (e) { return null; }
    }

    function fromNavigator() {
        try {
            var list = navigator.languages && navigator.languages.length
                ? navigator.languages : [navigator.language];
            for (var i = 0; i < list.length; i++) {
                var n = normalize(list[i]);
                if (n) return n;
            }
        } catch (e) {}
        return null;
    }

    function t(key) {
        var d = DICT[current] || DICT.en;
        if (Object.prototype.hasOwnProperty.call(d, key)) return d[key];
        return DICT.en[key] !== undefined ? DICT.en[key] : '';
    }

    function apply(root) {
        var scope = root || document;
        try { document.documentElement.lang = current; } catch (e) {}

        scope.querySelectorAll('[data-i18n]').forEach(function (el) {
            var v = t(el.getAttribute('data-i18n'));
            if (v) el.textContent = v;
        });
        scope.querySelectorAll('[data-i18n-html]').forEach(function (el) {
            var v = t(el.getAttribute('data-i18n-html'));
            if (v) el.innerHTML = v;
        });
        scope.querySelectorAll('[data-i18n-ph]').forEach(function (el) {
            var v = t(el.getAttribute('data-i18n-ph'));
            if (v) el.setAttribute('placeholder', v);
        });
        scope.querySelectorAll('[data-i18n-aria]').forEach(function (el) {
            var v = t(el.getAttribute('data-i18n-aria'));
            if (v) el.setAttribute('aria-label', v);
        });

        // Mantém o idioma na navegação entre etapas quando veio por ?lang=
        var sel = scope.querySelector('[data-fg-lang]');
        if (sel && sel.value !== current) sel.value = current;
    }

    function set(lang, opts) {
        var n = normalize(lang);
        if (!n) return;
        current = n;
        if (!opts || opts.remember !== false) {
            chosenByUser = true;
            try { localStorage.setItem(STORE, n); } catch (e) {}
        }
        apply();
        try {
            document.dispatchEvent(new CustomEvent('fg:lang', { detail: { lang: n } }));
        } catch (e) {}
    }

    /** Monta o seletor de idioma dentro de um <select data-fg-lang>. */
    function mountSwitcher() {
        var sel = document.querySelector('[data-fg-lang]');
        if (!sel) return;
        sel.innerHTML = LANGS.map(function (l) {
            return '<option value="' + l + '">' + LANG_NAMES[l] + '</option>';
        }).join('');
        sel.value = current;
        sel.addEventListener('change', function () { set(sel.value); });
    }

    /** Refina pelo país do IP — só se o usuário nunca escolheu manualmente. */
    function refineByIP() {
        if (chosenByUser) return;
        var base = (window.FG_API || location.origin);
        fetch(base + '/api/geo', { credentials: 'omit' })
            .then(function (r) { return r.json(); })
            .then(function (d) {
                if (!d || !d.success || chosenByUser) return;
                var lang = BY_COUNTRY[String(d.country_code || '').toUpperCase()];
                if (lang && lang !== current) set(lang, { remember: false });
            })
            .catch(function () {});
    }

    function init() {
        // Palpite síncrono primeiro (nada de tela em branco esperando a rede).
        var q = fromQuery();
        var saved = fromStore();
        if (q) {
            current = q;
            chosenByUser = true;
            try { localStorage.setItem(STORE, q); } catch (e) {}
        } else if (saved) {
            current = saved;
            chosenByUser = true;
        } else {
            current = fromNavigator() || 'en';
        }

        apply();
        mountSwitcher();

        // Avisa quem renderiza texto por código (rótulo de progresso, DDI padrão).
        // Esses listeners são registrados durante o parse, então ainda estão de pé
        // aqui — sem isso eles ficariam presos no palpite inicial em inglês.
        try {
            document.dispatchEvent(new CustomEvent('fg:lang', { detail: { lang: current } }));
        } catch (e) {}

        if (!chosenByUser) refineByIP();
    }

    window.FGI18N = {
        t: t,
        set: set,
        apply: apply,
        init: init,
        get lang() { return current; },
        langs: LANGS
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();

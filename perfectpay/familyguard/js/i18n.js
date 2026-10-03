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
            'title.home': 'FamilyGuard — Healthy screen time for your family',
            'title.quiz': 'FamilyGuard — Build your family plan',
            'title.offer': 'FamilyGuard — Your family plan',
            'title.welcome': 'FamilyGuard — You\u2019re all set',
            'title.privacy': 'FamilyGuard — Privacy Policy',
            'title.terms': 'FamilyGuard — Terms of Service',
            'back': 'Back',
            'continue': 'Continue',
            'progress.step': 'Step',
            'progress.of': 'of',
            'transparent': 'Open by design — everyone in the family can see what is on.',

            'hero.badge': 'Healthy digital habits for families',
            'hero.title': 'Help your family build healthier screen habits',
            'hero.sub': 'Screen-time goals, content filters and a simple weekly summary you can all see. No hidden tracking, ever.',
            'q.who': 'Who is this plan for?',
            'opt.son': 'My son',
            'opt.daughter': 'My daughter',
            'opt.both': 'The whole family',
            'trust.1': 'Works on iPhone & Android',
            'trust.2': 'Nothing hidden',
            'trust.3': 'Cancel anytime',
            'footnote': 'FamilyGuard is a family digital-wellbeing app. It is set up by a parent or guardian together with the family, and it is always visible on the device.',

            'q.age': 'How old are they?',
            'age.hint': 'Age helps us suggest sensible starting defaults — you can change everything later.',
            'age.u8': 'Under 8',
            'age.8': '8 to 11',
            'age.12': '12 to 14',
            'age.15': '15 to 17',

            'q.apps': 'Which apps does your family use the most?',
            'apps.hint': 'Select all that apply — we suggest healthy time goals for these.',

            'q.concern': 'What would you like to improve first?',
            'c.strangers': 'Who they talk to online',
            'c.bully': 'Online kindness and safety',
            'c.content': 'The kind of content they see',
            'c.screen': 'Too much screen time',
            'c.where': 'Balancing time at home and out',

            'q.device': 'Which device should we set up first?',
            'dev.hint': 'Setup is a little different on each system — we send the right steps for the one you pick.',
            'dev.android': 'Android',
            'dev.iphone': 'iPhone',
            'q.phone': 'Where should we send the setup link?',
            'phone.hint': 'We text a one-time setup link. It takes about 2 minutes and the app stays visible on the device.',
            'phone.invalid': 'Enter a valid phone number.',
            'consent': 'I am the parent or guardian setting this up for my family, and everyone using the device will know FamilyGuard is active.',
            'consent.req': 'Please confirm this to continue.',
            'cta.build': 'Build my family plan',

            'b.title': 'Building your family plan',
            'b.1': 'Choosing age-appropriate content filters',
            'b.2': 'Setting healthy screen-time goals',
            'b.3': 'Preparing gentle reminders for the apps you picked',
            'b.4': 'Setting up your family dashboard',
            'b.done': 'Your plan is ready',

            'o.badge': 'Recommended for your family',
            'o.title': 'Your family plan is ready',
            'o.sub': 'Built from what you told us. You can change every setting later.',
            'o.includes': 'What every plan includes',
            'f.1': 'Screen-time goals per app, with gentle reminders',
            'f.2': 'Content filters that match each age',
            'f.3': 'A shared weekly summary the whole family can see',
            'f.4': 'Bedtime and downtime schedules',
            'f.5': 'Simple reports made to start a conversation',
            'f.6': '"Ask for more time" requests you approve from your phone',
            'o.popular': 'Most popular',
            'plan.basic': 'Basic',
            'plan.family': 'Family',
            'plan.premium': 'Premium',
            'plan.basic.d': 'Up to 3 devices',
            'plan.family.d': 'Up to 10 devices',
            'plan.premium.d': 'Unlimited devices',
            'plan.month': '/mo',
            'plan.b1': 'Screen-time goals',
            'plan.b2': 'Basic content filter',
            'plan.b3': 'Downtime schedules',
            'plan.b4': 'Email support',
            'plan.f1': 'Everything in Basic',
            'plan.f2': 'Shared weekly summary',
            'plan.f3': 'Family reports',
            'plan.f4': '"Ask for more time"',
            'plan.f5': 'Priority support',
            'plan.p1': 'Everything in Family',
            'plan.p2': 'Custom schedules per device',
            'plan.p3': 'App-by-app insights',
            'plan.p4': 'Guided setup help',
            'o.trial': 'Start 7-day free trial',
            'o.secure': 'Secure checkout · Cancel in one click · No card to start',
            'g.title': '30-day money-back guarantee',
            'g.text': 'Try FamilyGuard with your family. If it is not right for you, write to us within 30 days and we refund everything.',
            'faq.title': 'Questions, answered',
            'faq.q1': 'Will everyone know FamilyGuard is installed?',
            'faq.a1': 'Yes — and that is on purpose. A small icon stays visible on the device. FamilyGuard is a wellbeing tool you use together, not something hidden.',
            'faq.q2': 'Can I read someone\u2019s private messages?',
            'faq.a2': 'No. FamilyGuard never shows the content of messages, chats or calls. It only helps you manage screen time and see general app-usage summaries.',
            'faq.q3': 'Which devices are supported?',
            'faq.a3': 'iPhone, iPad, Android phones and tablets, and Chromebooks. Settings sync across every device on your family plan.',
            'faq.q4': 'What data do you store?',
            'faq.a4': 'App usage time and the settings you choose. We never read messages or browsing content. Everything is encrypted, never sold, and you can delete it at any time.',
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
            'w.text': 'Check your inbox — we sent your setup link and a short guide to get your family started.',
            'w.home': 'Back to home',

            'pv.title': 'Privacy Policy',
            'pv.lead': 'FamilyGuard is a family digital-wellbeing app that helps households manage screen time together. This page explains, in plain language, what we collect and what we never do.',
            'pv.h1': 'Who FamilyGuard is for',
            'pv.p1': 'FamilyGuard is set up by a parent or legal guardian for their own household. It is a wellbeing tool, always visible on the device, meant to be used openly with the family. It is not a tool for secretly monitoring anyone.',
            'pv.h2': 'What we collect',
            'pv.c1': 'Account details: name and email address.',
            'pv.c2': 'App usage time on the device: which apps are opened and for how long.',
            'pv.c3': 'The screen-time settings and schedules you choose.',
            'pv.c4': 'Device type, so we can send the right setup steps.',
            'pv.c5': 'Basic technical data needed to run the service, such as app version.',
            'pv.h3': 'What we never do',
            'pv.n1': 'We never read the content of messages, chats, calls or photos.',
            'pv.n2': 'We do not record the screen, keystrokes, calls or microphone.',
            'pv.n3': 'We do not hide the app — it stays visible on the device.',
            'pv.n4': 'We do not sell or rent your data, ever.',
            'pv.h4': 'Storage and deletion',
            'pv.p4': 'Data is encrypted in transit and at rest. You can delete everything at any time from the dashboard, and deleting your account removes it permanently. Uninstalling FamilyGuard stops all collection immediately.',
            'pv.h5': 'Your rights',
            'pv.p5': 'You can request a copy of your data, correct it, or have it erased by writing to <a href="mailto:support@familyguard.app">support@familyguard.app</a>. We answer within 30 days.',

            'tm.title': 'Terms of Service',
            'tm.lead': 'By creating a FamilyGuard account you agree to the terms below. FamilyGuard is a family wellbeing tool, meant to be used openly — never for secret monitoring.',
            'tm.h1': 'Acceptable use',
            'tm.p1': 'You may use FamilyGuard to manage screen time for your own household, provided that:',
            'tm.o1': 'You are a parent or legal guardian setting it up for your family.',
            'tm.o2': 'Everyone who uses the device knows FamilyGuard is installed and active.',
            'tm.o3': 'You use it only as a wellbeing and screen-time tool.',
            'tm.h2': 'What is not allowed',
            'tm.p2': 'You may not use FamilyGuard to secretly monitor anyone — a partner, family member, employee or any other person — or to read their private messages. The app cannot do this, and any attempt to misuse the service ends the account. Secretly monitoring another person may also be illegal where you live.',
            'tm.h3': 'Billing, trial and cancellation',
            'tm.p3': 'The 7-day trial requires no card. Paid plans are billed monthly and can be cancelled in one click from your dashboard, with access continuing until the end of the paid period. Every paid plan carries a 30-day money-back guarantee: write to us within 30 days of your first charge and we refund it in full.',
            'tm.h4': 'Good to know',
            'tm.p4': 'FamilyGuard helps you set goals and see general usage summaries. It does not access private content, and it is a support for family habits — not a guarantee, and not a substitute for your own judgment.',
            'tm.h5': 'Contact',
            'tm.p5': 'Questions about these terms: <a href="mailto:support@familyguard.app">support@familyguard.app</a>.'
        },

        es: {
            'brand': 'FamilyGuard',
            'nav.lang': 'Idioma',
            'nav.privacy': 'Privacidad',
            'nav.terms': 'Términos',
            'title.home': 'FamilyGuard — Tiempo de pantalla saludable para tu familia',
            'title.quiz': 'FamilyGuard — Crea tu plan familiar',
            'title.offer': 'FamilyGuard — Tu plan familiar',
            'title.welcome': 'FamilyGuard — Todo listo',
            'title.privacy': 'FamilyGuard — Política de privacidad',
            'title.terms': 'FamilyGuard — Términos del servicio',
            'back': 'Atrás',
            'continue': 'Continuar',
            'progress.step': 'Paso',
            'progress.of': 'de',
            'transparent': 'Abierto por diseño — toda la familia puede ver que está activo.',

            'hero.badge': 'Hábitos digitales saludables para la familia',
            'hero.title': 'Ayuda a tu familia a tener hábitos de pantalla más sanos',
            'hero.sub': 'Metas de tiempo de pantalla, filtros de contenido y un resumen semanal sencillo que todos pueden ver. Sin seguimiento oculto, nunca.',
            'q.who': '¿Para quién es este plan?',
            'opt.son': 'Mi hijo',
            'opt.daughter': 'Mi hija',
            'opt.both': 'Toda la familia',
            'trust.1': 'Funciona en iPhone y Android',
            'trust.2': 'Nada oculto',
            'trust.3': 'Cancela cuando quieras',
            'footnote': 'FamilyGuard es una app de bienestar digital familiar. La configura un padre o tutor junto con la familia, y siempre está visible en el dispositivo.',

            'q.age': '¿Qué edad tiene?',
            'age.hint': 'La edad nos ayuda a sugerir ajustes iniciales razonables — puedes cambiarlo todo después.',
            'age.u8': 'Menor de 8',
            'age.8': 'De 8 a 11',
            'age.12': 'De 12 a 14',
            'age.15': 'De 15 a 17',

            'q.apps': '¿Qué apps usa más tu familia?',
            'apps.hint': 'Selecciona todas las que apliquen — sugerimos metas de tiempo saludables para estas.',

            'q.concern': '¿Qué te gustaría mejorar primero?',
            'c.strangers': 'Con quién hablan en internet',
            'c.bully': 'Amabilidad y seguridad en línea',
            'c.content': 'El tipo de contenido que ven',
            'c.screen': 'Demasiado tiempo de pantalla',
            'c.where': 'Equilibrar el tiempo en casa y fuera',

            'q.device': '¿Qué dispositivo configuramos primero?',
            'dev.hint': 'La configuración cambia un poco en cada sistema — enviamos los pasos correctos para el que elijas.',
            'dev.android': 'Android',
            'dev.iphone': 'iPhone',
            'q.phone': '¿Dónde enviamos el enlace de configuración?',
            'phone.hint': 'Enviamos un enlace de configuración de un solo uso. Tarda unos 2 minutos y la app queda visible en el dispositivo.',
            'phone.invalid': 'Introduce un número de teléfono válido.',
            'consent': 'Soy el padre o tutor que configura esto para mi familia, y todos los que usan el dispositivo sabrán que FamilyGuard está activo.',
            'consent.req': 'Confirma esto para continuar.',
            'cta.build': 'Crear mi plan familiar',

            'b.title': 'Creando tu plan familiar',
            'b.1': 'Eligiendo filtros de contenido según la edad',
            'b.2': 'Definiendo metas de tiempo de pantalla saludables',
            'b.3': 'Preparando recordatorios suaves para las apps que elegiste',
            'b.4': 'Configurando tu panel familiar',
            'b.done': 'Tu plan está listo',

            'o.badge': 'Recomendado para tu familia',
            'o.title': 'Tu plan familiar está listo',
            'o.sub': 'Creado a partir de lo que nos contaste. Puedes cambiar cualquier ajuste después.',
            'o.includes': 'Qué incluye cada plan',
            'f.1': 'Metas de tiempo de pantalla por app, con recordatorios suaves',
            'f.2': 'Filtros de contenido acordes a cada edad',
            'f.3': 'Un resumen semanal compartido que toda la familia puede ver',
            'f.4': 'Horarios de descanso y hora de dormir',
            'f.5': 'Informes sencillos pensados para iniciar una conversación',
            'f.6': 'Peticiones de "más tiempo" que apruebas desde tu teléfono',
            'o.popular': 'El más elegido',
            'plan.basic': 'Básico',
            'plan.family': 'Familia',
            'plan.premium': 'Premium',
            'plan.basic.d': 'Hasta 3 dispositivos',
            'plan.family.d': 'Hasta 10 dispositivos',
            'plan.premium.d': 'Dispositivos ilimitados',
            'plan.month': '/mes',
            'plan.b1': 'Metas de tiempo de pantalla',
            'plan.b2': 'Filtro de contenido básico',
            'plan.b3': 'Horarios de descanso',
            'plan.b4': 'Soporte por email',
            'plan.f1': 'Todo lo del Básico',
            'plan.f2': 'Resumen semanal compartido',
            'plan.f3': 'Informes familiares',
            'plan.f4': '"Pedir más tiempo"',
            'plan.f5': 'Soporte prioritario',
            'plan.p1': 'Todo lo de Familia',
            'plan.p2': 'Horarios personalizados por dispositivo',
            'plan.p3': 'Resumen por aplicación',
            'plan.p4': 'Ayuda guiada de configuración',
            'o.trial': 'Empezar prueba gratis de 7 días',
            'o.secure': 'Pago seguro · Cancela en un clic · Sin tarjeta para empezar',
            'g.title': 'Garantía de devolución de 30 días',
            'g.text': 'Prueba FamilyGuard con tu familia. Si no es para ti, escríbenos dentro de 30 días y te devolvemos todo.',
            'faq.title': 'Preguntas frecuentes',
            'faq.q1': '¿Todos sabrán que FamilyGuard está instalado?',
            'faq.a1': 'Sí, y es a propósito. Un pequeño icono queda visible en el dispositivo. FamilyGuard es una herramienta de bienestar que se usa en familia, no algo oculto.',
            'faq.q2': '¿Puedo leer los mensajes privados de alguien?',
            'faq.a2': 'No. FamilyGuard nunca muestra el contenido de mensajes, chats o llamadas. Solo te ayuda a gestionar el tiempo de pantalla y ver resúmenes generales de uso.',
            'faq.q3': '¿Qué dispositivos son compatibles?',
            'faq.a3': 'iPhone, iPad, teléfonos y tabletas Android, y Chromebooks. Los ajustes se sincronizan en todos los dispositivos de tu plan familiar.',
            'faq.q4': '¿Qué datos guardan?',
            'faq.a4': 'El tiempo de uso de las apps y los ajustes que eliges. Nunca leemos mensajes ni el contenido de navegación. Todo está cifrado, nunca se vende, y puedes borrarlo cuando quieras.',
            'faq.q5': '¿Puedo cancelar cuando quiera?',
            'faq.a5': 'Sí, en un clic desde tu panel. Sin contrato ni penalización.',

            'e.title': 'Empieza tu prueba gratis',
            'e.sub': 'Te enviaremos el enlace de configuración por email. Sin tarjeta.',
            'e.name': 'Tu nombre',
            'e.email': 'Tu email',
            'e.submit': 'Crear mi cuenta',
            'e.invalid': 'Introduce un email válido.',
            'e.sending': 'Creando tu cuenta…',

            'w.title': 'Todo listo',
            'w.text': 'Revisa tu bandeja — te enviamos el enlace de configuración y una guía breve para empezar en familia.',
            'w.home': 'Volver al inicio',

            'pv.title': 'Política de privacidad',
            'pv.lead': 'FamilyGuard es una app de bienestar digital familiar que ayuda a los hogares a gestionar el tiempo de pantalla juntos. Esta página explica, en lenguaje claro, qué recopilamos y qué nunca hacemos.',
            'pv.h1': 'Para quién es FamilyGuard',
            'pv.p1': 'FamilyGuard lo configura un padre o tutor legal para su propio hogar. Es una herramienta de bienestar, siempre visible en el dispositivo, pensada para usarse abiertamente en familia. No es una herramienta para vigilar a nadie en secreto.',
            'pv.h2': 'Qué recopilamos',
            'pv.c1': 'Datos de la cuenta: nombre y email.',
            'pv.c2': 'Tiempo de uso de apps en el dispositivo: qué apps se abren y durante cuánto tiempo.',
            'pv.c3': 'Los ajustes y horarios de tiempo de pantalla que eliges.',
            'pv.c4': 'El tipo de dispositivo, para enviarte los pasos de configuración correctos.',
            'pv.c5': 'Datos técnicos básicos necesarios para el servicio, como la versión de la app.',
            'pv.h3': 'Qué nunca hacemos',
            'pv.n1': 'Nunca leemos el contenido de mensajes, chats, llamadas o fotos.',
            'pv.n2': 'No grabamos la pantalla, el teclado, las llamadas ni el micrófono.',
            'pv.n3': 'No ocultamos la app — permanece visible en el dispositivo.',
            'pv.n4': 'No vendemos ni alquilamos tus datos, nunca.',
            'pv.h4': 'Almacenamiento y eliminación',
            'pv.p4': 'Los datos se cifran en tránsito y en reposo. Puedes borrar todo cuando quieras desde el panel, y eliminar tu cuenta lo borra de forma permanente. Desinstalar FamilyGuard detiene toda recopilación de inmediato.',
            'pv.h5': 'Tus derechos',
            'pv.p5': 'Puedes pedir una copia de tus datos, corregirlos o eliminarlos escribiendo a <a href="mailto:support@familyguard.app">support@familyguard.app</a>. Respondemos en un plazo de 30 días.',

            'tm.title': 'Términos del servicio',
            'tm.lead': 'Al crear una cuenta de FamilyGuard aceptas los términos siguientes. FamilyGuard es una herramienta de bienestar familiar, pensada para usarse abiertamente — nunca para vigilancia secreta.',
            'tm.h1': 'Uso aceptable',
            'tm.p1': 'Puedes usar FamilyGuard para gestionar el tiempo de pantalla de tu propio hogar, siempre que:',
            'tm.o1': 'Seas un padre o tutor legal que lo configura para su familia.',
            'tm.o2': 'Todas las personas que usan el dispositivo sepan que FamilyGuard está instalado y activo.',
            'tm.o3': 'Lo uses solo como herramienta de bienestar y tiempo de pantalla.',
            'tm.h2': 'Qué no está permitido',
            'tm.p2': 'No puedes usar FamilyGuard para vigilar en secreto a nadie — pareja, familiar, empleado u otra persona — ni para leer sus mensajes privados. La app no puede hacer eso, y cualquier intento de mal uso cierra la cuenta. Vigilar en secreto a otra persona también puede ser ilegal donde vives.',
            'tm.h3': 'Facturación, prueba y cancelación',
            'tm.p3': 'La prueba de 7 días no requiere tarjeta. Los planes de pago se facturan mensualmente y se cancelan en un clic desde tu panel, con acceso hasta el final del período pagado. Todo plan de pago tiene garantía de devolución de 30 días: escríbenos dentro de los 30 días de tu primer cobro y te lo devolvemos íntegro.',
            'tm.h4': 'Información importante',
            'tm.p4': 'FamilyGuard te ayuda a definir metas y ver resúmenes generales de uso. No accede a contenido privado, y es un apoyo para los hábitos familiares — no una garantía ni un sustituto de tu propio criterio.',
            'tm.h5': 'Contacto',
            'tm.p5': 'Preguntas sobre estos términos: <a href="mailto:support@familyguard.app">support@familyguard.app</a>.'
        },

        pt: {
            'brand': 'FamilyGuard',
            'nav.lang': 'Idioma',
            'nav.privacy': 'Privacidade',
            'nav.terms': 'Termos',
            'title.home': 'FamilyGuard — Tempo de tela saudável para a sua família',
            'title.quiz': 'FamilyGuard — Monte o plano da sua família',
            'title.offer': 'FamilyGuard — O plano da sua família',
            'title.welcome': 'FamilyGuard — Tudo pronto',
            'title.privacy': 'FamilyGuard — Política de privacidade',
            'title.terms': 'FamilyGuard — Termos de uso',
            'back': 'Voltar',
            'continue': 'Continuar',
            'progress.step': 'Etapa',
            'progress.of': 'de',
            'transparent': 'Aberto por definição — toda a família vê que está ativo.',

            'hero.badge': 'Hábitos digitais saudáveis para a família',
            'hero.title': 'Ajude sua família a ter hábitos de tela mais saudáveis',
            'hero.sub': 'Metas de tempo de tela, filtros de conteúdo e um resumo semanal simples que todos podem ver. Sem rastreamento oculto, nunca.',
            'q.who': 'Para quem é este plano?',
            'opt.son': 'Meu filho',
            'opt.daughter': 'Minha filha',
            'opt.both': 'A família toda',
            'trust.1': 'Funciona no iPhone e no Android',
            'trust.2': 'Nada oculto',
            'trust.3': 'Cancele quando quiser',
            'footnote': 'O FamilyGuard é um app de bem-estar digital familiar. É configurado por um pai ou responsável junto com a família, e fica sempre visível no aparelho.',

            'q.age': 'Qual é a idade?',
            'age.hint': 'A idade nos ajuda a sugerir ajustes iniciais adequados — você pode mudar tudo depois.',
            'age.u8': 'Menos de 8',
            'age.8': 'De 8 a 11',
            'age.12': 'De 12 a 14',
            'age.15': 'De 15 a 17',

            'q.apps': 'Quais apps sua família mais usa?',
            'apps.hint': 'Selecione todos que se aplicam — sugerimos metas de tempo saudáveis para estes.',

            'q.concern': 'O que você gostaria de melhorar primeiro?',
            'c.strangers': 'Com quem conversam na internet',
            'c.bully': 'Gentileza e segurança online',
            'c.content': 'O tipo de conteúdo que veem',
            'c.screen': 'Tempo de tela demais',
            'c.where': 'Equilibrar o tempo em casa e fora',

            'q.device': 'Qual aparelho configuramos primeiro?',
            'dev.hint': 'A configuração muda um pouco em cada sistema — enviamos os passos certos para o que você escolher.',
            'dev.android': 'Android',
            'dev.iphone': 'iPhone',
            'q.phone': 'Para onde enviamos o link de configuração?',
            'phone.hint': 'Enviamos um link de configuração de uso único. Leva cerca de 2 minutos e o app fica visível no aparelho.',
            'phone.invalid': 'Digite um número de telefone válido.',
            'consent': 'Sou o pai ou responsável configurando isto para minha família, e todos que usam o aparelho saberão que o FamilyGuard está ativo.',
            'consent.req': 'Confirme isto para continuar.',
            'cta.build': 'Montar o plano da minha família',

            'b.title': 'Montando o plano da sua família',
            'b.1': 'Escolhendo filtros de conteúdo de acordo com a idade',
            'b.2': 'Definindo metas de tempo de tela saudáveis',
            'b.3': 'Preparando lembretes suaves para os apps que você escolheu',
            'b.4': 'Configurando o painel da sua família',
            'b.done': 'Seu plano está pronto',

            'o.badge': 'Recomendado para a sua família',
            'o.title': 'O plano da sua família está pronto',
            'o.sub': 'Montado a partir do que você nos contou. Você pode mudar qualquer ajuste depois.',
            'o.includes': 'O que todo plano inclui',
            'f.1': 'Metas de tempo de tela por app, com lembretes suaves',
            'f.2': 'Filtros de conteúdo adequados a cada idade',
            'f.3': 'Um resumo semanal compartilhado que toda a família pode ver',
            'f.4': 'Horários de descanso e de dormir',
            'f.5': 'Relatórios simples feitos para começar uma conversa',
            'f.6': 'Pedidos de "mais tempo" que você aprova pelo celular',
            'o.popular': 'O mais escolhido',
            'plan.basic': 'Básico',
            'plan.family': 'Família',
            'plan.premium': 'Premium',
            'plan.basic.d': 'Até 3 aparelhos',
            'plan.family.d': 'Até 10 aparelhos',
            'plan.premium.d': 'Aparelhos ilimitados',
            'plan.month': '/mês',
            'plan.b1': 'Metas de tempo de tela',
            'plan.b2': 'Filtro de conteúdo básico',
            'plan.b3': 'Horários de descanso',
            'plan.b4': 'Suporte por e-mail',
            'plan.f1': 'Tudo do Básico',
            'plan.f2': 'Resumo semanal compartilhado',
            'plan.f3': 'Relatórios da família',
            'plan.f4': '"Pedir mais tempo"',
            'plan.f5': 'Suporte prioritário',
            'plan.p1': 'Tudo do Família',
            'plan.p2': 'Horários personalizados por aparelho',
            'plan.p3': 'Resumo por aplicativo',
            'plan.p4': 'Ajuda guiada de configuração',
            'o.trial': 'Começar teste grátis de 7 dias',
            'o.secure': 'Pagamento seguro · Cancele em um clique · Sem cartão para começar',
            'g.title': 'Garantia de devolução de 30 dias',
            'g.text': 'Experimente o FamilyGuard com sua família. Se não for para você, escreva para nós em até 30 dias e devolvemos tudo.',
            'faq.title': 'Perguntas frequentes',
            'faq.q1': 'Todos vão saber que o FamilyGuard está instalado?',
            'faq.a1': 'Sim, e é de propósito. Um pequeno ícone fica visível no aparelho. O FamilyGuard é uma ferramenta de bem-estar usada em família, não algo escondido.',
            'faq.q2': 'Posso ler as mensagens privadas de alguém?',
            'faq.a2': 'Não. O FamilyGuard nunca mostra o conteúdo de mensagens, conversas ou ligações. Ele só ajuda a gerenciar o tempo de tela e ver resumos gerais de uso.',
            'faq.q3': 'Quais aparelhos são compatíveis?',
            'faq.a3': 'iPhone, iPad, celulares e tablets Android, e Chromebooks. Os ajustes sincronizam em todos os aparelhos do seu plano familiar.',
            'faq.q4': 'Quais dados vocês guardam?',
            'faq.a4': 'O tempo de uso dos apps e os ajustes que você escolhe. Nunca lemos mensagens nem o conteúdo da navegação. Tudo é criptografado, nunca vendido, e você pode apagar quando quiser.',
            'faq.q5': 'Posso cancelar quando quiser?',
            'faq.a5': 'Sim, em um clique no seu painel. Sem contrato nem multa.',

            'e.title': 'Comece seu teste grátis',
            'e.sub': 'Vamos enviar o link de configuração por e-mail. Sem cartão.',
            'e.name': 'Seu nome',
            'e.email': 'Seu e-mail',
            'e.submit': 'Criar minha conta',
            'e.invalid': 'Digite um e-mail válido.',
            'e.sending': 'Criando sua conta…',

            'w.title': 'Tudo pronto',
            'w.text': 'Confira sua caixa de entrada — enviamos o link de configuração e um guia rápido para começar em família.',
            'w.home': 'Voltar ao início',

            'pv.title': 'Política de privacidade',
            'pv.lead': 'O FamilyGuard é um app de bem-estar digital familiar que ajuda os lares a gerenciar o tempo de tela juntos. Esta página explica, em linguagem clara, o que coletamos e o que nunca fazemos.',
            'pv.h1': 'Para quem é o FamilyGuard',
            'pv.p1': 'O FamilyGuard é configurado por um pai ou responsável legal para o próprio lar. É uma ferramenta de bem-estar, sempre visível no aparelho, feita para ser usada abertamente em família. Não é uma ferramenta para monitorar ninguém em segredo.',
            'pv.h2': 'O que coletamos',
            'pv.c1': 'Dados da conta: nome e e-mail.',
            'pv.c2': 'Tempo de uso de apps no aparelho: quais apps são abertos e por quanto tempo.',
            'pv.c3': 'Os ajustes e horários de tempo de tela que você escolhe.',
            'pv.c4': 'O tipo de aparelho, para enviarmos os passos de configuração corretos.',
            'pv.c5': 'Dados técnicos básicos necessários para o serviço, como a versão do app.',
            'pv.h3': 'O que nunca fazemos',
            'pv.n1': 'Nunca lemos o conteúdo de mensagens, conversas, ligações ou fotos.',
            'pv.n2': 'Não gravamos a tela, o teclado, ligações nem o microfone.',
            'pv.n3': 'Não escondemos o app — ele permanece visível no aparelho.',
            'pv.n4': 'Não vendemos nem alugamos seus dados, nunca.',
            'pv.h4': 'Armazenamento e exclusão',
            'pv.p4': 'Os dados são criptografados em trânsito e em repouso. Você pode apagar tudo quando quiser pelo painel, e excluir sua conta remove os dados de forma permanente. Desinstalar o FamilyGuard interrompe toda a coleta imediatamente.',
            'pv.h5': 'Seus direitos',
            'pv.p5': 'Você pode pedir uma cópia dos seus dados, corrigi-los ou apagá-los escrevendo para <a href="mailto:support@familyguard.app">support@familyguard.app</a>. Respondemos em até 30 dias.',

            'tm.title': 'Termos de uso',
            'tm.lead': 'Ao criar uma conta no FamilyGuard você concorda com os termos abaixo. O FamilyGuard é uma ferramenta de bem-estar familiar, feita para ser usada abertamente — nunca para monitoramento secreto.',
            'tm.h1': 'Uso aceitável',
            'tm.p1': 'Você pode usar o FamilyGuard para gerenciar o tempo de tela do seu próprio lar, desde que:',
            'tm.o1': 'Você seja um pai ou responsável legal configurando para a sua família.',
            'tm.o2': 'Todas as pessoas que usam o aparelho saibam que o FamilyGuard está instalado e ativo.',
            'tm.o3': 'Você o use apenas como ferramenta de bem-estar e tempo de tela.',
            'tm.h2': 'O que não é permitido',
            'tm.p2': 'Você não pode usar o FamilyGuard para monitorar alguém em segredo — parceiro, familiar, funcionário ou qualquer outra pessoa — nem para ler suas mensagens privadas. O app não faz isso, e qualquer tentativa de uso indevido encerra a conta. Monitorar outra pessoa em segredo também pode ser ilegal onde você mora.',
            'tm.h3': 'Cobrança, teste e cancelamento',
            'tm.p3': 'O teste de 7 dias não exige cartão. Os planos pagos são cobrados mensalmente e podem ser cancelados em um clique no seu painel, com acesso até o fim do período pago. Todo plano pago tem garantia de devolução de 30 dias: escreva para nós em até 30 dias da primeira cobrança e devolvemos o valor integral.',
            'tm.h4': 'Informação importante',
            'tm.p4': 'O FamilyGuard ajuda você a definir metas e ver resumos gerais de uso. Ele não acessa conteúdo privado, e é um apoio para os hábitos da família — não uma garantia nem um substituto do seu próprio julgamento.',
            'tm.h5': 'Contato',
            'tm.p5': 'Dúvidas sobre estes termos: <a href="mailto:support@familyguard.app">support@familyguard.app</a>.'
        },

        fr: {
            'brand': 'FamilyGuard',
            'nav.lang': 'Langue',
            'nav.privacy': 'Confidentialité',
            'nav.terms': 'Conditions',
            'title.home': 'FamilyGuard — Un temps d\u2019écran sain pour votre famille',
            'title.quiz': 'FamilyGuard — Créez votre forfait familial',
            'title.offer': 'FamilyGuard — Votre forfait familial',
            'title.welcome': 'FamilyGuard — Tout est prêt',
            'title.privacy': 'FamilyGuard — Politique de confidentialité',
            'title.terms': 'FamilyGuard — Conditions d\u2019utilisation',
            'back': 'Retour',
            'continue': 'Continuer',
            'progress.step': 'Étape',
            'progress.of': 'sur',
            'transparent': 'Ouvert par conception — toute la famille voit qu\u2019il est actif.',

            'hero.badge': 'Des habitudes numériques saines en famille',
            'hero.title': 'Aidez votre famille à adopter de meilleures habitudes d\u2019écran',
            'hero.sub': 'Objectifs de temps d\u2019écran, filtres de contenu et un résumé hebdomadaire simple que tout le monde peut voir. Aucun suivi caché, jamais.',
            'q.who': 'Pour qui est ce forfait ?',
            'opt.son': 'Mon fils',
            'opt.daughter': 'Ma fille',
            'opt.both': 'Toute la famille',
            'trust.1': 'Fonctionne sur iPhone et Android',
            'trust.2': 'Rien de caché',
            'trust.3': 'Annulez à tout moment',
            'footnote': 'FamilyGuard est une application de bien-être numérique familial. Elle est configurée par un parent ou tuteur avec la famille, et reste toujours visible sur l\u2019appareil.',

            'q.age': 'Quel âge a-t-il ou elle ?',
            'age.hint': 'L\u2019âge nous aide à proposer des réglages de départ adaptés — vous pouvez tout modifier ensuite.',
            'age.u8': 'Moins de 8 ans',
            'age.8': 'De 8 à 11 ans',
            'age.12': 'De 12 à 14 ans',
            'age.15': 'De 15 à 17 ans',

            'q.apps': 'Quelles applications votre famille utilise-t-elle le plus ?',
            'apps.hint': 'Sélectionnez toutes celles qui s\u2019appliquent — nous proposons des objectifs de temps sains pour celles-ci.',

            'q.concern': 'Qu\u2019aimeriez-vous améliorer en premier ?',
            'c.strangers': 'Avec qui ils discutent en ligne',
            'c.bully': 'Bienveillance et sécurité en ligne',
            'c.content': 'Le type de contenu qu\u2019ils voient',
            'c.screen': 'Trop de temps d\u2019écran',
            'c.where': 'Équilibrer le temps à la maison et dehors',

            'q.device': 'Quel appareil configurons-nous en premier ?',
            'dev.hint': 'La configuration varie un peu selon le système — nous envoyons les bonnes étapes pour celui que vous choisissez.',
            'dev.android': 'Android',
            'dev.iphone': 'iPhone',
            'q.phone': 'Où envoyons-nous le lien de configuration ?',
            'phone.hint': 'Nous envoyons un lien de configuration à usage unique. Cela prend environ 2 minutes et l\u2019application reste visible sur l\u2019appareil.',
            'phone.invalid': 'Saisissez un numéro de téléphone valide.',
            'consent': 'Je suis le parent ou tuteur qui configure ceci pour ma famille, et toutes les personnes qui utilisent l\u2019appareil sauront que FamilyGuard est actif.',
            'consent.req': 'Veuillez confirmer ceci pour continuer.',
            'cta.build': 'Créer mon forfait familial',

            'b.title': 'Création de votre forfait familial',
            'b.1': 'Choix de filtres de contenu adaptés à l\u2019âge',
            'b.2': 'Définition d\u2019objectifs de temps d\u2019écran sains',
            'b.3': 'Préparation de rappels doux pour les applications choisies',
            'b.4': 'Configuration de votre tableau de bord familial',
            'b.done': 'Votre forfait est prêt',

            'o.badge': 'Recommandé pour votre famille',
            'o.title': 'Votre forfait familial est prêt',
            'o.sub': 'Créé à partir de ce que vous nous avez indiqué. Vous pouvez modifier chaque réglage ensuite.',
            'o.includes': 'Ce que chaque forfait inclut',
            'f.1': 'Objectifs de temps d\u2019écran par application, avec des rappels doux',
            'f.2': 'Filtres de contenu adaptés à chaque âge',
            'f.3': 'Un résumé hebdomadaire partagé que toute la famille peut voir',
            'f.4': 'Horaires de coucher et de pause',
            'f.5': 'Des rapports simples conçus pour lancer une conversation',
            'f.6': 'Des demandes de « plus de temps » que vous approuvez depuis votre téléphone',
            'o.popular': 'Le plus choisi',
            'plan.basic': 'Basique',
            'plan.family': 'Famille',
            'plan.premium': 'Premium',
            'plan.basic.d': 'Jusqu\u2019à 3 appareils',
            'plan.family.d': 'Jusqu\u2019à 10 appareils',
            'plan.premium.d': 'Appareils illimités',
            'plan.month': '/mois',
            'plan.b1': 'Objectifs de temps d\u2019écran',
            'plan.b2': 'Filtre de contenu basique',
            'plan.b3': 'Horaires de pause',
            'plan.b4': 'Assistance par e-mail',
            'plan.f1': 'Tout le Basique',
            'plan.f2': 'Résumé hebdomadaire partagé',
            'plan.f3': 'Rapports familiaux',
            'plan.f4': '« Demander plus de temps »',
            'plan.f5': 'Assistance prioritaire',
            'plan.p1': 'Tout le Famille',
            'plan.p2': 'Horaires personnalisés par appareil',
            'plan.p3': 'Résumé par application',
            'plan.p4': 'Aide guidée à la configuration',
            'o.trial': 'Commencer l\u2019essai gratuit de 7 jours',
            'o.secure': 'Paiement sécurisé · Annulez en un clic · Sans carte pour commencer',
            'g.title': 'Garantie de remboursement de 30 jours',
            'g.text': 'Essayez FamilyGuard en famille. S\u2019il ne vous convient pas, écrivez-nous sous 30 jours et nous vous remboursons tout.',
            'faq.title': 'Questions fréquentes',
            'faq.q1': 'Tout le monde saura-t-il que FamilyGuard est installé ?',
            'faq.a1': 'Oui, et c\u2019est voulu. Une petite icône reste visible sur l\u2019appareil. FamilyGuard est un outil de bien-être utilisé en famille, pas quelque chose de caché.',
            'faq.q2': 'Puis-je lire les messages privés de quelqu\u2019un ?',
            'faq.a2': 'Non. FamilyGuard ne montre jamais le contenu des messages, discussions ou appels. Il aide seulement à gérer le temps d\u2019écran et à voir des résumés d\u2019utilisation généraux.',
            'faq.q3': 'Quels appareils sont compatibles ?',
            'faq.a3': 'iPhone, iPad, téléphones et tablettes Android, et Chromebooks. Les réglages se synchronisent sur tous les appareils de votre forfait familial.',
            'faq.q4': 'Quelles données conservez-vous ?',
            'faq.a4': 'Le temps d\u2019utilisation des applications et les réglages que vous choisissez. Nous ne lisons jamais les messages ni le contenu de navigation. Tout est chiffré, jamais vendu, et vous pouvez le supprimer à tout moment.',
            'faq.q5': 'Puis-je annuler à tout moment ?',
            'faq.a5': 'Oui, en un clic depuis votre tableau de bord. Sans engagement ni frais.',

            'e.title': 'Commencez votre essai gratuit',
            'e.sub': 'Nous vous enverrons le lien de configuration par e-mail. Sans carte.',
            'e.name': 'Votre nom',
            'e.email': 'Votre e-mail',
            'e.submit': 'Créer mon compte',
            'e.invalid': 'Saisissez une adresse e-mail valide.',
            'e.sending': 'Création de votre compte…',

            'w.title': 'Tout est prêt',
            'w.text': 'Vérifiez votre boîte de réception — nous avons envoyé votre lien de configuration et un court guide pour commencer en famille.',
            'w.home': 'Retour à l\u2019accueil',

            'pv.title': 'Politique de confidentialité',
            'pv.lead': 'FamilyGuard est une application de bien-être numérique familial qui aide les foyers à gérer le temps d\u2019écran ensemble. Cette page explique, en langage clair, ce que nous collectons et ce que nous ne faisons jamais.',
            'pv.h1': 'À qui s\u2019adresse FamilyGuard',
            'pv.p1': 'FamilyGuard est configuré par un parent ou tuteur légal pour son propre foyer. C\u2019est un outil de bien-être, toujours visible sur l\u2019appareil, conçu pour être utilisé ouvertement en famille. Ce n\u2019est pas un outil pour surveiller quelqu\u2019un en secret.',
            'pv.h2': 'Ce que nous collectons',
            'pv.c1': 'Données du compte : nom et adresse e-mail.',
            'pv.c2': 'Temps d\u2019utilisation des applications sur l\u2019appareil : quelles applications sont ouvertes et pendant combien de temps.',
            'pv.c3': 'Les réglages et horaires de temps d\u2019écran que vous choisissez.',
            'pv.c4': 'Le type d\u2019appareil, afin de vous envoyer les bonnes étapes de configuration.',
            'pv.c5': 'Des données techniques de base nécessaires au service, comme la version de l\u2019application.',
            'pv.h3': 'Ce que nous ne faisons jamais',
            'pv.n1': 'Nous ne lisons jamais le contenu des messages, discussions, appels ou photos.',
            'pv.n2': 'Nous n\u2019enregistrons ni l\u2019écran, ni le clavier, ni les appels, ni le microphone.',
            'pv.n3': 'Nous ne cachons pas l\u2019application — elle reste visible sur l\u2019appareil.',
            'pv.n4': 'Nous ne vendons ni ne louons vos données, jamais.',
            'pv.h4': 'Conservation et suppression',
            'pv.p4': 'Les données sont chiffrées en transit et au repos. Vous pouvez tout supprimer à tout moment depuis le tableau de bord, et la suppression de votre compte les efface définitivement. Désinstaller FamilyGuard arrête immédiatement toute collecte.',
            'pv.h5': 'Vos droits',
            'pv.p5': 'Vous pouvez demander une copie de vos données, les corriger ou les effacer en écrivant à <a href="mailto:support@familyguard.app">support@familyguard.app</a>. Nous répondons sous 30 jours.',

            'tm.title': 'Conditions d\u2019utilisation',
            'tm.lead': 'En créant un compte FamilyGuard, vous acceptez les conditions ci-dessous. FamilyGuard est un outil de bien-être familial, conçu pour être utilisé ouvertement — jamais pour une surveillance secrète.',
            'tm.h1': 'Usage acceptable',
            'tm.p1': 'Vous pouvez utiliser FamilyGuard pour gérer le temps d\u2019écran de votre propre foyer, à condition que :',
            'tm.o1': 'Vous soyez un parent ou tuteur légal qui le configure pour sa famille.',
            'tm.o2': 'Toutes les personnes qui utilisent l\u2019appareil sachent que FamilyGuard est installé et actif.',
            'tm.o3': 'Vous l\u2019utilisiez uniquement comme outil de bien-être et de temps d\u2019écran.',
            'tm.h2': 'Ce qui n\u2019est pas autorisé',
            'tm.p2': 'Vous ne pouvez pas utiliser FamilyGuard pour surveiller quelqu\u2019un en secret — partenaire, membre de la famille, employé ou toute autre personne — ni pour lire ses messages privés. L\u2019application ne peut pas le faire, et toute tentative d\u2019usage abusif entraîne la fermeture du compte. Surveiller secrètement une autre personne peut aussi être illégal là où vous vivez.',
            'tm.h3': 'Facturation, essai et annulation',
            'tm.p3': 'L\u2019essai de 7 jours ne nécessite pas de carte. Les forfaits payants sont facturés mensuellement et peuvent être annulés en un clic depuis votre tableau de bord, l\u2019accès continuant jusqu\u2019à la fin de la période payée. Chaque forfait payant bénéficie d\u2019une garantie de remboursement de 30 jours : écrivez-nous dans les 30 jours suivant votre premier prélèvement et nous le remboursons intégralement.',
            'tm.h4': 'Bon à savoir',
            'tm.p4': 'FamilyGuard vous aide à fixer des objectifs et à voir des résumés d\u2019utilisation généraux. Il n\u2019accède pas au contenu privé, et c\u2019est un soutien aux habitudes familiales — pas une garantie, ni un substitut à votre propre jugement.',
            'tm.h5': 'Contact',
            'tm.p5': 'Questions sur ces conditions : <a href="mailto:support@familyguard.app">support@familyguard.app</a>.'
        },

        it: {
            'brand': 'FamilyGuard',
            'nav.lang': 'Lingua',
            'nav.privacy': 'Privacy',
            'nav.terms': 'Termini',
            'title.home': 'FamilyGuard — Tempo di schermo sano per la tua famiglia',
            'title.quiz': 'FamilyGuard — Crea il piano della tua famiglia',
            'title.offer': 'FamilyGuard — Il piano della tua famiglia',
            'title.welcome': 'FamilyGuard — Tutto pronto',
            'title.privacy': 'FamilyGuard — Informativa sulla privacy',
            'title.terms': 'FamilyGuard — Termini di servizio',
            'back': 'Indietro',
            'continue': 'Continua',
            'progress.step': 'Passo',
            'progress.of': 'di',
            'transparent': 'Aperto per scelta — tutta la famiglia vede che è attivo.',

            'hero.badge': 'Abitudini digitali sane per la famiglia',
            'hero.title': 'Aiuta la tua famiglia ad avere abitudini di schermo più sane',
            'hero.sub': 'Obiettivi di tempo di schermo, filtri dei contenuti e un riepilogo settimanale semplice che tutti possono vedere. Nessun tracciamento nascosto, mai.',
            'q.who': 'Per chi è questo piano?',
            'opt.son': 'Mio figlio',
            'opt.daughter': 'Mia figlia',
            'opt.both': 'Tutta la famiglia',
            'trust.1': 'Funziona su iPhone e Android',
            'trust.2': 'Niente di nascosto',
            'trust.3': 'Annulla quando vuoi',
            'footnote': 'FamilyGuard è un\u2019app di benessere digitale per la famiglia. La configura un genitore o tutore insieme alla famiglia, e resta sempre visibile sul dispositivo.',

            'q.age': 'Quanti anni ha?',
            'age.hint': 'L\u2019età ci aiuta a suggerire impostazioni iniziali adeguate — puoi cambiare tutto in seguito.',
            'age.u8': 'Meno di 8',
            'age.8': 'Da 8 a 11',
            'age.12': 'Da 12 a 14',
            'age.15': 'Da 15 a 17',

            'q.apps': 'Quali app usa di più la tua famiglia?',
            'apps.hint': 'Seleziona tutte quelle pertinenti — proponiamo obiettivi di tempo sani per queste.',

            'q.concern': 'Cosa vorresti migliorare per primo?',
            'c.strangers': 'Con chi parlano online',
            'c.bully': 'Gentilezza e sicurezza online',
            'c.content': 'Il tipo di contenuti che vedono',
            'c.screen': 'Troppo tempo di schermo',
            'c.where': 'Equilibrare il tempo in casa e fuori',

            'q.device': 'Quale dispositivo configuriamo per primo?',
            'dev.hint': 'La configurazione cambia un po\u2019 su ogni sistema — inviamo i passaggi giusti per quello che scegli.',
            'dev.android': 'Android',
            'dev.iphone': 'iPhone',
            'q.phone': 'Dove inviamo il link di configurazione?',
            'phone.hint': 'Inviamo un link di configurazione monouso. Richiede circa 2 minuti e l\u2019app resta visibile sul dispositivo.',
            'phone.invalid': 'Inserisci un numero di telefono valido.',
            'consent': 'Sono il genitore o tutore che configura questo per la mia famiglia, e tutti coloro che usano il dispositivo sapranno che FamilyGuard è attivo.',
            'consent.req': 'Conferma per continuare.',
            'cta.build': 'Crea il piano della mia famiglia',

            'b.title': 'Creazione del piano della tua famiglia',
            'b.1': 'Scelta di filtri dei contenuti in base all\u2019età',
            'b.2': 'Impostazione di obiettivi di tempo di schermo sani',
            'b.3': 'Preparazione di promemoria delicati per le app che hai scelto',
            'b.4': 'Configurazione del tuo pannello familiare',
            'b.done': 'Il tuo piano è pronto',

            'o.badge': 'Consigliato per la tua famiglia',
            'o.title': 'Il piano della tua famiglia è pronto',
            'o.sub': 'Creato in base a ciò che ci hai detto. Puoi modificare ogni impostazione in seguito.',
            'o.includes': 'Cosa include ogni piano',
            'f.1': 'Obiettivi di tempo di schermo per app, con promemoria delicati',
            'f.2': 'Filtri dei contenuti adatti a ogni età',
            'f.3': 'Un riepilogo settimanale condiviso che tutta la famiglia può vedere',
            'f.4': 'Orari di riposo e della nanna',
            'f.5': 'Report semplici pensati per avviare una conversazione',
            'f.6': 'Richieste di "più tempo" che approvi dal tuo telefono',
            'o.popular': 'Il più scelto',
            'plan.basic': 'Base',
            'plan.family': 'Famiglia',
            'plan.premium': 'Premium',
            'plan.basic.d': 'Fino a 3 dispositivi',
            'plan.family.d': 'Fino a 10 dispositivi',
            'plan.premium.d': 'Dispositivi illimitati',
            'plan.month': '/mese',
            'plan.b1': 'Obiettivi di tempo di schermo',
            'plan.b2': 'Filtro dei contenuti base',
            'plan.b3': 'Orari di riposo',
            'plan.b4': 'Supporto via e-mail',
            'plan.f1': 'Tutto del Base',
            'plan.f2': 'Riepilogo settimanale condiviso',
            'plan.f3': 'Report familiari',
            'plan.f4': '"Chiedi più tempo"',
            'plan.f5': 'Supporto prioritario',
            'plan.p1': 'Tutto di Famiglia',
            'plan.p2': 'Orari personalizzati per dispositivo',
            'plan.p3': 'Riepilogo per applicazione',
            'plan.p4': 'Aiuto guidato alla configurazione',
            'o.trial': 'Inizia la prova gratuita di 7 giorni',
            'o.secure': 'Pagamento sicuro · Annulla in un clic · Nessuna carta per iniziare',
            'g.title': 'Garanzia di rimborso di 30 giorni',
            'g.text': 'Prova FamilyGuard con la tua famiglia. Se non fa per te, scrivici entro 30 giorni e ti rimborsiamo tutto.',
            'faq.title': 'Domande frequenti',
            'faq.q1': 'Tutti sapranno che FamilyGuard è installato?',
            'faq.a1': 'Sì, ed è voluto. Una piccola icona resta visibile sul dispositivo. FamilyGuard è uno strumento di benessere usato in famiglia, non qualcosa di nascosto.',
            'faq.q2': 'Posso leggere i messaggi privati di qualcuno?',
            'faq.a2': 'No. FamilyGuard non mostra mai il contenuto di messaggi, chat o chiamate. Aiuta solo a gestire il tempo di schermo e a vedere riepiloghi generali di utilizzo.',
            'faq.q3': 'Quali dispositivi sono supportati?',
            'faq.a3': 'iPhone, iPad, telefoni e tablet Android, e Chromebook. Le impostazioni si sincronizzano su tutti i dispositivi del tuo piano familiare.',
            'faq.q4': 'Quali dati conservate?',
            'faq.a4': 'Il tempo di utilizzo delle app e le impostazioni che scegli. Non leggiamo mai i messaggi né il contenuto di navigazione. Tutto è crittografato, mai venduto, e puoi cancellarlo in qualsiasi momento.',
            'faq.q5': 'Posso annullare quando voglio?',
            'faq.a5': 'Sì, in un clic dal tuo pannello. Nessun contratto né penale.',

            'e.title': 'Inizia la tua prova gratuita',
            'e.sub': 'Ti invieremo il link di configurazione via e-mail. Nessuna carta.',
            'e.name': 'Il tuo nome',
            'e.email': 'La tua e-mail',
            'e.submit': 'Crea il mio account',
            'e.invalid': 'Inserisci un indirizzo e-mail valido.',
            'e.sending': 'Creazione del tuo account…',

            'w.title': 'Tutto pronto',
            'w.text': 'Controlla la tua casella — ti abbiamo inviato il link di configurazione e una breve guida per iniziare in famiglia.',
            'w.home': 'Torna alla home',

            'pv.title': 'Informativa sulla privacy',
            'pv.lead': 'FamilyGuard è un\u2019app di benessere digitale per la famiglia che aiuta le famiglie a gestire insieme il tempo di schermo. Questa pagina spiega, in linguaggio semplice, cosa raccogliamo e cosa non facciamo mai.',
            'pv.h1': 'A chi è rivolto FamilyGuard',
            'pv.p1': 'FamilyGuard viene configurato da un genitore o tutore legale per la propria famiglia. È uno strumento di benessere, sempre visibile sul dispositivo, pensato per essere usato apertamente in famiglia. Non è uno strumento per monitorare qualcuno di nascosto.',
            'pv.h2': 'Cosa raccogliamo',
            'pv.c1': 'Dati dell\u2019account: nome ed e-mail.',
            'pv.c2': 'Tempo di utilizzo delle app sul dispositivo: quali app vengono aperte e per quanto tempo.',
            'pv.c3': 'Le impostazioni e gli orari di tempo di schermo che scegli.',
            'pv.c4': 'Il tipo di dispositivo, per inviarti i passaggi di configurazione corretti.',
            'pv.c5': 'Dati tecnici di base necessari al servizio, come la versione dell\u2019app.',
            'pv.h3': 'Cosa non facciamo mai',
            'pv.n1': 'Non leggiamo mai il contenuto di messaggi, chat, chiamate o foto.',
            'pv.n2': 'Non registriamo lo schermo, la tastiera, le chiamate né il microfono.',
            'pv.n3': 'Non nascondiamo l\u2019app — resta visibile sul dispositivo.',
            'pv.n4': 'Non vendiamo né cediamo i tuoi dati, mai.',
            'pv.h4': 'Conservazione e cancellazione',
            'pv.p4': 'I dati sono crittografati in transito e a riposo. Puoi cancellare tutto in qualsiasi momento dal pannello, e l\u2019eliminazione dell\u2019account li rimuove in modo permanente. Disinstallare FamilyGuard interrompe subito ogni raccolta.',
            'pv.h5': 'I tuoi diritti',
            'pv.p5': 'Puoi richiedere una copia dei tuoi dati, correggerli o farli cancellare scrivendo a <a href="mailto:support@familyguard.app">support@familyguard.app</a>. Rispondiamo entro 30 giorni.',

            'tm.title': 'Termini di servizio',
            'tm.lead': 'Creando un account FamilyGuard accetti i termini seguenti. FamilyGuard è uno strumento di benessere familiare, pensato per essere usato apertamente — mai per un monitoraggio segreto.',
            'tm.h1': 'Uso accettabile',
            'tm.p1': 'Puoi usare FamilyGuard per gestire il tempo di schermo della tua famiglia, a condizione che:',
            'tm.o1': 'Tu sia un genitore o tutore legale che lo configura per la propria famiglia.',
            'tm.o2': 'Tutte le persone che usano il dispositivo sappiano che FamilyGuard è installato e attivo.',
            'tm.o3': 'Lo utilizzi solo come strumento di benessere e di tempo di schermo.',
            'tm.h2': 'Cosa non è consentito',
            'tm.p2': 'Non puoi usare FamilyGuard per monitorare qualcuno di nascosto — partner, familiare, dipendente o qualsiasi altra persona — né per leggere i suoi messaggi privati. L\u2019app non può farlo, e ogni tentativo di uso improprio chiude l\u2019account. Monitorare di nascosto un\u2019altra persona può anche essere illegale dove vivi.',
            'tm.h3': 'Fatturazione, prova e annullamento',
            'tm.p3': 'La prova di 7 giorni non richiede una carta. I piani a pagamento sono fatturati mensilmente e si annullano in un clic dal pannello, con accesso fino alla fine del periodo pagato. Ogni piano a pagamento ha una garanzia di rimborso di 30 giorni: scrivici entro 30 giorni dal primo addebito e lo rimborsiamo per intero.',
            'tm.h4': 'Buono a sapersi',
            'tm.p4': 'FamilyGuard ti aiuta a fissare obiettivi e a vedere riepiloghi generali di utilizzo. Non accede ai contenuti privati, ed è un supporto per le abitudini familiari — non una garanzia, né un sostituto del tuo giudizio.',
            'tm.h5': 'Contatto',
            'tm.p5': 'Domande su questi termini: <a href="mailto:support@familyguard.app">support@familyguard.app</a>.'
        },

        de: {
            'brand': 'FamilyGuard',
            'nav.lang': 'Sprache',
            'nav.privacy': 'Datenschutz',
            'nav.terms': 'Bedingungen',
            'title.home': 'FamilyGuard — Gesunde Bildschirmzeit für Ihre Familie',
            'title.quiz': 'FamilyGuard — Erstellen Sie Ihren Familienplan',
            'title.offer': 'FamilyGuard — Ihr Familienplan',
            'title.welcome': 'FamilyGuard — Alles bereit',
            'title.privacy': 'FamilyGuard — Datenschutzerklärung',
            'title.terms': 'FamilyGuard — Nutzungsbedingungen',
            'back': 'Zurück',
            'continue': 'Weiter',
            'progress.step': 'Schritt',
            'progress.of': 'von',
            'transparent': 'Offen gestaltet — die ganze Familie sieht, dass es aktiv ist.',

            'hero.badge': 'Gesunde digitale Gewohnheiten für die Familie',
            'hero.title': 'Helfen Sie Ihrer Familie zu gesünderen Bildschirmgewohnheiten',
            'hero.sub': 'Bildschirmzeit-Ziele, Inhaltsfilter und eine einfache Wochenübersicht, die alle sehen können. Kein verstecktes Tracking, niemals.',
            'q.who': 'Für wen ist dieser Plan?',
            'opt.son': 'Meinen Sohn',
            'opt.daughter': 'Meine Tochter',
            'opt.both': 'Die ganze Familie',
            'trust.1': 'Funktioniert auf iPhone & Android',
            'trust.2': 'Nichts verborgen',
            'trust.3': 'Jederzeit kündbar',
            'footnote': 'FamilyGuard ist eine App für digitales Wohlbefinden in der Familie. Sie wird von einem Elternteil oder Vormund gemeinsam mit der Familie eingerichtet und bleibt auf dem Gerät immer sichtbar.',

            'q.age': 'Wie alt ist er oder sie?',
            'age.hint': 'Das Alter hilft uns, sinnvolle Startwerte vorzuschlagen — Sie können später alles ändern.',
            'age.u8': 'Unter 8',
            'age.8': '8 bis 11',
            'age.12': '12 bis 14',
            'age.15': '15 bis 17',

            'q.apps': 'Welche Apps nutzt Ihre Familie am meisten?',
            'apps.hint': 'Wählen Sie alle zutreffenden aus — wir schlagen gesunde Zeitziele für diese vor.',

            'q.concern': 'Was möchten Sie zuerst verbessern?',
            'c.strangers': 'Mit wem sie online sprechen',
            'c.bully': 'Freundlichkeit und Sicherheit online',
            'c.content': 'Die Art der Inhalte, die sie sehen',
            'c.screen': 'Zu viel Bildschirmzeit',
            'c.where': 'Zeit zu Hause und draußen ausbalancieren',

            'q.device': 'Welches Gerät richten wir zuerst ein?',
            'dev.hint': 'Die Einrichtung unterscheidet sich je nach System ein wenig — wir senden die passenden Schritte für das Gerät, das Sie wählen.',
            'dev.android': 'Android',
            'dev.iphone': 'iPhone',
            'q.phone': 'Wohin senden wir den Einrichtungs-Link?',
            'phone.hint': 'Wir senden einen einmaligen Einrichtungs-Link. Es dauert etwa 2 Minuten und die App bleibt auf dem Gerät sichtbar.',
            'phone.invalid': 'Geben Sie eine gültige Telefonnummer ein.',
            'consent': 'Ich bin der Elternteil oder Vormund, der dies für meine Familie einrichtet, und alle, die das Gerät nutzen, werden wissen, dass FamilyGuard aktiv ist.',
            'consent.req': 'Bitte bestätigen Sie dies, um fortzufahren.',
            'cta.build': 'Meinen Familienplan erstellen',

            'b.title': 'Ihr Familienplan wird erstellt',
            'b.1': 'Altersgerechte Inhaltsfilter werden ausgewählt',
            'b.2': 'Gesunde Bildschirmzeit-Ziele werden festgelegt',
            'b.3': 'Sanfte Erinnerungen für die gewählten Apps werden vorbereitet',
            'b.4': 'Ihr Familien-Dashboard wird eingerichtet',
            'b.done': 'Ihr Plan ist bereit',

            'o.badge': 'Empfohlen für Ihre Familie',
            'o.title': 'Ihr Familienplan ist bereit',
            'o.sub': 'Erstellt aus Ihren Angaben. Sie können jede Einstellung später ändern.',
            'o.includes': 'Was jeder Plan enthält',
            'f.1': 'Bildschirmzeit-Ziele pro App, mit sanften Erinnerungen',
            'f.2': 'Inhaltsfilter passend zu jedem Alter',
            'f.3': 'Eine gemeinsame Wochenübersicht, die die ganze Familie sehen kann',
            'f.4': 'Schlafens- und Auszeiten',
            'f.5': 'Einfache Berichte, die ein Gespräch anstoßen',
            'f.6': 'Anfragen nach „mehr Zeit“, die Sie vom Handy aus genehmigen',
            'o.popular': 'Am beliebtesten',
            'plan.basic': 'Basis',
            'plan.family': 'Familie',
            'plan.premium': 'Premium',
            'plan.basic.d': 'Bis zu 3 Geräte',
            'plan.family.d': 'Bis zu 10 Geräte',
            'plan.premium.d': 'Unbegrenzte Geräte',
            'plan.month': '/Monat',
            'plan.b1': 'Bildschirmzeit-Ziele',
            'plan.b2': 'Basis-Inhaltsfilter',
            'plan.b3': 'Auszeiten',
            'plan.b4': 'E-Mail-Support',
            'plan.f1': 'Alles aus Basis',
            'plan.f2': 'Gemeinsame Wochenübersicht',
            'plan.f3': 'Familienberichte',
            'plan.f4': '„Mehr Zeit anfragen“',
            'plan.f5': 'Prioritäts-Support',
            'plan.p1': 'Alles aus Familie',
            'plan.p2': 'Eigene Zeitpläne pro Gerät',
            'plan.p3': 'Übersicht pro App',
            'plan.p4': 'Geführte Einrichtungshilfe',
            'o.trial': '7 Tage kostenlos testen',
            'o.secure': 'Sichere Zahlung · Mit einem Klick kündbar · Keine Karte zum Start',
            'g.title': '30-Tage-Geld-zurück-Garantie',
            'g.text': 'Testen Sie FamilyGuard mit Ihrer Familie. Wenn es nicht passt, schreiben Sie uns innerhalb von 30 Tagen und wir erstatten alles.',
            'faq.title': 'Häufige Fragen',
            'faq.q1': 'Wissen alle, dass FamilyGuard installiert ist?',
            'faq.a1': 'Ja, und das ist Absicht. Ein kleines Symbol bleibt auf dem Gerät sichtbar. FamilyGuard ist ein Wohlfühl-Werkzeug, das Sie gemeinsam nutzen, nichts Verborgenes.',
            'faq.q2': 'Kann ich die privaten Nachrichten von jemandem lesen?',
            'faq.a2': 'Nein. FamilyGuard zeigt niemals den Inhalt von Nachrichten, Chats oder Anrufen. Es hilft nur, die Bildschirmzeit zu verwalten und allgemeine Nutzungsübersichten zu sehen.',
            'faq.q3': 'Welche Geräte werden unterstützt?',
            'faq.a3': 'iPhone, iPad, Android-Handys und -Tablets sowie Chromebooks. Die Einstellungen synchronisieren sich über alle Geräte Ihres Familienplans.',
            'faq.q4': 'Welche Daten speichern Sie?',
            'faq.a4': 'Die Nutzungszeit der Apps und die Einstellungen, die Sie wählen. Wir lesen niemals Nachrichten oder Browserverläufe. Alles ist verschlüsselt, wird nie verkauft, und Sie können es jederzeit löschen.',
            'faq.q5': 'Kann ich jederzeit kündigen?',
            'faq.a5': 'Ja, mit einem Klick in Ihrem Dashboard. Kein Vertrag und keine Gebühr.',

            'e.title': 'Starten Sie Ihre kostenlose Testphase',
            'e.sub': 'Wir senden Ihnen den Einrichtungs-Link per E-Mail. Keine Karte nötig.',
            'e.name': 'Ihr Name',
            'e.email': 'Ihre E-Mail',
            'e.submit': 'Mein Konto erstellen',
            'e.invalid': 'Geben Sie eine gültige E-Mail-Adresse ein.',
            'e.sending': 'Ihr Konto wird erstellt…',

            'w.title': 'Alles bereit',
            'w.text': 'Prüfen Sie Ihren Posteingang — wir haben Ihren Einrichtungs-Link und eine kurze Anleitung für den Familienstart gesendet.',
            'w.home': 'Zur Startseite',

            'pv.title': 'Datenschutzerklärung',
            'pv.lead': 'FamilyGuard ist eine App für digitales Wohlbefinden in der Familie, die Haushalten hilft, die Bildschirmzeit gemeinsam zu verwalten. Diese Seite erklärt in klarer Sprache, was wir erfassen und was wir niemals tun.',
            'pv.h1': 'Für wen FamilyGuard gedacht ist',
            'pv.p1': 'FamilyGuard wird von einem Elternteil oder gesetzlichen Vormund für den eigenen Haushalt eingerichtet. Es ist ein Wohlfühl-Werkzeug, auf dem Gerät immer sichtbar, und dafür gedacht, offen in der Familie genutzt zu werden. Es ist kein Werkzeug, um jemanden heimlich zu überwachen.',
            'pv.h2': 'Was wir erfassen',
            'pv.c1': 'Kontodaten: Name und E-Mail-Adresse.',
            'pv.c2': 'App-Nutzungszeit auf dem Gerät: welche Apps geöffnet werden und wie lange.',
            'pv.c3': 'Die Bildschirmzeit-Einstellungen und Zeitpläne, die Sie wählen.',
            'pv.c4': 'Den Gerätetyp, damit wir die richtigen Einrichtungsschritte senden.',
            'pv.c5': 'Grundlegende technische Daten, die für den Dienst nötig sind, etwa die App-Version.',
            'pv.h3': 'Was wir niemals tun',
            'pv.n1': 'Wir lesen niemals den Inhalt von Nachrichten, Chats, Anrufen oder Fotos.',
            'pv.n2': 'Wir zeichnen weder Bildschirm, Tastatureingaben, Anrufe noch das Mikrofon auf.',
            'pv.n3': 'Wir verbergen die App nicht — sie bleibt auf dem Gerät sichtbar.',
            'pv.n4': 'Wir verkaufen oder vermieten Ihre Daten niemals.',
            'pv.h4': 'Speicherung und Löschung',
            'pv.p4': 'Daten werden bei der Übertragung und im Ruhezustand verschlüsselt. Sie können jederzeit alles im Dashboard löschen, und das Löschen Ihres Kontos entfernt die Daten dauerhaft. Das Deinstallieren von FamilyGuard beendet jede Erfassung sofort.',
            'pv.h5': 'Ihre Rechte',
            'pv.p5': 'Sie können eine Kopie Ihrer Daten anfordern, sie berichtigen oder löschen lassen, indem Sie an <a href="mailto:support@familyguard.app">support@familyguard.app</a> schreiben. Wir antworten innerhalb von 30 Tagen.',

            'tm.title': 'Nutzungsbedingungen',
            'tm.lead': 'Mit der Erstellung eines FamilyGuard-Kontos stimmen Sie den folgenden Bedingungen zu. FamilyGuard ist ein Wohlfühl-Werkzeug für die Familie, gedacht für die offene Nutzung — niemals für heimliche Überwachung.',
            'tm.h1': 'Zulässige Nutzung',
            'tm.p1': 'Sie dürfen FamilyGuard verwenden, um die Bildschirmzeit Ihres eigenen Haushalts zu verwalten, vorausgesetzt:',
            'tm.o1': 'Sie sind ein Elternteil oder gesetzlicher Vormund, der es für seine Familie einrichtet.',
            'tm.o2': 'Alle Personen, die das Gerät nutzen, wissen, dass FamilyGuard installiert und aktiv ist.',
            'tm.o3': 'Sie nutzen es ausschließlich als Werkzeug für Wohlbefinden und Bildschirmzeit.',
            'tm.h2': 'Was nicht erlaubt ist',
            'tm.p2': 'Sie dürfen FamilyGuard nicht verwenden, um jemanden heimlich zu überwachen — Partner, Familienmitglied, Mitarbeiter oder eine andere Person — oder um dessen private Nachrichten zu lesen. Die App kann das nicht, und jeder Versuch des Missbrauchs beendet das Konto. Jemanden heimlich zu überwachen kann zudem dort, wo Sie leben, strafbar sein.',
            'tm.h3': 'Abrechnung, Testphase und Kündigung',
            'tm.p3': 'Die 7-tägige Testphase erfordert keine Karte. Kostenpflichtige Pläne werden monatlich abgerechnet und lassen sich mit einem Klick im Dashboard kündigen, wobei der Zugriff bis zum Ende des bezahlten Zeitraums bestehen bleibt. Jeder kostenpflichtige Plan hat eine 30-Tage-Geld-zurück-Garantie: Schreiben Sie uns innerhalb von 30 Tagen nach Ihrer ersten Abbuchung und wir erstatten sie vollständig.',
            'tm.h4': 'Gut zu wissen',
            'tm.p4': 'FamilyGuard hilft Ihnen, Ziele zu setzen und allgemeine Nutzungsübersichten zu sehen. Es greift nicht auf private Inhalte zu und ist eine Unterstützung für familiäre Gewohnheiten — keine Garantie und kein Ersatz für Ihr eigenes Urteil.',
            'tm.h5': 'Kontakt',
            'tm.p5': 'Fragen zu diesen Bedingungen: <a href="mailto:support@familyguard.app">support@familyguard.app</a>.'
        }
    };;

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

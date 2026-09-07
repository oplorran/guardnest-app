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
            'dev.hint': 'Setup is different on each system — we send the right instructions for the one you pick.',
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
            'w.home': 'Back to home',

            'pv.title': 'Privacy Policy',
            'pv.lead': 'FamilyGuard is built for parents and legal guardians who want to keep their own minor children safer online — with the child\u2019s awareness. This page explains, in plain language, what we collect and what we never do.',
            'pv.h1': 'Who can use FamilyGuard',
            'pv.p1': 'FamilyGuard may only be installed by a parent or legal guardian, on a device used by their own minor child, and the child must be informed that it is active. A visible shield icon stays on the monitored device at all times. Using FamilyGuard to monitor an adult — a partner, spouse, employee or any other person — without their knowledge and consent is not permitted and violates our Terms.',
            'pv.h2': 'What we collect',
            'pv.c1': 'Parent account details: name and email address.',
            'pv.c2': 'App usage on the monitored device: which apps are opened and for how long.',
            'pv.c3': 'Visited domains only — never full page addresses or browsing content.',
            'pv.c4': 'Location points, when location features are enabled by the parent.',
            'pv.c5': 'Risk signals: flags for bullying language, adult content, or contact from unknown accounts.',
            'pv.h3': 'What we never do',
            'pv.n1': 'We do not show the contents of your child\u2019s private messages.',
            'pv.n2': 'We do not record calls, keystrokes, screens or microphones.',
            'pv.n3': 'We do not hide the app from the child.',
            'pv.n4': 'We do not sell or rent your data, ever.',
            'pv.h4': 'Storage and deletion',
            'pv.p4': 'Data is encrypted in transit and at rest. A parent can delete all collected data at any time from the dashboard, and deleting your account removes it permanently. Uninstalling FamilyGuard from the child\u2019s device stops all collection immediately.',
            'pv.h5': 'Your rights',
            'pv.p5': 'You can request a copy of your data, correct it, or have it erased by writing to <a href="mailto:support@familyguard.app">support@familyguard.app</a>. We answer within 30 days.',

            'tm.title': 'Terms of Service',
            'tm.lead': 'By creating a FamilyGuard account you agree to the terms below. They exist to keep the product on the right side of the line: parental care, never covert surveillance.',
            'tm.h1': 'Permitted use',
            'tm.p1': 'You may use FamilyGuard only if all of the following are true:',
            'tm.o1': 'You are the parent or legal guardian of the person using the monitored device.',
            'tm.o2': 'That person is a minor in your jurisdiction.',
            'tm.o3': 'You have informed them that FamilyGuard is installed and active.',
            'tm.h2': 'Prohibited use',
            'tm.p2': 'You may not use FamilyGuard to monitor a partner, spouse, ex-partner, employee, relative or any other adult, with or without a device you own. You may not attempt to conceal the app from the person using the device. Accounts found doing either are terminated without refund, and we cooperate with lawful requests from authorities. Depending on where you live, covert monitoring of an adult is a criminal offence.',
            'tm.h3': 'Billing, trial and cancellation',
            'tm.p3': 'The 7-day trial requires no card. Paid plans are billed monthly and can be cancelled in one click from your dashboard, with access continuing until the end of the paid period. Every paid plan carries a 30-day money-back guarantee: write to us within 30 days of your first charge and we refund it in full.',
            'tm.h4': 'Service limits',
            'tm.p4': 'FamilyGuard reports signals, not certainties. It is a tool to help you start a conversation with your child — not a guarantee of safety, and not a substitute for supervision, professional advice, or contacting the authorities when a child is at risk.',
            'tm.h5': 'Contact',
            'tm.p5': 'Questions about these terms: <a href="mailto:support@familyguard.app">support@familyguard.app</a>.'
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
            'dev.hint': 'La instalación cambia según el sistema — te enviamos las instrucciones del que elijas.',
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
            'w.home': 'Volver al inicio',

            'pv.title': 'Política de privacidad',
            'pv.lead': 'FamilyGuard está hecho para madres, padres y tutores legales que quieren cuidar a sus propios hijos menores en internet — y que el hijo lo sepa. Esta página explica, en lenguaje claro, qué recogemos y qué no hacemos nunca.',
            'pv.h1': 'Quién puede usar FamilyGuard',
            'pv.p1': 'FamilyGuard solo puede instalarlo una madre, un padre o un tutor legal, en un dispositivo que use su propio hijo menor, y el menor tiene que estar informado de que está activo. Un icono de escudo visible permanece siempre en el dispositivo supervisado. Usar FamilyGuard para vigilar a un adulto — pareja, cónyuge, empleado o cualquier otra persona — sin su conocimiento y consentimiento no está permitido e incumple nuestros Términos.',
            'pv.h2': 'Qué recogemos',
            'pv.c1': 'Datos de la cuenta del adulto: nombre y correo electrónico.',
            'pv.c2': 'Uso de apps en el dispositivo supervisado: qué apps se abren y por cuánto tiempo.',
            'pv.c3': 'Solo los dominios visitados — nunca direcciones completas ni el contenido de la navegación.',
            'pv.c4': 'Puntos de ubicación, cuando el adulto activa las funciones de ubicación.',
            'pv.c5': 'Señales de riesgo: avisos de lenguaje de acoso, contenido para adultos o contacto de cuentas desconocidas.',
            'pv.h3': 'Qué no hacemos nunca',
            'pv.n1': 'No mostramos el contenido de los mensajes privados de tu hijo.',
            'pv.n2': 'No grabamos llamadas, teclas, pantallas ni micrófonos.',
            'pv.n3': 'No ocultamos la app al menor.',
            'pv.n4': 'No vendemos ni alquilamos tus datos, nunca.',
            'pv.h4': 'Almacenamiento y borrado',
            'pv.p4': 'Los datos se cifran en tránsito y en reposo. Puedes borrar todos los datos recogidos cuando quieras desde el panel, y al eliminar tu cuenta se borran de forma permanente. Desinstalar FamilyGuard del dispositivo del menor detiene la recogida de inmediato.',
            'pv.h5': 'Tus derechos',
            'pv.p5': 'Puedes pedir una copia de tus datos, corregirlos o borrarlos escribiendo a <a href="mailto:support@familyguard.app">support@familyguard.app</a>. Respondemos en un plazo de 30 días.',

            'tm.title': 'Términos de servicio',
            'tm.lead': 'Al crear una cuenta de FamilyGuard aceptas los términos de abajo. Existen para mantener el producto del lado correcto de la línea: cuidado parental, nunca vigilancia oculta.',
            'tm.h1': 'Uso permitido',
            'tm.p1': 'Puedes usar FamilyGuard solo si se cumple todo lo siguiente:',
            'tm.o1': 'Eres la madre, el padre o el tutor legal de quien usa el dispositivo supervisado.',
            'tm.o2': 'Esa persona es menor de edad según tu jurisdicción.',
            'tm.o3': 'Le has informado de que FamilyGuard está instalado y activo.',
            'tm.h2': 'Uso prohibido',
            'tm.p2': 'No puedes usar FamilyGuard para vigilar a una pareja, cónyuge, expareja, empleado, familiar o cualquier otro adulto, sea tuyo o no el dispositivo. No puedes intentar ocultar la app a quien usa el dispositivo. Las cuentas que lo hagan se cierran sin reembolso, y colaboramos con los requerimientos legales de las autoridades. Según donde vivas, vigilar a un adulto de forma oculta es un delito.',
            'tm.h3': 'Cobro, prueba y cancelación',
            'tm.p3': 'La prueba de 7 días no pide tarjeta. Los planes de pago se cobran cada mes y se cancelan con un clic desde tu panel, con acceso hasta el final del periodo pagado. Todos los planes de pago tienen garantía de devolución de 30 días: escríbenos en los 30 días siguientes al primer cobro y lo devolvemos íntegro.',
            'tm.h4': 'Límites del servicio',
            'tm.p4': 'FamilyGuard informa de señales, no de certezas. Es una herramienta para ayudarte a empezar una conversación con tu hijo — no una garantía de seguridad, ni un sustituto de la supervisión, del consejo profesional o de acudir a las autoridades cuando un menor está en riesgo.',
            'tm.h5': 'Contacto',
            'tm.p5': 'Dudas sobre estos términos: <a href="mailto:support@familyguard.app">support@familyguard.app</a>.'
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
            'dev.hint': 'A instalação muda conforme o sistema — enviamos as instruções do que você escolher.',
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
            'w.home': 'Voltar ao início',

            'pv.title': 'Política de privacidade',
            'pv.lead': 'O FamilyGuard foi feito para pais, mães e responsáveis legais que querem cuidar dos próprios filhos menores na internet — com o filho sabendo. Esta página explica, em linguagem simples, o que coletamos e o que nunca fazemos.',
            'pv.h1': 'Quem pode usar o FamilyGuard',
            'pv.p1': 'O FamilyGuard só pode ser instalado por um pai, mãe ou responsável legal, num aparelho usado pelo próprio filho menor, e a criança precisa ser informada de que está ativo. Um ícone de escudo visível fica no aparelho monitorado o tempo todo. Usar o FamilyGuard para monitorar um adulto — parceiro, cônjuge, funcionário ou qualquer outra pessoa — sem o conhecimento e o consentimento dela não é permitido e viola nossos Termos.',
            'pv.h2': 'O que coletamos',
            'pv.c1': 'Dados da conta do responsável: nome e e-mail.',
            'pv.c2': 'Uso de apps no aparelho monitorado: quais apps são abertos e por quanto tempo.',
            'pv.c3': 'Apenas os domínios visitados — nunca endereços completos nem o conteúdo da navegação.',
            'pv.c4': 'Pontos de localização, quando o responsável ativa os recursos de localização.',
            'pv.c5': 'Sinais de risco: avisos de linguagem de bullying, conteúdo adulto ou contato de contas desconhecidas.',
            'pv.h3': 'O que nunca fazemos',
            'pv.n1': 'Não mostramos o conteúdo das mensagens privadas do seu filho.',
            'pv.n2': 'Não gravamos chamadas, digitação, telas nem microfone.',
            'pv.n3': 'Não escondemos o app da criança.',
            'pv.n4': 'Não vendemos nem alugamos seus dados, nunca.',
            'pv.h4': 'Armazenamento e exclusão',
            'pv.p4': 'Os dados são criptografados em trânsito e em repouso. Você pode apagar tudo o que foi coletado a qualquer momento no painel, e excluir sua conta remove os dados em definitivo. Desinstalar o FamilyGuard do aparelho da criança interrompe a coleta na hora.',
            'pv.h5': 'Seus direitos',
            'pv.p5': 'Você pode pedir uma cópia dos seus dados, corrigi-los ou apagá-los escrevendo para <a href="mailto:support@familyguard.app">support@familyguard.app</a>. Respondemos em até 30 dias.',

            'tm.title': 'Termos de uso',
            'tm.lead': 'Ao criar uma conta no FamilyGuard você concorda com os termos abaixo. Eles existem para manter o produto do lado certo da linha: cuidado com o filho, nunca vigilância escondida.',
            'tm.h1': 'Uso permitido',
            'tm.p1': 'Você pode usar o FamilyGuard só se tudo isto for verdade:',
            'tm.o1': 'Você é o pai, a mãe ou o responsável legal de quem usa o aparelho monitorado.',
            'tm.o2': 'Essa pessoa é menor de idade onde você mora.',
            'tm.o3': 'Você avisou a ela que o FamilyGuard está instalado e ativo.',
            'tm.h2': 'Uso proibido',
            'tm.p2': 'Você não pode usar o FamilyGuard para monitorar parceiro, cônjuge, ex, funcionário, parente ou qualquer outro adulto, sendo o aparelho seu ou não. Você não pode tentar esconder o app de quem usa o aparelho. Contas que fizerem isso são encerradas sem reembolso, e cooperamos com pedidos legais das autoridades. Dependendo de onde você mora, monitorar um adulto às escondidas é crime.',
            'tm.h3': 'Cobrança, teste e cancelamento',
            'tm.p3': 'O teste de 7 dias não pede cartão. Os planos pagos são cobrados por mês e podem ser cancelados com um clique no painel, com acesso até o fim do período já pago. Todo plano pago tem garantia de 30 dias: escreva para nós em até 30 dias da primeira cobrança e devolvemos o valor integral.',
            'tm.h4': 'Limites do serviço',
            'tm.p4': 'O FamilyGuard aponta sinais, não certezas. É uma ferramenta para você começar uma conversa com seu filho — não uma garantia de segurança, nem substituto de supervisão, de orientação profissional ou de procurar as autoridades quando uma criança está em risco.',
            'tm.h5': 'Contato',
            'tm.p5': 'Dúvidas sobre estes termos: <a href="mailto:support@familyguard.app">support@familyguard.app</a>.'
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
            'dev.hint': 'L\u2019installation change selon le système — nous envoyons les instructions de celui que vous choisissez.',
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
            'w.home': 'Retour à l\u2019accueil',

            'pv.title': 'Politique de confidentialité',
            'pv.lead': 'FamilyGuard est conçu pour les parents et les tuteurs légaux qui veulent protéger leurs propres enfants mineurs en ligne — en le disant à l\u2019enfant. Cette page explique, en langage clair, ce que nous collectons et ce que nous ne faisons jamais.',
            'pv.h1': 'Qui peut utiliser FamilyGuard',
            'pv.p1': 'FamilyGuard ne peut être installé que par un parent ou un tuteur légal, sur un appareil utilisé par son propre enfant mineur, et l\u2019enfant doit être informé qu\u2019il est actif. Une icône de bouclier visible reste en permanence sur l\u2019appareil suivi. Utiliser FamilyGuard pour surveiller un adulte — partenaire, conjoint, salarié ou toute autre personne — sans qu\u2019il le sache et y consente est interdit et enfreint nos Conditions.',
            'pv.h2': 'Ce que nous collectons',
            'pv.c1': 'Les informations du compte parent : nom et adresse e-mail.',
            'pv.c2': 'L\u2019usage des applis sur l\u2019appareil suivi : quelles applis sont ouvertes et pendant combien de temps.',
            'pv.c3': 'Uniquement les domaines visités — jamais les adresses complètes ni le contenu de la navigation.',
            'pv.c4': 'Des points de localisation, quand le parent active les fonctions de localisation.',
            'pv.c5': 'Des signaux de risque : alertes sur le langage de harcèlement, le contenu adulte ou le contact de comptes inconnus.',
            'pv.h3': 'Ce que nous ne faisons jamais',
            'pv.n1': 'Nous n\u2019affichons pas le contenu des messages privés de votre enfant.',
            'pv.n2': 'Nous n\u2019enregistrons ni les appels, ni les frappes, ni les écrans, ni les micros.',
            'pv.n3': 'Nous ne cachons pas l\u2019appli à l\u2019enfant.',
            'pv.n4': 'Nous ne vendons ni ne louons vos données, jamais.',
            'pv.h4': 'Conservation et suppression',
            'pv.p4': 'Les données sont chiffrées en transit et au repos. Un parent peut supprimer à tout moment toutes les données collectées depuis le tableau de bord, et supprimer votre compte les efface définitivement. Désinstaller FamilyGuard de l\u2019appareil de l\u2019enfant arrête immédiatement toute collecte.',
            'pv.h5': 'Vos droits',
            'pv.p5': 'Vous pouvez demander une copie de vos données, les corriger ou les faire effacer en écrivant à <a href="mailto:support@familyguard.app">support@familyguard.app</a>. Nous répondons sous 30 jours.',

            'tm.title': 'Conditions d\u2019utilisation',
            'tm.lead': 'En créant un compte FamilyGuard, vous acceptez les conditions ci-dessous. Elles existent pour garder le produit du bon côté de la ligne : la protection parentale, jamais la surveillance cachée.',
            'tm.h1': 'Usage autorisé',
            'tm.p1': 'Vous pouvez utiliser FamilyGuard uniquement si tout ce qui suit est vrai :',
            'tm.o1': 'Vous êtes le parent ou le tuteur légal de la personne qui utilise l\u2019appareil suivi.',
            'tm.o2': 'Cette personne est mineure selon la loi de votre pays.',
            'tm.o3': 'Vous l\u2019avez informée que FamilyGuard est installé et actif.',
            'tm.h2': 'Usage interdit',
            'tm.p2': 'Vous ne pouvez pas utiliser FamilyGuard pour surveiller un partenaire, un conjoint, un ex, un salarié, un proche ou tout autre adulte, que l\u2019appareil vous appartienne ou non. Vous ne pouvez pas tenter de dissimuler l\u2019appli à la personne qui utilise l\u2019appareil. Les comptes concernés sont fermés sans remboursement, et nous coopérons avec les demandes légales des autorités. Selon votre pays, surveiller un adulte à son insu est une infraction pénale.',
            'tm.h3': 'Facturation, essai et résiliation',
            'tm.p3': 'L\u2019essai de 7 jours ne demande pas de carte. Les offres payantes sont facturées chaque mois et résiliables en un clic depuis votre tableau de bord, l\u2019accès courant jusqu\u2019à la fin de la période payée. Chaque offre payante est garantie 30 jours : écrivez-nous dans les 30 jours suivant le premier prélèvement et nous remboursons intégralement.',
            'tm.h4': 'Limites du service',
            'tm.p4': 'FamilyGuard signale des indices, pas des certitudes. C\u2019est un outil pour vous aider à ouvrir la conversation avec votre enfant — pas une garantie de sécurité, ni un substitut à la surveillance, à un avis professionnel ou au recours aux autorités quand un enfant est en danger.',
            'tm.h5': 'Contact',
            'tm.p5': 'Une question sur ces conditions : <a href="mailto:support@familyguard.app">support@familyguard.app</a>.'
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
            'dev.hint': 'L\u2019installazione cambia in base al sistema — inviamo le istruzioni di quello che scegli.',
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
            'w.home': 'Torna alla home',

            'pv.title': 'Informativa sulla privacy',
            'pv.lead': 'FamilyGuard è pensato per genitori e tutori legali che vogliono proteggere online i propri figli minori — con la consapevolezza del figlio. Questa pagina spiega, in parole semplici, cosa raccogliamo e cosa non facciamo mai.',
            'pv.h1': 'Chi può usare FamilyGuard',
            'pv.p1': 'FamilyGuard può essere installato solo da un genitore o da un tutore legale, su un dispositivo usato dal proprio figlio minore, e il minore deve essere informato che è attivo. Un\u2019icona a scudo visibile resta sempre sul dispositivo monitorato. Usare FamilyGuard per monitorare un adulto — partner, coniuge, dipendente o qualunque altra persona — senza che lo sappia e lo acconsenta non è permesso e viola i nostri Termini.',
            'pv.h2': 'Cosa raccogliamo',
            'pv.c1': 'I dati dell\u2019account del genitore: nome e indirizzo email.',
            'pv.c2': 'L\u2019uso delle app sul dispositivo monitorato: quali app vengono aperte e per quanto tempo.',
            'pv.c3': 'Solo i domini visitati — mai gli indirizzi completi né il contenuto della navigazione.',
            'pv.c4': 'Punti di posizione, quando il genitore attiva le funzioni di localizzazione.',
            'pv.c5': 'Segnali di rischio: avvisi su linguaggio di bullismo, contenuti per adulti o contatti da account sconosciuti.',
            'pv.h3': 'Cosa non facciamo mai',
            'pv.n1': 'Non mostriamo il contenuto dei messaggi privati di tuo figlio.',
            'pv.n2': 'Non registriamo chiamate, tasti premuti, schermi o microfoni.',
            'pv.n3': 'Non nascondiamo l\u2019app al minore.',
            'pv.n4': 'Non vendiamo né affittiamo i tuoi dati, mai.',
            'pv.h4': 'Conservazione e cancellazione',
            'pv.p4': 'I dati sono cifrati in transito e a riposo. Un genitore può cancellare tutti i dati raccolti in qualsiasi momento dalla dashboard, ed eliminare l\u2019account li rimuove in modo definitivo. Disinstallare FamilyGuard dal dispositivo del minore interrompe subito ogni raccolta.',
            'pv.h5': 'I tuoi diritti',
            'pv.p5': 'Puoi chiedere una copia dei tuoi dati, correggerli o farli cancellare scrivendo a <a href="mailto:support@familyguard.app">support@familyguard.app</a>. Rispondiamo entro 30 giorni.',

            'tm.title': 'Termini di servizio',
            'tm.lead': 'Creando un account FamilyGuard accetti i termini qui sotto. Esistono per tenere il prodotto dal lato giusto della linea: cura dei figli, mai sorveglianza nascosta.',
            'tm.h1': 'Uso consentito',
            'tm.p1': 'Puoi usare FamilyGuard solo se è vero tutto quanto segue:',
            'tm.o1': 'Sei il genitore o il tutore legale di chi usa il dispositivo monitorato.',
            'tm.o2': 'Quella persona è minorenne secondo la legge del tuo paese.',
            'tm.o3': 'L\u2019hai informata che FamilyGuard è installato e attivo.',
            'tm.h2': 'Uso vietato',
            'tm.p2': 'Non puoi usare FamilyGuard per monitorare partner, coniuge, ex, dipendenti, parenti o qualunque altro adulto, con o senza un dispositivo di tua proprietà. Non puoi tentare di nascondere l\u2019app a chi usa il dispositivo. Gli account che lo fanno vengono chiusi senza rimborso, e collaboriamo con le richieste legittime delle autorità. A seconda di dove vivi, monitorare un adulto di nascosto è un reato.',
            'tm.h3': 'Pagamento, prova e disdetta',
            'tm.p3': 'La prova di 7 giorni non richiede carta. I piani a pagamento sono addebitati ogni mese e si disdicono con un clic dalla dashboard, con accesso fino alla fine del periodo già pagato. Ogni piano a pagamento ha garanzia di 30 giorni: scrivici entro 30 giorni dal primo addebito e rimborsiamo tutto.',
            'tm.h4': 'Limiti del servizio',
            'tm.p4': 'FamilyGuard riporta segnali, non certezze. È uno strumento per aiutarti ad avviare una conversazione con tuo figlio — non una garanzia di sicurezza, né un sostituto della supervisione, di un consiglio professionale o del rivolgersi alle autorità quando un minore è in pericolo.',
            'tm.h5': 'Contatti',
            'tm.p5': 'Domande su questi termini: <a href="mailto:support@familyguard.app">support@familyguard.app</a>.'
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
            'dev.hint': 'Die Einrichtung unterscheidet sich je System — wir senden die Anleitung für das gewählte Gerät.',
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
            'w.home': 'Zurück zur Startseite',

            'pv.title': 'Datenschutzerklärung',
            'pv.lead': 'FamilyGuard ist für Eltern und gesetzliche Vormünder gemacht, die ihre eigenen minderjährigen Kinder online schützen wollen — und zwar mit dem Wissen des Kindes. Diese Seite erklärt in klarer Sprache, was wir erheben und was wir nie tun.',
            'pv.h1': 'Wer FamilyGuard nutzen darf',
            'pv.p1': 'FamilyGuard darf nur von einem Elternteil oder gesetzlichen Vormund installiert werden, auf einem Gerät, das das eigene minderjährige Kind nutzt, und das Kind muss darüber informiert sein, dass es aktiv ist. Ein sichtbares Schild-Symbol bleibt dauerhaft auf dem überwachten Gerät. FamilyGuard zu nutzen, um eine erwachsene Person zu überwachen — Partner, Ehepartner, Angestellte oder wen auch immer — ohne deren Wissen und Einwilligung ist nicht erlaubt und verstößt gegen unsere Nutzungsbedingungen.',
            'pv.h2': 'Was wir erheben',
            'pv.c1': 'Kontodaten des Elternteils: Name und E-Mail-Adresse.',
            'pv.c2': 'App-Nutzung auf dem überwachten Gerät: welche Apps geöffnet werden und wie lange.',
            'pv.c3': 'Nur die besuchten Domains — nie vollständige Adressen oder Inhalte des Surfens.',
            'pv.c4': 'Standortpunkte, wenn der Elternteil die Standortfunktionen aktiviert.',
            'pv.c5': 'Risikosignale: Hinweise auf Mobbing-Sprache, Inhalte für Erwachsene oder Kontakt von unbekannten Konten.',
            'pv.h3': 'Was wir nie tun',
            'pv.n1': 'Wir zeigen die Inhalte der privaten Nachrichten Ihres Kindes nicht.',
            'pv.n2': 'Wir zeichnen keine Anrufe, Tastatureingaben, Bildschirme oder Mikrofone auf.',
            'pv.n3': 'Wir verstecken die App nicht vor dem Kind.',
            'pv.n4': 'Wir verkaufen oder vermieten Ihre Daten nie.',
            'pv.h4': 'Speicherung und Löschung',
            'pv.p4': 'Die Daten sind bei der Übertragung und im Ruhezustand verschlüsselt. Ein Elternteil kann alle erhobenen Daten jederzeit im Dashboard löschen, und das Löschen des Kontos entfernt sie endgültig. Wird FamilyGuard vom Gerät des Kindes deinstalliert, endet die Erhebung sofort.',
            'pv.h5': 'Ihre Rechte',
            'pv.p5': 'Sie können eine Kopie Ihrer Daten anfordern, sie korrigieren oder löschen lassen — schreiben Sie an <a href="mailto:support@familyguard.app">support@familyguard.app</a>. Wir antworten innerhalb von 30 Tagen.',

            'tm.title': 'Nutzungsbedingungen',
            'tm.lead': 'Mit der Erstellung eines FamilyGuard-Kontos stimmen Sie den folgenden Bedingungen zu. Sie halten das Produkt auf der richtigen Seite der Linie: elterliche Fürsorge, nie heimliche Überwachung.',
            'tm.h1': 'Erlaubte Nutzung',
            'tm.p1': 'Sie dürfen FamilyGuard nur nutzen, wenn alles Folgende zutrifft:',
            'tm.o1': 'Sie sind Elternteil oder gesetzlicher Vormund der Person, die das überwachte Gerät nutzt.',
            'tm.o2': 'Diese Person ist nach dem Recht Ihres Landes minderjährig.',
            'tm.o3': 'Sie haben ihr mitgeteilt, dass FamilyGuard installiert und aktiv ist.',
            'tm.h2': 'Verbotene Nutzung',
            'tm.p2': 'Sie dürfen FamilyGuard nicht nutzen, um Partner, Ehepartner, Ex-Partner, Angestellte, Verwandte oder andere Erwachsene zu überwachen — auch dann nicht, wenn das Gerät Ihnen gehört. Sie dürfen nicht versuchen, die App vor der Person zu verbergen, die das Gerät nutzt. Konten, bei denen das festgestellt wird, werden ohne Rückerstattung geschlossen, und wir kooperieren mit rechtmäßigen Anfragen von Behörden. Je nachdem, wo Sie leben, ist die heimliche Überwachung eines Erwachsenen eine Straftat.',
            'tm.h3': 'Abrechnung, Testphase und Kündigung',
            'tm.p3': 'Die 7-tägige Testphase verlangt keine Karte. Bezahlte Tarife werden monatlich abgerechnet und lassen sich mit einem Klick im Dashboard kündigen, wobei der Zugang bis zum Ende des bezahlten Zeitraums bestehen bleibt. Für jeden bezahlten Tarif gilt eine 30-Tage-Geld-zurück-Garantie: Schreiben Sie uns innerhalb von 30 Tagen nach der ersten Abbuchung und wir erstatten den vollen Betrag.',
            'tm.h4': 'Grenzen des Dienstes',
            'tm.p4': 'FamilyGuard meldet Hinweise, keine Gewissheiten. Es ist ein Werkzeug, das Ihnen hilft, ein Gespräch mit Ihrem Kind zu beginnen — keine Garantie für Sicherheit und kein Ersatz für Aufsicht, fachlichen Rat oder das Einschalten der Behörden, wenn ein Kind in Gefahr ist.',
            'tm.h5': 'Kontakt',
            'tm.p5': 'Fragen zu diesen Bedingungen: <a href="mailto:support@familyguard.app">support@familyguard.app</a>.'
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

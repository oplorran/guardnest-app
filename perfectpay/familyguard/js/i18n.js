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
            'brand': 'Whats Spy',
            'nav.lang': 'Language',
            'nav.privacy': 'Privacy',
            'nav.terms': 'Terms',
            'title.home': 'Whats Spy — Discover the truth hidden in their WhatsApp',
            'title.quiz': 'Whats Spy — Set up your report',
            'title.offer': 'Whats Spy — Your report',
            'title.welcome': 'Whats Spy — You\u2019re all set',
            'title.privacy': 'Whats Spy — Privacy Policy',
            'title.terms': 'Whats Spy — Terms of Service',
            'back': 'Back',
            'continue': 'Continue',
            'progress.step': 'Step',
            'progress.of': 'of',
            'transparent': 'Private and anonymous — they never get a notification.',

            'hero.badge': 'WhatsApp message recovery',
            'hero.title': 'Discover the truth hidden in their WhatsApp',
            'hero.sub': 'Recover deleted messages, hidden chats and the conversations they don\u2019t want you to see — in minutes, 100% anonymous.',
            'q.who': 'Whose WhatsApp do you want to look into?',
            'opt.son': 'A man',
            'opt.daughter': 'A woman',
            'opt.both': 'I\u2019d rather not say',
            'trust.1': 'Works with any WhatsApp number',
            'trust.2': '100% anonymous',
            'trust.3': 'Results in minutes',
            'footnote': 'Whats Spy recovers deleted and hidden WhatsApp conversations from a phone number. The person is never notified.',

            'q.age': 'How long have you suspected something?',
            'age.hint': 'This helps us know how far back to recover the conversation history.',
            'age.u8': 'Just a few days',
            'age.8': 'A few weeks',
            'age.12': 'A few months',
            'age.15': 'More than a year',

            'q.apps': 'What do you want to recover?',
            'apps.hint': 'Select everything you want included in your report.',

            'q.concern': 'What are you most worried about finding?',
            'c.strangers': 'Conversations with someone I don\u2019t know',
            'c.bully': 'A secret relationship',
            'c.content': 'Deleted messages',
            'c.screen': 'Hidden or archived chats',
            'c.where': 'Photos and videos shared in secret',

            'q.device': 'What phone do they use?',
            'dev.hint': 'The recovery works on both — this just helps us prepare the right report.',
            'dev.android': 'Android',
            'dev.iphone': 'iPhone',
            'q.phone': 'What is their WhatsApp number?',
            'phone.hint': 'Enter the number you want to look into. We start recovering the conversations right away — they are never notified.',
            'phone.invalid': 'Enter a valid phone number.',
            'consent': 'I confirm I am allowed to access this account and I accept the Terms of Service.',
            'consent.req': 'Please confirm this to continue.',
            'cta.build': 'Reveal the truth now',

            'b.title': 'Recovering the conversations',
            'b.1': 'Connecting to the WhatsApp number',
            'b.2': 'Searching for deleted messages',
            'b.3': 'Opening hidden and archived chats',
            'b.4': 'Preparing your private report',
            'b.done': 'Your report is ready',

            'o.badge': 'Report ready',
            'o.title': 'We found conversations on this number',
            'o.sub': 'Your private report is ready to unlock. Only you can see it.',
            'o.includes': 'What your report includes',
            'f.1': 'Deleted messages recovered, even after they were erased',
            'f.2': 'Hidden and archived chats opened',
            'f.3': 'The full conversation history, both sides',
            'f.4': 'Photos, videos and voice notes that were shared',
            'f.5': 'Who they talk to most, and when',
            'f.6': 'Live updates as new messages arrive',
            'o.popular': 'Most chosen',
            'plan.basic': 'Basic',
            'plan.family': 'Complete',
            'plan.premium': 'Unlimited',
            'plan.basic.d': '1 number · 7 days',
            'plan.family.d': '1 number · 30 days',
            'plan.premium.d': 'Up to 3 numbers · 30 days',
            'plan.month': '',
            'plan.b1': 'Deleted messages',
            'plan.b2': 'Recent chats',
            'plan.b3': 'Text only',
            'plan.b4': 'Email support',
            'plan.f1': 'Everything in Basic',
            'plan.f2': 'Hidden and archived chats',
            'plan.f3': 'Photos, videos and voice notes',
            'plan.f4': 'Full history, both sides',
            'plan.f5': 'Priority support',
            'plan.p1': 'Everything in Complete',
            'plan.p2': 'Up to 3 numbers',
            'plan.p3': 'Live updates',
            'plan.p4': 'Priority recovery',
            'o.trial': 'Unlock my report',
            'o.secure': 'Secure checkout · Private and anonymous · One-time access',
            'g.title': 'Results guaranteed',
            'g.text': 'If we can\u2019t recover any conversation for the number you enter, write to us within 30 days and we refund you in full.',
            'faq.title': 'Questions, answered',
            'faq.q1': 'Will the person know I looked?',
            'faq.a1': 'No. The recovery is completely anonymous. They receive no notification, no alert and no message of any kind.',
            'faq.q2': 'Can it recover messages that were already deleted?',
            'faq.a2': 'Yes. That is the main feature — deleted messages, hidden chats and archived conversations are recovered and shown in your private report.',
            'faq.q3': 'What do I need to get started?',
            'faq.a3': 'Only their WhatsApp number. No access to their phone, no app installed on their device, and no password.',
            'faq.q4': 'Is my report private?',
            'faq.a4': 'Yes. Your report is visible only to you, it is encrypted, and you can delete it at any time. We never share it.',
            'faq.q5': 'How fast do I get the results?',
            'faq.a5': 'Most reports are ready within a few minutes after you enter the number.',

            'e.title': 'Where should we send your report?',
            'e.sub': 'Enter your email to receive the private report.',
            'e.name': 'Your name',
            'e.email': 'Your email',
            'e.submit': 'Send my report',
            'e.invalid': 'Enter a valid email address.',
            'e.sending': 'Preparing your report…',

            'w.title': 'Your report is on the way',
            'w.text': 'Check your inbox — we sent your private report with the recovered conversations.',
            'w.home': 'Back to home',

            'pv.title': 'Privacy Policy',
            'pv.lead': 'Whats Spy recovers deleted and hidden WhatsApp conversations so you can see the truth. This page explains, in plain language, what we collect and how we protect it.',
            'pv.h1': 'What the service does',
            'pv.p1': 'Whats Spy recovers deleted messages, hidden chats and conversation history linked to a WhatsApp number you provide, and shows them in a private report only you can see. The person behind the number is never notified.',
            'pv.h2': 'What we collect',
            'pv.c1': 'Your account details: name and email address.',
            'pv.c2': 'The phone number you ask us to look into.',
            'pv.c3': 'The recovered conversations, stored so only you can view them.',
            'pv.c4': 'Basic technical data needed to run the service, such as browser type.',
            'pv.c5': 'Payment confirmation, processed by our secure payment provider.',
            'pv.h3': 'How we protect it',
            'pv.n1': 'Your report is private and visible only to you.',
            'pv.n2': 'The person you look into is never notified or alerted.',
            'pv.n3': 'All data is encrypted in transit and at rest.',
            'pv.n4': 'We never sell or share your data or your report.',
            'pv.h4': 'Storage and deletion',
            'pv.p4': 'You can delete your report and your account at any time, and deletion is permanent. We keep data only as long as needed to provide the report you requested.',
            'pv.h5': 'Your rights',
            'pv.p5': 'You can request a copy of your data, correct it, or have it erased by writing to <a href="mailto:suportwhatsdetect@gmail.com">suportwhatsdetect@gmail.com</a>. We answer within 30 days.',

            'tm.title': 'Terms of Service',
            'tm.lead': 'By using Whats Spy you agree to the terms below. Please read them — you are responsible for using the recovered information lawfully.',
            'tm.h1': 'The service',
            'tm.p1': 'Whats Spy recovers deleted and hidden WhatsApp conversations linked to a phone number you provide and delivers them in a private report. By using it you confirm that:',
            'tm.o1': 'You have a legitimate reason to access the account you submit.',
            'tm.o2': 'You will use the recovered information in line with the laws that apply to you.',
            'tm.o3': 'The information is for your personal use and you will not resell or publish it.',
            'tm.h2': 'Your responsibility',
            'tm.p2': 'You are responsible for making sure your use of this service is lawful where you live. Do not use recovered information to harass, threaten or harm anyone. We may suspend access that is used for abuse.',
            'tm.h3': 'Billing and refunds',
            'tm.p3': 'Access is sold as a one-time purchase for the plan you choose, processed by our secure payment provider. If we cannot recover any conversation for the number you submit, contact us within 30 days of your purchase and we refund you in full.',
            'tm.h4': 'Good to know',
            'tm.p4': 'Recovery depends on the number and the data available for it. We recover what is available and present it in your private report. The person behind the number is never notified.',
            'tm.h5': 'Contact',
            'tm.p5': 'Questions about these terms: <a href="mailto:suportwhatsdetect@gmail.com">suportwhatsdetect@gmail.com</a>.'
        },

        es: {
            'brand': 'Whats Spy',
            'nav.lang': 'Idioma',
            'nav.privacy': 'Privacidad',
            'nav.terms': 'Términos',
            'title.home': 'Whats Spy — Descubre la verdad oculta en su WhatsApp',
            'title.quiz': 'Whats Spy — Configura tu informe',
            'title.offer': 'Whats Spy — Tu informe',
            'title.welcome': 'Whats Spy — Todo listo',
            'title.privacy': 'Whats Spy — Política de privacidad',
            'title.terms': 'Whats Spy — Términos del servicio',
            'back': 'Atrás',
            'continue': 'Continuar',
            'progress.step': 'Paso',
            'progress.of': 'de',
            'transparent': 'Privado y anónimo — nunca reciben una notificación.',

            'hero.badge': 'Recuperación de mensajes de WhatsApp',
            'hero.title': 'Descubre la verdad oculta en su WhatsApp',
            'hero.sub': 'Recupera mensajes borrados, chats ocultos y las conversaciones que no quieren que veas — en minutos, 100% anónimo.',
            'q.who': '¿El WhatsApp de quién quieres revisar?',
            'opt.son': 'Un hombre',
            'opt.daughter': 'Una mujer',
            'opt.both': 'Prefiero no decirlo',
            'trust.1': 'Funciona con cualquier número de WhatsApp',
            'trust.2': '100% anónimo',
            'trust.3': 'Resultados en minutos',
            'footnote': 'Whats Spy recupera conversaciones de WhatsApp borradas y ocultas a partir de un número de teléfono. La persona nunca es notificada.',

            'q.age': '¿Desde cuándo sospechas algo?',
            'age.hint': 'Esto nos ayuda a saber hasta dónde recuperar el historial de conversaciones.',
            'age.u8': 'Solo unos días',
            'age.8': 'Unas semanas',
            'age.12': 'Unos meses',
            'age.15': 'Más de un año',

            'q.apps': '¿Qué quieres recuperar?',
            'apps.hint': 'Selecciona todo lo que quieres incluir en tu informe.',

            'q.concern': '¿Qué es lo que más te preocupa encontrar?',
            'c.strangers': 'Conversaciones con alguien que no conozco',
            'c.bully': 'Una relación secreta',
            'c.content': 'Mensajes borrados',
            'c.screen': 'Chats ocultos o archivados',
            'c.where': 'Fotos y videos compartidos en secreto',

            'q.device': '¿Qué teléfono usa?',
            'dev.hint': 'La recuperación funciona en ambos — esto solo nos ayuda a preparar el informe correcto.',
            'dev.android': 'Android',
            'dev.iphone': 'iPhone',
            'q.phone': '¿Cuál es su número de WhatsApp?',
            'phone.hint': 'Introduce el número que quieres revisar. Empezamos a recuperar las conversaciones de inmediato — nunca reciben una notificación.',
            'phone.invalid': 'Introduce un número de teléfono válido.',
            'consent': 'Confirmo que tengo permiso para acceder a esta cuenta y acepto los Términos del servicio.',
            'consent.req': 'Confirma esto para continuar.',
            'cta.build': 'Revelar la verdad ahora',

            'b.title': 'Recuperando las conversaciones',
            'b.1': 'Conectando con el número de WhatsApp',
            'b.2': 'Buscando mensajes borrados',
            'b.3': 'Abriendo chats ocultos y archivados',
            'b.4': 'Preparando tu informe privado',
            'b.done': 'Tu informe está listo',

            'o.badge': 'Informe listo',
            'o.title': 'Encontramos conversaciones en este número',
            'o.sub': 'Tu informe privado está listo para desbloquear. Solo tú puedes verlo.',
            'o.includes': 'Qué incluye tu informe',
            'f.1': 'Mensajes borrados recuperados, incluso después de ser eliminados',
            'f.2': 'Chats ocultos y archivados abiertos',
            'f.3': 'El historial completo de conversaciones, de ambos lados',
            'f.4': 'Fotos, videos y notas de voz que se compartieron',
            'f.5': 'Con quién hablan más, y cuándo',
            'f.6': 'Actualizaciones en vivo cuando llegan mensajes nuevos',
            'o.popular': 'El más elegido',
            'plan.basic': 'Básico',
            'plan.family': 'Completo',
            'plan.premium': 'Ilimitado',
            'plan.basic.d': '1 número · 7 días',
            'plan.family.d': '1 número · 30 días',
            'plan.premium.d': 'Hasta 3 números · 30 días',
            'plan.month': '',
            'plan.b1': 'Mensajes borrados',
            'plan.b2': 'Chats recientes',
            'plan.b3': 'Solo texto',
            'plan.b4': 'Soporte por email',
            'plan.f1': 'Todo lo del Básico',
            'plan.f2': 'Chats ocultos y archivados',
            'plan.f3': 'Fotos, videos y notas de voz',
            'plan.f4': 'Historial completo, de ambos lados',
            'plan.f5': 'Soporte prioritario',
            'plan.p1': 'Todo lo del Completo',
            'plan.p2': 'Hasta 3 números',
            'plan.p3': 'Actualizaciones en vivo',
            'plan.p4': 'Recuperación prioritaria',
            'o.trial': 'Desbloquear mi informe',
            'o.secure': 'Pago seguro · Privado y anónimo · Acceso de un solo pago',
            'g.title': 'Resultados garantizados',
            'g.text': 'Si no podemos recuperar ninguna conversación del número que introduces, escríbenos dentro de 30 días y te devolvemos todo.',
            'faq.title': 'Preguntas frecuentes',
            'faq.q1': '¿La persona sabrá que miré?',
            'faq.a1': 'No. La recuperación es completamente anónima. No reciben ninguna notificación, alerta ni mensaje de ningún tipo.',
            'faq.q2': '¿Puede recuperar mensajes que ya fueron borrados?',
            'faq.a2': 'Sí. Esa es la función principal: los mensajes borrados, los chats ocultos y las conversaciones archivadas se recuperan y se muestran en tu informe privado.',
            'faq.q3': '¿Qué necesito para empezar?',
            'faq.a3': 'Solo su número de WhatsApp. Sin acceso a su teléfono, sin instalar ninguna app en su dispositivo y sin contraseña.',
            'faq.q4': '¿Mi informe es privado?',
            'faq.a4': 'Sí. Tu informe solo lo ves tú, está cifrado y puedes borrarlo cuando quieras. Nunca lo compartimos.',
            'faq.q5': '¿Qué tan rápido obtengo los resultados?',
            'faq.a5': 'La mayoría de los informes están listos en unos minutos después de introducir el número.',

            'e.title': '¿Dónde enviamos tu informe?',
            'e.sub': 'Introduce tu email para recibir el informe privado.',
            'e.name': 'Tu nombre',
            'e.email': 'Tu email',
            'e.submit': 'Enviar mi informe',
            'e.invalid': 'Introduce un email válido.',
            'e.sending': 'Preparando tu informe…',

            'w.title': 'Tu informe está en camino',
            'w.text': 'Revisa tu bandeja — te enviamos tu informe privado con las conversaciones recuperadas.',
            'w.home': 'Volver al inicio',

            'pv.title': 'Política de privacidad',
            'pv.lead': 'Whats Spy recupera conversaciones de WhatsApp borradas y ocultas para que veas la verdad. Esta página explica, en lenguaje claro, qué recopilamos y cómo lo protegemos.',
            'pv.h1': 'Qué hace el servicio',
            'pv.p1': 'Whats Spy recupera mensajes borrados, chats ocultos y el historial de conversaciones vinculado a un número de WhatsApp que tú nos das, y los muestra en un informe privado que solo tú puedes ver. La persona detrás del número nunca es notificada.',
            'pv.h2': 'Qué recopilamos',
            'pv.c1': 'Los datos de tu cuenta: nombre y email.',
            'pv.c2': 'El número de teléfono que nos pides revisar.',
            'pv.c3': 'Las conversaciones recuperadas, guardadas para que solo tú las veas.',
            'pv.c4': 'Datos técnicos básicos necesarios para el servicio, como el tipo de navegador.',
            'pv.c5': 'La confirmación de pago, procesada por nuestro proveedor de pago seguro.',
            'pv.h3': 'Cómo lo protegemos',
            'pv.n1': 'Tu informe es privado y solo tú puedes verlo.',
            'pv.n2': 'La persona que revisas nunca es notificada ni alertada.',
            'pv.n3': 'Todos los datos se cifran en tránsito y en reposo.',
            'pv.n4': 'Nunca vendemos ni compartimos tus datos ni tu informe.',
            'pv.h4': 'Almacenamiento y eliminación',
            'pv.p4': 'Puedes borrar tu informe y tu cuenta cuando quieras, y la eliminación es permanente. Conservamos los datos solo el tiempo necesario para entregar el informe que pediste.',
            'pv.h5': 'Tus derechos',
            'pv.p5': 'Puedes pedir una copia de tus datos, corregirlos o eliminarlos escribiendo a <a href="mailto:suportwhatsdetect@gmail.com">suportwhatsdetect@gmail.com</a>. Respondemos en un plazo de 30 días.',

            'tm.title': 'Términos del servicio',
            'tm.lead': 'Al usar Whats Spy aceptas los términos siguientes. Léelos: eres responsable de usar la información recuperada de forma legal.',
            'tm.h1': 'El servicio',
            'tm.p1': 'Whats Spy recupera conversaciones de WhatsApp borradas y ocultas vinculadas a un número de teléfono que tú nos das y las entrega en un informe privado. Al usarlo confirmas que:',
            'tm.o1': 'Tienes un motivo legítimo para acceder a la cuenta que envías.',
            'tm.o2': 'Usarás la información recuperada conforme a las leyes que te aplican.',
            'tm.o3': 'La información es para tu uso personal y no la revenderás ni publicarás.',
            'tm.h2': 'Tu responsabilidad',
            'tm.p2': 'Eres responsable de asegurarte de que tu uso de este servicio sea legal donde vives. No uses la información recuperada para acosar, amenazar o hacer daño a nadie. Podemos suspender el acceso que se use de forma abusiva.',
            'tm.h3': 'Facturación y reembolsos',
            'tm.p3': 'El acceso se vende como un pago único por el plan que eliges, procesado por nuestro proveedor de pago seguro. Si no podemos recuperar ninguna conversación del número que envías, contáctanos dentro de los 30 días de tu compra y te devolvemos todo.',
            'tm.h4': 'Información importante',
            'tm.p4': 'La recuperación depende del número y de los datos disponibles. Recuperamos lo que está disponible y lo presentamos en tu informe privado. La persona detrás del número nunca es notificada.',
            'tm.h5': 'Contacto',
            'tm.p5': 'Preguntas sobre estos términos: <a href="mailto:suportwhatsdetect@gmail.com">suportwhatsdetect@gmail.com</a>.'
        },

        pt: {
            'brand': 'Whats Spy',
            'nav.lang': 'Idioma',
            'nav.privacy': 'Privacidade',
            'nav.terms': 'Termos',
            'title.home': 'Whats Spy — Descubra a verdade escondida no WhatsApp',
            'title.quiz': 'Whats Spy — Configure seu relatório',
            'title.offer': 'Whats Spy — Seu relatório',
            'title.welcome': 'Whats Spy — Tudo pronto',
            'title.privacy': 'Whats Spy — Política de privacidade',
            'title.terms': 'Whats Spy — Termos de uso',
            'back': 'Voltar',
            'continue': 'Continuar',
            'progress.step': 'Etapa',
            'progress.of': 'de',
            'transparent': 'Privado e anônimo — a pessoa nunca recebe notificação.',

            'hero.badge': 'Recuperação de mensagens do WhatsApp',
            'hero.title': 'Descubra a verdade escondida no WhatsApp',
            'hero.sub': 'Recupere mensagens apagadas, conversas ocultas e o que não querem que você veja — em minutos, 100% anônimo.',
            'q.who': 'O WhatsApp de quem você quer verificar?',
            'opt.son': 'Um homem',
            'opt.daughter': 'Uma mulher',
            'opt.both': 'Prefiro não dizer',
            'trust.1': 'Funciona com qualquer número de WhatsApp',
            'trust.2': '100% anônimo',
            'trust.3': 'Resultados em minutos',
            'footnote': 'O Whats Spy recupera conversas de WhatsApp apagadas e ocultas a partir de um número de telefone. A pessoa nunca é notificada.',

            'q.age': 'Há quanto tempo você desconfia de algo?',
            'age.hint': 'Isso nos ajuda a saber até onde recuperar o histórico de conversas.',
            'age.u8': 'Apenas alguns dias',
            'age.8': 'Algumas semanas',
            'age.12': 'Alguns meses',
            'age.15': 'Mais de um ano',

            'q.apps': 'O que você quer recuperar?',
            'apps.hint': 'Selecione tudo o que quer incluir no seu relatório.',

            'q.concern': 'O que mais te preocupa encontrar?',
            'c.strangers': 'Conversas com alguém que eu não conheço',
            'c.bully': 'Um relacionamento secreto',
            'c.content': 'Mensagens apagadas',
            'c.screen': 'Conversas ocultas ou arquivadas',
            'c.where': 'Fotos e vídeos compartilhados em segredo',

            'q.device': 'Qual celular a pessoa usa?',
            'dev.hint': 'A recuperação funciona nos dois — isso só nos ajuda a preparar o relatório certo.',
            'dev.android': 'Android',
            'dev.iphone': 'iPhone',
            'q.phone': 'Qual é o número de WhatsApp?',
            'phone.hint': 'Digite o número que você quer verificar. Começamos a recuperar as conversas na hora — a pessoa nunca é notificada.',
            'phone.invalid': 'Digite um número de telefone válido.',
            'consent': 'Confirmo que tenho permissão para acessar esta conta e aceito os Termos de uso.',
            'consent.req': 'Confirme isto para continuar.',
            'cta.build': 'Revelar a verdade agora',

            'b.title': 'Recuperando as conversas',
            'b.1': 'Conectando ao número de WhatsApp',
            'b.2': 'Procurando mensagens apagadas',
            'b.3': 'Abrindo conversas ocultas e arquivadas',
            'b.4': 'Preparando seu relatório privado',
            'b.done': 'Seu relatório está pronto',

            'o.badge': 'Relatório pronto',
            'o.title': 'Encontramos conversas neste número',
            'o.sub': 'Seu relatório privado está pronto para desbloquear. Só você pode ver.',
            'o.includes': 'O que seu relatório inclui',
            'f.1': 'Mensagens apagadas recuperadas, mesmo depois de excluídas',
            'f.2': 'Conversas ocultas e arquivadas abertas',
            'f.3': 'O histórico completo de conversas, dos dois lados',
            'f.4': 'Fotos, vídeos e áudios que foram compartilhados',
            'f.5': 'Com quem mais conversa, e quando',
            'f.6': 'Atualizações ao vivo quando chegam mensagens novas',
            'o.popular': 'O mais escolhido',
            'plan.basic': 'Básico',
            'plan.family': 'Completo',
            'plan.premium': 'Ilimitado',
            'plan.basic.d': '1 número · 7 dias',
            'plan.family.d': '1 número · 30 dias',
            'plan.premium.d': 'Até 3 números · 30 dias',
            'plan.month': '',
            'plan.b1': 'Mensagens apagadas',
            'plan.b2': 'Conversas recentes',
            'plan.b3': 'Somente texto',
            'plan.b4': 'Suporte por e-mail',
            'plan.f1': 'Tudo do Básico',
            'plan.f2': 'Conversas ocultas e arquivadas',
            'plan.f3': 'Fotos, vídeos e áudios',
            'plan.f4': 'Histórico completo, dos dois lados',
            'plan.f5': 'Suporte prioritário',
            'plan.p1': 'Tudo do Completo',
            'plan.p2': 'Até 3 números',
            'plan.p3': 'Atualizações ao vivo',
            'plan.p4': 'Recuperação prioritária',
            'o.trial': 'Desbloquear meu relatório',
            'o.secure': 'Pagamento seguro · Privado e anônimo · Acesso de pagamento único',
            'g.title': 'Resultados garantidos',
            'g.text': 'Se não conseguirmos recuperar nenhuma conversa do número que você informar, escreva para nós em até 30 dias e devolvemos tudo.',
            'faq.title': 'Perguntas frequentes',
            'faq.q1': 'A pessoa vai saber que eu olhei?',
            'faq.a1': 'Não. A recuperação é completamente anônima. A pessoa não recebe nenhuma notificação, alerta ou mensagem.',
            'faq.q2': 'Recupera mensagens que já foram apagadas?',
            'faq.a2': 'Sim. Essa é a função principal — mensagens apagadas, conversas ocultas e arquivadas são recuperadas e mostradas no seu relatório privado.',
            'faq.q3': 'O que eu preciso para começar?',
            'faq.a3': 'Apenas o número de WhatsApp. Sem acesso ao celular da pessoa, sem instalar nenhum app no aparelho dela e sem senha.',
            'faq.q4': 'Meu relatório é privado?',
            'faq.a4': 'Sim. Seu relatório só você vê, é criptografado e você pode apagar quando quiser. Nunca compartilhamos.',
            'faq.q5': 'Em quanto tempo recebo os resultados?',
            'faq.a5': 'A maioria dos relatórios fica pronta em poucos minutos depois que você informa o número.',

            'e.title': 'Para onde enviamos seu relatório?',
            'e.sub': 'Digite seu e-mail para receber o relatório privado.',
            'e.name': 'Seu nome',
            'e.email': 'Seu e-mail',
            'e.submit': 'Enviar meu relatório',
            'e.invalid': 'Digite um e-mail válido.',
            'e.sending': 'Preparando seu relatório…',

            'w.title': 'Seu relatório está a caminho',
            'w.text': 'Confira sua caixa de entrada — enviamos seu relatório privado com as conversas recuperadas.',
            'w.home': 'Voltar ao início',

            'pv.title': 'Política de privacidade',
            'pv.lead': 'O Whats Spy recupera conversas de WhatsApp apagadas e ocultas para você ver a verdade. Esta página explica, em linguagem clara, o que coletamos e como protegemos.',
            'pv.h1': 'O que o serviço faz',
            'pv.p1': 'O Whats Spy recupera mensagens apagadas, conversas ocultas e o histórico vinculado a um número de WhatsApp que você informa, e mostra tudo num relatório privado que só você vê. A pessoa por trás do número nunca é notificada.',
            'pv.h2': 'O que coletamos',
            'pv.c1': 'Os dados da sua conta: nome e e-mail.',
            'pv.c2': 'O número de telefone que você pede para verificar.',
            'pv.c3': 'As conversas recuperadas, guardadas para que só você as veja.',
            'pv.c4': 'Dados técnicos básicos necessários para o serviço, como o tipo de navegador.',
            'pv.c5': 'A confirmação de pagamento, processada pelo nosso provedor de pagamento seguro.',
            'pv.h3': 'Como protegemos',
            'pv.n1': 'Seu relatório é privado e só você pode ver.',
            'pv.n2': 'A pessoa verificada nunca é notificada nem alertada.',
            'pv.n3': 'Todos os dados são criptografados em trânsito e em repouso.',
            'pv.n4': 'Nunca vendemos nem compartilhamos seus dados ou seu relatório.',
            'pv.h4': 'Armazenamento e exclusão',
            'pv.p4': 'Você pode apagar seu relatório e sua conta quando quiser, e a exclusão é permanente. Mantemos os dados apenas pelo tempo necessário para entregar o relatório que você pediu.',
            'pv.h5': 'Seus direitos',
            'pv.p5': 'Você pode pedir uma cópia dos seus dados, corrigi-los ou apagá-los escrevendo para <a href="mailto:suportwhatsdetect@gmail.com">suportwhatsdetect@gmail.com</a>. Respondemos em até 30 dias.',

            'tm.title': 'Termos de uso',
            'tm.lead': 'Ao usar o Whats Spy você concorda com os termos abaixo. Leia-os: você é responsável por usar as informações recuperadas de forma legal.',
            'tm.h1': 'O serviço',
            'tm.p1': 'O Whats Spy recupera conversas de WhatsApp apagadas e ocultas vinculadas a um número de telefone que você informa e as entrega num relatório privado. Ao usar, você confirma que:',
            'tm.o1': 'Você tem um motivo legítimo para acessar a conta que informa.',
            'tm.o2': 'Você usará as informações recuperadas de acordo com as leis que se aplicam a você.',
            'tm.o3': 'As informações são para seu uso pessoal e você não as revenderá nem publicará.',
            'tm.h2': 'Sua responsabilidade',
            'tm.p2': 'Você é responsável por garantir que seu uso deste serviço seja legal onde você mora. Não use as informações recuperadas para assediar, ameaçar ou prejudicar ninguém. Podemos suspender o acesso usado de forma abusiva.',
            'tm.h3': 'Cobrança e reembolso',
            'tm.p3': 'O acesso é vendido como um pagamento único pelo plano que você escolhe, processado pelo nosso provedor de pagamento seguro. Se não conseguirmos recuperar nenhuma conversa do número informado, fale conosco em até 30 dias da compra e devolvemos tudo.',
            'tm.h4': 'Informação importante',
            'tm.p4': 'A recuperação depende do número e dos dados disponíveis. Recuperamos o que está disponível e apresentamos no seu relatório privado. A pessoa por trás do número nunca é notificada.',
            'tm.h5': 'Contato',
            'tm.p5': 'Dúvidas sobre estes termos: <a href="mailto:suportwhatsdetect@gmail.com">suportwhatsdetect@gmail.com</a>.'
        },

        fr: {
            'brand': 'Whats Spy',
            'nav.lang': 'Langue',
            'nav.privacy': 'Confidentialité',
            'nav.terms': 'Conditions',
            'title.home': 'Whats Spy — Découvrez la vérité cachée dans son WhatsApp',
            'title.quiz': 'Whats Spy — Configurez votre rapport',
            'title.offer': 'Whats Spy — Votre rapport',
            'title.welcome': 'Whats Spy — Tout est prêt',
            'title.privacy': 'Whats Spy — Politique de confidentialité',
            'title.terms': 'Whats Spy — Conditions d\u2019utilisation',
            'back': 'Retour',
            'continue': 'Continuer',
            'progress.step': 'Étape',
            'progress.of': 'sur',
            'transparent': 'Privé et anonyme — la personne n\u2019est jamais notifiée.',

            'hero.badge': 'Récupération de messages WhatsApp',
            'hero.title': 'Découvrez la vérité cachée dans son WhatsApp',
            'hero.sub': 'Récupérez les messages supprimés, les discussions cachées et les conversations qu\u2019on ne veut pas que vous voyiez — en quelques minutes, 100% anonyme.',
            'q.who': 'Le WhatsApp de qui voulez-vous vérifier ?',
            'opt.son': 'Un homme',
            'opt.daughter': 'Une femme',
            'opt.both': 'Je préfère ne pas le dire',
            'trust.1': 'Fonctionne avec n\u2019importe quel numéro WhatsApp',
            'trust.2': '100% anonyme',
            'trust.3': 'Résultats en quelques minutes',
            'footnote': 'Whats Spy récupère les conversations WhatsApp supprimées et cachées à partir d\u2019un numéro de téléphone. La personne n\u2019est jamais notifiée.',

            'q.age': 'Depuis combien de temps avez-vous des doutes ?',
            'age.hint': 'Cela nous aide à savoir jusqu\u2019où récupérer l\u2019historique des conversations.',
            'age.u8': 'Quelques jours seulement',
            'age.8': 'Quelques semaines',
            'age.12': 'Quelques mois',
            'age.15': 'Plus d\u2019un an',

            'q.apps': 'Que voulez-vous récupérer ?',
            'apps.hint': 'Sélectionnez tout ce que vous voulez inclure dans votre rapport.',

            'q.concern': 'Qu\u2019est-ce qui vous inquiète le plus de découvrir ?',
            'c.strangers': 'Des conversations avec quelqu\u2019un que je ne connais pas',
            'c.bully': 'Une relation secrète',
            'c.content': 'Des messages supprimés',
            'c.screen': 'Des discussions cachées ou archivées',
            'c.where': 'Des photos et vidéos partagées en secret',

            'q.device': 'Quel téléphone utilise-t-il ou elle ?',
            'dev.hint': 'La récupération fonctionne sur les deux — cela nous aide simplement à préparer le bon rapport.',
            'dev.android': 'Android',
            'dev.iphone': 'iPhone',
            'q.phone': 'Quel est son numéro WhatsApp ?',
            'phone.hint': 'Saisissez le numéro que vous voulez vérifier. Nous commençons à récupérer les conversations immédiatement — la personne n\u2019est jamais notifiée.',
            'phone.invalid': 'Saisissez un numéro de téléphone valide.',
            'consent': 'Je confirme être autorisé à accéder à ce compte et j\u2019accepte les Conditions d\u2019utilisation.',
            'consent.req': 'Veuillez confirmer ceci pour continuer.',
            'cta.build': 'Révéler la vérité maintenant',

            'b.title': 'Récupération des conversations',
            'b.1': 'Connexion au numéro WhatsApp',
            'b.2': 'Recherche des messages supprimés',
            'b.3': 'Ouverture des discussions cachées et archivées',
            'b.4': 'Préparation de votre rapport privé',
            'b.done': 'Votre rapport est prêt',

            'o.badge': 'Rapport prêt',
            'o.title': 'Nous avons trouvé des conversations sur ce numéro',
            'o.sub': 'Votre rapport privé est prêt à être déverrouillé. Vous seul pouvez le voir.',
            'o.includes': 'Ce que contient votre rapport',
            'f.1': 'Messages supprimés récupérés, même après effacement',
            'f.2': 'Discussions cachées et archivées ouvertes',
            'f.3': 'L\u2019historique complet des conversations, des deux côtés',
            'f.4': 'Photos, vidéos et notes vocales partagées',
            'f.5': 'Avec qui la personne parle le plus, et quand',
            'f.6': 'Mises à jour en direct à l\u2019arrivée de nouveaux messages',
            'o.popular': 'Le plus choisi',
            'plan.basic': 'Basique',
            'plan.family': 'Complet',
            'plan.premium': 'Illimité',
            'plan.basic.d': '1 numéro · 7 jours',
            'plan.family.d': '1 numéro · 30 jours',
            'plan.premium.d': 'Jusqu\u2019à 3 numéros · 30 jours',
            'plan.month': '',
            'plan.b1': 'Messages supprimés',
            'plan.b2': 'Discussions récentes',
            'plan.b3': 'Texte seulement',
            'plan.b4': 'Assistance par e-mail',
            'plan.f1': 'Tout le Basique',
            'plan.f2': 'Discussions cachées et archivées',
            'plan.f3': 'Photos, vidéos et notes vocales',
            'plan.f4': 'Historique complet, des deux côtés',
            'plan.f5': 'Assistance prioritaire',
            'plan.p1': 'Tout le Complet',
            'plan.p2': 'Jusqu\u2019à 3 numéros',
            'plan.p3': 'Mises à jour en direct',
            'plan.p4': 'Récupération prioritaire',
            'o.trial': 'Déverrouiller mon rapport',
            'o.secure': 'Paiement sécurisé · Privé et anonyme · Accès en un seul paiement',
            'g.title': 'Résultats garantis',
            'g.text': 'Si nous ne pouvons récupérer aucune conversation pour le numéro saisi, écrivez-nous sous 30 jours et nous vous remboursons intégralement.',
            'faq.title': 'Questions fréquentes',
            'faq.q1': 'La personne saura-t-elle que j\u2019ai regardé ?',
            'faq.a1': 'Non. La récupération est totalement anonyme. La personne ne reçoit aucune notification, alerte ni message.',
            'faq.q2': 'Peut-il récupérer des messages déjà supprimés ?',
            'faq.a2': 'Oui. C\u2019est la fonction principale — les messages supprimés, les discussions cachées et archivées sont récupérés et affichés dans votre rapport privé.',
            'faq.q3': 'De quoi ai-je besoin pour commencer ?',
            'faq.a3': 'Seulement de son numéro WhatsApp. Pas d\u2019accès à son téléphone, aucune application installée sur son appareil, et aucun mot de passe.',
            'faq.q4': 'Mon rapport est-il privé ?',
            'faq.a4': 'Oui. Votre rapport n\u2019est visible que par vous, il est chiffré et vous pouvez le supprimer à tout moment. Nous ne le partageons jamais.',
            'faq.q5': 'En combien de temps j\u2019obtiens les résultats ?',
            'faq.a5': 'La plupart des rapports sont prêts en quelques minutes après la saisie du numéro.',

            'e.title': 'Où envoyons-nous votre rapport ?',
            'e.sub': 'Saisissez votre e-mail pour recevoir le rapport privé.',
            'e.name': 'Votre nom',
            'e.email': 'Votre e-mail',
            'e.submit': 'Envoyer mon rapport',
            'e.invalid': 'Saisissez une adresse e-mail valide.',
            'e.sending': 'Préparation de votre rapport…',

            'w.title': 'Votre rapport est en route',
            'w.text': 'Vérifiez votre boîte de réception — nous avons envoyé votre rapport privé avec les conversations récupérées.',
            'w.home': 'Retour à l\u2019accueil',

            'pv.title': 'Politique de confidentialité',
            'pv.lead': 'Whats Spy récupère les conversations WhatsApp supprimées et cachées pour que vous voyiez la vérité. Cette page explique, en langage clair, ce que nous collectons et comment nous le protégeons.',
            'pv.h1': 'Ce que fait le service',
            'pv.p1': 'Whats Spy récupère les messages supprimés, les discussions cachées et l\u2019historique lié à un numéro WhatsApp que vous fournissez, et les affiche dans un rapport privé que vous seul pouvez voir. La personne derrière le numéro n\u2019est jamais notifiée.',
            'pv.h2': 'Ce que nous collectons',
            'pv.c1': 'Les données de votre compte : nom et adresse e-mail.',
            'pv.c2': 'Le numéro de téléphone que vous nous demandez de vérifier.',
            'pv.c3': 'Les conversations récupérées, conservées pour que vous seul les voyiez.',
            'pv.c4': 'Des données techniques de base nécessaires au service, comme le type de navigateur.',
            'pv.c5': 'La confirmation de paiement, traitée par notre prestataire de paiement sécurisé.',
            'pv.h3': 'Comment nous le protégeons',
            'pv.n1': 'Votre rapport est privé et vous seul pouvez le voir.',
            'pv.n2': 'La personne vérifiée n\u2019est jamais notifiée ni alertée.',
            'pv.n3': 'Toutes les données sont chiffrées en transit et au repos.',
            'pv.n4': 'Nous ne vendons ni ne partageons jamais vos données ou votre rapport.',
            'pv.h4': 'Conservation et suppression',
            'pv.p4': 'Vous pouvez supprimer votre rapport et votre compte à tout moment, et la suppression est définitive. Nous ne conservons les données que le temps nécessaire pour fournir le rapport demandé.',
            'pv.h5': 'Vos droits',
            'pv.p5': 'Vous pouvez demander une copie de vos données, les corriger ou les effacer en écrivant à <a href="mailto:suportwhatsdetect@gmail.com">suportwhatsdetect@gmail.com</a>. Nous répondons sous 30 jours.',

            'tm.title': 'Conditions d\u2019utilisation',
            'tm.lead': 'En utilisant Whats Spy, vous acceptez les conditions ci-dessous. Veuillez les lire : vous êtes responsable de l\u2019usage licite des informations récupérées.',
            'tm.h1': 'Le service',
            'tm.p1': 'Whats Spy récupère les conversations WhatsApp supprimées et cachées liées à un numéro de téléphone que vous fournissez et les livre dans un rapport privé. En l\u2019utilisant, vous confirmez que :',
            'tm.o1': 'Vous avez une raison légitime d\u2019accéder au compte que vous soumettez.',
            'tm.o2': 'Vous utiliserez les informations récupérées conformément aux lois qui vous sont applicables.',
            'tm.o3': 'Les informations sont pour votre usage personnel et vous ne les revendrez ni ne les publierez.',
            'tm.h2': 'Votre responsabilité',
            'tm.p2': 'Vous êtes responsable de vous assurer que votre usage de ce service est licite là où vous vivez. N\u2019utilisez pas les informations récupérées pour harceler, menacer ou nuire à quelqu\u2019un. Nous pouvons suspendre un accès utilisé de manière abusive.',
            'tm.h3': 'Facturation et remboursements',
            'tm.p3': 'L\u2019accès est vendu en un paiement unique pour le forfait choisi, traité par notre prestataire de paiement sécurisé. Si nous ne pouvons récupérer aucune conversation pour le numéro soumis, contactez-nous sous 30 jours après votre achat et nous vous remboursons intégralement.',
            'tm.h4': 'Bon à savoir',
            'tm.p4': 'La récupération dépend du numéro et des données disponibles. Nous récupérons ce qui est disponible et le présentons dans votre rapport privé. La personne derrière le numéro n\u2019est jamais notifiée.',
            'tm.h5': 'Contact',
            'tm.p5': 'Questions sur ces conditions : <a href="mailto:suportwhatsdetect@gmail.com">suportwhatsdetect@gmail.com</a>.'
        },

        it: {
            'brand': 'Whats Spy',
            'nav.lang': 'Lingua',
            'nav.privacy': 'Privacy',
            'nav.terms': 'Termini',
            'title.home': 'Whats Spy — Scopri la verità nascosta nel suo WhatsApp',
            'title.quiz': 'Whats Spy — Configura il tuo report',
            'title.offer': 'Whats Spy — Il tuo report',
            'title.welcome': 'Whats Spy — Tutto pronto',
            'title.privacy': 'Whats Spy — Informativa sulla privacy',
            'title.terms': 'Whats Spy — Termini di servizio',
            'back': 'Indietro',
            'continue': 'Continua',
            'progress.step': 'Passo',
            'progress.of': 'di',
            'transparent': 'Privato e anonimo — la persona non riceve mai una notifica.',

            'hero.badge': 'Recupero dei messaggi WhatsApp',
            'hero.title': 'Scopri la verità nascosta nel suo WhatsApp',
            'hero.sub': 'Recupera i messaggi cancellati, le chat nascoste e le conversazioni che non vogliono farti vedere — in pochi minuti, 100% anonimo.',
            'q.who': 'Il WhatsApp di chi vuoi controllare?',
            'opt.son': 'Un uomo',
            'opt.daughter': 'Una donna',
            'opt.both': 'Preferisco non dirlo',
            'trust.1': 'Funziona con qualsiasi numero WhatsApp',
            'trust.2': '100% anonimo',
            'trust.3': 'Risultati in pochi minuti',
            'footnote': 'Whats Spy recupera le conversazioni WhatsApp cancellate e nascoste a partire da un numero di telefono. La persona non viene mai avvisata.',

            'q.age': 'Da quanto tempo sospetti qualcosa?',
            'age.hint': 'Questo ci aiuta a sapere fino a dove recuperare la cronologia delle conversazioni.',
            'age.u8': 'Solo pochi giorni',
            'age.8': 'Qualche settimana',
            'age.12': 'Qualche mese',
            'age.15': 'Più di un anno',

            'q.apps': 'Cosa vuoi recuperare?',
            'apps.hint': 'Seleziona tutto ciò che vuoi includere nel tuo report.',

            'q.concern': 'Cosa ti preoccupa di più trovare?',
            'c.strangers': 'Conversazioni con qualcuno che non conosco',
            'c.bully': 'Una relazione segreta',
            'c.content': 'Messaggi cancellati',
            'c.screen': 'Chat nascoste o archiviate',
            'c.where': 'Foto e video condivisi in segreto',

            'q.device': 'Che telefono usa?',
            'dev.hint': 'Il recupero funziona su entrambi — questo ci aiuta solo a preparare il report giusto.',
            'dev.android': 'Android',
            'dev.iphone': 'iPhone',
            'q.phone': 'Qual è il suo numero WhatsApp?',
            'phone.hint': 'Inserisci il numero che vuoi controllare. Iniziamo a recuperare le conversazioni subito — la persona non viene mai avvisata.',
            'phone.invalid': 'Inserisci un numero di telefono valido.',
            'consent': 'Confermo di essere autorizzato ad accedere a questo account e accetto i Termini di servizio.',
            'consent.req': 'Conferma per continuare.',
            'cta.build': 'Rivela la verità ora',

            'b.title': 'Recupero delle conversazioni',
            'b.1': 'Connessione al numero WhatsApp',
            'b.2': 'Ricerca dei messaggi cancellati',
            'b.3': 'Apertura delle chat nascoste e archiviate',
            'b.4': 'Preparazione del tuo report privato',
            'b.done': 'Il tuo report è pronto',

            'o.badge': 'Report pronto',
            'o.title': 'Abbiamo trovato conversazioni su questo numero',
            'o.sub': 'Il tuo report privato è pronto per essere sbloccato. Solo tu puoi vederlo.',
            'o.includes': 'Cosa include il tuo report',
            'f.1': 'Messaggi cancellati recuperati, anche dopo l\u2019eliminazione',
            'f.2': 'Chat nascoste e archiviate aperte',
            'f.3': 'La cronologia completa delle conversazioni, da entrambe le parti',
            'f.4': 'Foto, video e note vocali condivise',
            'f.5': 'Con chi parla di più, e quando',
            'f.6': 'Aggiornamenti in tempo reale all\u2019arrivo di nuovi messaggi',
            'o.popular': 'Il più scelto',
            'plan.basic': 'Base',
            'plan.family': 'Completo',
            'plan.premium': 'Illimitato',
            'plan.basic.d': '1 numero · 7 giorni',
            'plan.family.d': '1 numero · 30 giorni',
            'plan.premium.d': 'Fino a 3 numeri · 30 giorni',
            'plan.month': '',
            'plan.b1': 'Messaggi cancellati',
            'plan.b2': 'Chat recenti',
            'plan.b3': 'Solo testo',
            'plan.b4': 'Supporto via e-mail',
            'plan.f1': 'Tutto del Base',
            'plan.f2': 'Chat nascoste e archiviate',
            'plan.f3': 'Foto, video e note vocali',
            'plan.f4': 'Cronologia completa, da entrambe le parti',
            'plan.f5': 'Supporto prioritario',
            'plan.p1': 'Tutto del Completo',
            'plan.p2': 'Fino a 3 numeri',
            'plan.p3': 'Aggiornamenti in tempo reale',
            'plan.p4': 'Recupero prioritario',
            'o.trial': 'Sblocca il mio report',
            'o.secure': 'Pagamento sicuro · Privato e anonimo · Accesso con pagamento unico',
            'g.title': 'Risultati garantiti',
            'g.text': 'Se non riusciamo a recuperare nessuna conversazione per il numero inserito, scrivici entro 30 giorni e ti rimborsiamo tutto.',
            'faq.title': 'Domande frequenti',
            'faq.q1': 'La persona saprà che ho guardato?',
            'faq.a1': 'No. Il recupero è completamente anonimo. La persona non riceve alcuna notifica, avviso o messaggio.',
            'faq.q2': 'Può recuperare i messaggi già cancellati?',
            'faq.a2': 'Sì. È la funzione principale — i messaggi cancellati, le chat nascoste e archiviate vengono recuperati e mostrati nel tuo report privato.',
            'faq.q3': 'Cosa mi serve per iniziare?',
            'faq.a3': 'Solo il suo numero WhatsApp. Nessun accesso al suo telefono, nessuna app installata sul suo dispositivo e nessuna password.',
            'faq.q4': 'Il mio report è privato?',
            'faq.a4': 'Sì. Il tuo report è visibile solo a te, è crittografato e puoi cancellarlo quando vuoi. Non lo condividiamo mai.',
            'faq.q5': 'Quanto velocemente ottengo i risultati?',
            'faq.a5': 'La maggior parte dei report è pronta in pochi minuti dopo l\u2019inserimento del numero.',

            'e.title': 'Dove inviamo il tuo report?',
            'e.sub': 'Inserisci la tua e-mail per ricevere il report privato.',
            'e.name': 'Il tuo nome',
            'e.email': 'La tua e-mail',
            'e.submit': 'Invia il mio report',
            'e.invalid': 'Inserisci un indirizzo e-mail valido.',
            'e.sending': 'Preparazione del tuo report…',

            'w.title': 'Il tuo report è in arrivo',
            'w.text': 'Controlla la tua casella — ti abbiamo inviato il report privato con le conversazioni recuperate.',
            'w.home': 'Torna alla home',

            'pv.title': 'Informativa sulla privacy',
            'pv.lead': 'Whats Spy recupera le conversazioni WhatsApp cancellate e nascoste perché tu veda la verità. Questa pagina spiega, in linguaggio semplice, cosa raccogliamo e come lo proteggiamo.',
            'pv.h1': 'Cosa fa il servizio',
            'pv.p1': 'Whats Spy recupera i messaggi cancellati, le chat nascoste e la cronologia collegata a un numero WhatsApp che ci fornisci, e li mostra in un report privato che solo tu puoi vedere. La persona dietro il numero non viene mai avvisata.',
            'pv.h2': 'Cosa raccogliamo',
            'pv.c1': 'I dati del tuo account: nome ed e-mail.',
            'pv.c2': 'Il numero di telefono che ci chiedi di controllare.',
            'pv.c3': 'Le conversazioni recuperate, conservate perché solo tu le veda.',
            'pv.c4': 'Dati tecnici di base necessari al servizio, come il tipo di browser.',
            'pv.c5': 'La conferma di pagamento, elaborata dal nostro fornitore di pagamento sicuro.',
            'pv.h3': 'Come lo proteggiamo',
            'pv.n1': 'Il tuo report è privato e solo tu puoi vederlo.',
            'pv.n2': 'La persona controllata non viene mai avvisata né allertata.',
            'pv.n3': 'Tutti i dati sono crittografati in transito e a riposo.',
            'pv.n4': 'Non vendiamo né condividiamo mai i tuoi dati o il tuo report.',
            'pv.h4': 'Conservazione e cancellazione',
            'pv.p4': 'Puoi cancellare il tuo report e il tuo account in qualsiasi momento, e la cancellazione è permanente. Conserviamo i dati solo per il tempo necessario a fornire il report richiesto.',
            'pv.h5': 'I tuoi diritti',
            'pv.p5': 'Puoi richiedere una copia dei tuoi dati, correggerli o farli cancellare scrivendo a <a href="mailto:suportwhatsdetect@gmail.com">suportwhatsdetect@gmail.com</a>. Rispondiamo entro 30 giorni.',

            'tm.title': 'Termini di servizio',
            'tm.lead': 'Usando Whats Spy accetti i termini seguenti. Leggili: sei responsabile dell\u2019uso lecito delle informazioni recuperate.',
            'tm.h1': 'Il servizio',
            'tm.p1': 'Whats Spy recupera le conversazioni WhatsApp cancellate e nascoste collegate a un numero di telefono che fornisci e le consegna in un report privato. Usandolo confermi che:',
            'tm.o1': 'Hai un motivo legittimo per accedere all\u2019account che invii.',
            'tm.o2': 'Userai le informazioni recuperate nel rispetto delle leggi che ti riguardano.',
            'tm.o3': 'Le informazioni sono per il tuo uso personale e non le rivenderai né pubblicherai.',
            'tm.h2': 'La tua responsabilità',
            'tm.p2': 'Sei responsabile di assicurarti che il tuo uso di questo servizio sia lecito dove vivi. Non usare le informazioni recuperate per molestare, minacciare o danneggiare qualcuno. Possiamo sospendere l\u2019accesso usato in modo abusivo.',
            'tm.h3': 'Fatturazione e rimborsi',
            'tm.p3': 'L\u2019accesso è venduto come pagamento unico per il piano che scegli, elaborato dal nostro fornitore di pagamento sicuro. Se non riusciamo a recuperare nessuna conversazione per il numero inviato, contattaci entro 30 giorni dall\u2019acquisto e ti rimborsiamo tutto.',
            'tm.h4': 'Buono a sapersi',
            'tm.p4': 'Il recupero dipende dal numero e dai dati disponibili. Recuperiamo ciò che è disponibile e lo presentiamo nel tuo report privato. La persona dietro il numero non viene mai avvisata.',
            'tm.h5': 'Contatto',
            'tm.p5': 'Domande su questi termini: <a href="mailto:suportwhatsdetect@gmail.com">suportwhatsdetect@gmail.com</a>.'
        },

        de: {
            'brand': 'Whats Spy',
            'nav.lang': 'Sprache',
            'nav.privacy': 'Datenschutz',
            'nav.terms': 'Bedingungen',
            'title.home': 'Whats Spy — Entdecken Sie die verborgene Wahrheit in ihrem WhatsApp',
            'title.quiz': 'Whats Spy — Bericht einrichten',
            'title.offer': 'Whats Spy — Ihr Bericht',
            'title.welcome': 'Whats Spy — Alles bereit',
            'title.privacy': 'Whats Spy — Datenschutzerklärung',
            'title.terms': 'Whats Spy — Nutzungsbedingungen',
            'back': 'Zurück',
            'continue': 'Weiter',
            'progress.step': 'Schritt',
            'progress.of': 'von',
            'transparent': 'Privat und anonym — die Person wird nie benachrichtigt.',

            'hero.badge': 'WhatsApp-Nachrichten wiederherstellen',
            'hero.title': 'Entdecken Sie die verborgene Wahrheit in ihrem WhatsApp',
            'hero.sub': 'Stellen Sie gelöschte Nachrichten, versteckte Chats und die Gespräche wieder her, die Sie nicht sehen sollen — in Minuten, 100% anonym.',
            'q.who': 'Wessen WhatsApp möchten Sie prüfen?',
            'opt.son': 'Ein Mann',
            'opt.daughter': 'Eine Frau',
            'opt.both': 'Möchte ich nicht sagen',
            'trust.1': 'Funktioniert mit jeder WhatsApp-Nummer',
            'trust.2': '100% anonym',
            'trust.3': 'Ergebnisse in Minuten',
            'footnote': 'Whats Spy stellt gelöschte und versteckte WhatsApp-Gespräche anhand einer Telefonnummer wieder her. Die Person wird nie benachrichtigt.',

            'q.age': 'Wie lange haben Sie schon einen Verdacht?',
            'age.hint': 'Das hilft uns zu wissen, wie weit wir den Gesprächsverlauf wiederherstellen sollen.',
            'age.u8': 'Nur ein paar Tage',
            'age.8': 'Ein paar Wochen',
            'age.12': 'Ein paar Monate',
            'age.15': 'Mehr als ein Jahr',

            'q.apps': 'Was möchten Sie wiederherstellen?',
            'apps.hint': 'Wählen Sie alles aus, was in Ihrem Bericht enthalten sein soll.',

            'q.concern': 'Was beunruhigt Sie am meisten zu finden?',
            'c.strangers': 'Gespräche mit jemandem, den ich nicht kenne',
            'c.bully': 'Eine geheime Beziehung',
            'c.content': 'Gelöschte Nachrichten',
            'c.screen': 'Versteckte oder archivierte Chats',
            'c.where': 'Heimlich geteilte Fotos und Videos',

            'q.device': 'Welches Handy benutzt die Person?',
            'dev.hint': 'Die Wiederherstellung funktioniert auf beiden — das hilft uns nur, den richtigen Bericht vorzubereiten.',
            'dev.android': 'Android',
            'dev.iphone': 'iPhone',
            'q.phone': 'Wie lautet die WhatsApp-Nummer?',
            'phone.hint': 'Geben Sie die Nummer ein, die Sie prüfen möchten. Wir beginnen sofort mit der Wiederherstellung — die Person wird nie benachrichtigt.',
            'phone.invalid': 'Geben Sie eine gültige Telefonnummer ein.',
            'consent': 'Ich bestätige, dass ich berechtigt bin, auf dieses Konto zuzugreifen, und akzeptiere die Nutzungsbedingungen.',
            'consent.req': 'Bitte bestätigen Sie dies, um fortzufahren.',
            'cta.build': 'Jetzt die Wahrheit aufdecken',

            'b.title': 'Gespräche werden wiederhergestellt',
            'b.1': 'Verbindung mit der WhatsApp-Nummer',
            'b.2': 'Suche nach gelöschten Nachrichten',
            'b.3': 'Öffnen versteckter und archivierter Chats',
            'b.4': 'Vorbereitung Ihres privaten Berichts',
            'b.done': 'Ihr Bericht ist bereit',

            'o.badge': 'Bericht bereit',
            'o.title': 'Wir haben Gespräche zu dieser Nummer gefunden',
            'o.sub': 'Ihr privater Bericht ist bereit zum Freischalten. Nur Sie können ihn sehen.',
            'o.includes': 'Was Ihr Bericht enthält',
            'f.1': 'Gelöschte Nachrichten wiederhergestellt, auch nach dem Löschen',
            'f.2': 'Versteckte und archivierte Chats geöffnet',
            'f.3': 'Der vollständige Gesprächsverlauf, von beiden Seiten',
            'f.4': 'Geteilte Fotos, Videos und Sprachnachrichten',
            'f.5': 'Mit wem die Person am meisten spricht, und wann',
            'f.6': 'Live-Updates, wenn neue Nachrichten eingehen',
            'o.popular': 'Am beliebtesten',
            'plan.basic': 'Basis',
            'plan.family': 'Komplett',
            'plan.premium': 'Unbegrenzt',
            'plan.basic.d': '1 Nummer · 7 Tage',
            'plan.family.d': '1 Nummer · 30 Tage',
            'plan.premium.d': 'Bis zu 3 Nummern · 30 Tage',
            'plan.month': '',
            'plan.b1': 'Gelöschte Nachrichten',
            'plan.b2': 'Aktuelle Chats',
            'plan.b3': 'Nur Text',
            'plan.b4': 'E-Mail-Support',
            'plan.f1': 'Alles aus Basis',
            'plan.f2': 'Versteckte und archivierte Chats',
            'plan.f3': 'Fotos, Videos und Sprachnachrichten',
            'plan.f4': 'Vollständiger Verlauf, beide Seiten',
            'plan.f5': 'Prioritäts-Support',
            'plan.p1': 'Alles aus Komplett',
            'plan.p2': 'Bis zu 3 Nummern',
            'plan.p3': 'Live-Updates',
            'plan.p4': 'Vorrangige Wiederherstellung',
            'o.trial': 'Meinen Bericht freischalten',
            'o.secure': 'Sichere Zahlung · Privat und anonym · Einmaliger Zugang',
            'g.title': 'Ergebnisse garantiert',
            'g.text': 'Wenn wir für die eingegebene Nummer kein Gespräch wiederherstellen können, schreiben Sie uns innerhalb von 30 Tagen und wir erstatten alles.',
            'faq.title': 'Häufige Fragen',
            'faq.q1': 'Erfährt die Person, dass ich nachgesehen habe?',
            'faq.a1': 'Nein. Die Wiederherstellung ist völlig anonym. Die Person erhält keine Benachrichtigung, keinen Hinweis und keine Nachricht.',
            'faq.q2': 'Kann es bereits gelöschte Nachrichten wiederherstellen?',
            'faq.a2': 'Ja. Das ist die Hauptfunktion — gelöschte Nachrichten, versteckte und archivierte Chats werden wiederhergestellt und in Ihrem privaten Bericht angezeigt.',
            'faq.q3': 'Was brauche ich für den Start?',
            'faq.a3': 'Nur die WhatsApp-Nummer. Kein Zugriff auf das Handy der Person, keine App auf ihrem Gerät und kein Passwort.',
            'faq.q4': 'Ist mein Bericht privat?',
            'faq.a4': 'Ja. Ihren Bericht sehen nur Sie, er ist verschlüsselt und Sie können ihn jederzeit löschen. Wir geben ihn nie weiter.',
            'faq.q5': 'Wie schnell erhalte ich die Ergebnisse?',
            'faq.a5': 'Die meisten Berichte sind wenige Minuten nach Eingabe der Nummer fertig.',

            'e.title': 'Wohin senden wir Ihren Bericht?',
            'e.sub': 'Geben Sie Ihre E-Mail ein, um den privaten Bericht zu erhalten.',
            'e.name': 'Ihr Name',
            'e.email': 'Ihre E-Mail',
            'e.submit': 'Meinen Bericht senden',
            'e.invalid': 'Geben Sie eine gültige E-Mail-Adresse ein.',
            'e.sending': 'Ihr Bericht wird vorbereitet…',

            'w.title': 'Ihr Bericht ist unterwegs',
            'w.text': 'Prüfen Sie Ihren Posteingang — wir haben Ihren privaten Bericht mit den wiederhergestellten Gesprächen gesendet.',
            'w.home': 'Zur Startseite',

            'pv.title': 'Datenschutzerklärung',
            'pv.lead': 'Whats Spy stellt gelöschte und versteckte WhatsApp-Gespräche wieder her, damit Sie die Wahrheit sehen. Diese Seite erklärt in klarer Sprache, was wir erfassen und wie wir es schützen.',
            'pv.h1': 'Was der Dienst tut',
            'pv.p1': 'Whats Spy stellt gelöschte Nachrichten, versteckte Chats und den Verlauf wieder her, der mit einer von Ihnen angegebenen WhatsApp-Nummer verknüpft ist, und zeigt sie in einem privaten Bericht, den nur Sie sehen. Die Person hinter der Nummer wird nie benachrichtigt.',
            'pv.h2': 'Was wir erfassen',
            'pv.c1': 'Ihre Kontodaten: Name und E-Mail-Adresse.',
            'pv.c2': 'Die Telefonnummer, die Sie prüfen lassen möchten.',
            'pv.c3': 'Die wiederhergestellten Gespräche, gespeichert, sodass nur Sie sie sehen.',
            'pv.c4': 'Grundlegende technische Daten, die für den Dienst nötig sind, etwa der Browsertyp.',
            'pv.c5': 'Die Zahlungsbestätigung, verarbeitet von unserem sicheren Zahlungsanbieter.',
            'pv.h3': 'Wie wir es schützen',
            'pv.n1': 'Ihr Bericht ist privat und nur Sie können ihn sehen.',
            'pv.n2': 'Die geprüfte Person wird nie benachrichtigt oder gewarnt.',
            'pv.n3': 'Alle Daten werden bei der Übertragung und im Ruhezustand verschlüsselt.',
            'pv.n4': 'Wir verkaufen oder teilen Ihre Daten oder Ihren Bericht niemals.',
            'pv.h4': 'Speicherung und Löschung',
            'pv.p4': 'Sie können Ihren Bericht und Ihr Konto jederzeit löschen, und die Löschung ist dauerhaft. Wir bewahren Daten nur so lange auf, wie es nötig ist, um den angeforderten Bericht bereitzustellen.',
            'pv.h5': 'Ihre Rechte',
            'pv.p5': 'Sie können eine Kopie Ihrer Daten anfordern, sie berichtigen oder löschen lassen, indem Sie an <a href="mailto:suportwhatsdetect@gmail.com">suportwhatsdetect@gmail.com</a> schreiben. Wir antworten innerhalb von 30 Tagen.',

            'tm.title': 'Nutzungsbedingungen',
            'tm.lead': 'Mit der Nutzung von Whats Spy stimmen Sie den folgenden Bedingungen zu. Bitte lesen Sie sie — Sie sind dafür verantwortlich, die wiederhergestellten Informationen rechtmäßig zu verwenden.',
            'tm.h1': 'Der Dienst',
            'tm.p1': 'Whats Spy stellt gelöschte und versteckte WhatsApp-Gespräche wieder her, die mit einer von Ihnen angegebenen Telefonnummer verknüpft sind, und liefert sie in einem privaten Bericht. Mit der Nutzung bestätigen Sie, dass:',
            'tm.o1': 'Sie einen legitimen Grund haben, auf das angegebene Konto zuzugreifen.',
            'tm.o2': 'Sie die wiederhergestellten Informationen im Einklang mit den für Sie geltenden Gesetzen verwenden.',
            'tm.o3': 'Die Informationen für Ihren persönlichen Gebrauch sind und Sie sie nicht weiterverkaufen oder veröffentlichen.',
            'tm.h2': 'Ihre Verantwortung',
            'tm.p2': 'Sie sind dafür verantwortlich sicherzustellen, dass Ihre Nutzung dieses Dienstes dort, wo Sie leben, rechtmäßig ist. Verwenden Sie wiederhergestellte Informationen nicht, um jemanden zu belästigen, zu bedrohen oder zu schädigen. Wir können einen missbräuchlich genutzten Zugang sperren.',
            'tm.h3': 'Abrechnung und Erstattung',
            'tm.p3': 'Der Zugang wird als einmaliger Kauf für den von Ihnen gewählten Plan verkauft und von unserem sicheren Zahlungsanbieter verarbeitet. Wenn wir für die angegebene Nummer kein Gespräch wiederherstellen können, kontaktieren Sie uns innerhalb von 30 Tagen nach dem Kauf und wir erstatten alles.',
            'tm.h4': 'Gut zu wissen',
            'tm.p4': 'Die Wiederherstellung hängt von der Nummer und den verfügbaren Daten ab. Wir stellen wieder her, was verfügbar ist, und zeigen es in Ihrem privaten Bericht. Die Person hinter der Nummer wird nie benachrichtigt.',
            'tm.h5': 'Kontakt',
            'tm.p5': 'Fragen zu diesen Bedingungen: <a href="mailto:suportwhatsdetect@gmail.com">suportwhatsdetect@gmail.com</a>.'
        }
    };;;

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

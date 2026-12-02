/** Localized `public.errorPages` packs (merged into publicLocale exports). */

const sharedShape = {
  goHome: "",
  goBack: "",
  signIn: "",
  tryAgain: "",
  footerNote: "",
  notFound: { eyebrow: "", title: "", body: "", hint: "" },
  forbidden: {
    eyebrow: "",
    hintLock: "",
    hintAsk: "",
    role: { title: "", body: "" },
    capability: { title: "", body: "" },
    generic: { title: "", body: "" },
  },
  serverError: {
    eyebrow: "",
    hint: "",
    hintReload: "",
    generic: { title: "", body: "" },
    chunk: { title: "", body: "" },
  },
  offline: { eyebrow: "", title: "", body: "", hint: "", hintRetry: "" },
  connection: {
    eyebrow: "",
    issueTitle: "",
    issueBody: "",
    issueHint: "",
    issueHintRetry: "",
  },
  http: {
    400: { eyebrow: "", title: "", body: "", hint: "" },
    401: { eyebrow: "", title: "", body: "", hint: "" },
    408: { eyebrow: "", title: "", body: "", hint: "" },
    429: { eyebrow: "", title: "", body: "", hint: "" },
    502: { eyebrow: "", title: "", body: "", hint: "" },
    503: { eyebrow: "", title: "", body: "", hint: "" },
    504: { eyebrow: "", title: "", body: "", hint: "" },
  },
};

export type ErrorPagesLocale = typeof sharedShape;

export const frErrorPages: ErrorPagesLocale = {
  goHome: "Accueil",
  goBack: "Retour",
  signIn: "Se connecter",
  tryAgain: "Réessayer",
  footerNote:
    "Si le problème continue, contactez l’admin de l’école ou le support Gnet SMS",
  notFound: {
    eyebrow: "Page introuvable",
    title: "Cette page n’existe pas",
    body: "Le lien est peut‑être incorrect, obsolète ou mal saisi.",
    hint: "Vérifiez l’URL, ou utilisez le menu / l’accueil pour trouver ce qu’il vous faut.",
  },
  forbidden: {
    eyebrow: "Accès refusé",
    hintLock:
      "Vous êtes connecté, mais cette zone n’est pas incluse dans votre rôle ou vos permissions.",
    hintAsk: "Demandez à un admin scolaire si vous pensez devoir y accéder.",
    role: {
      title: "Vous n’avez pas accès à cette zone",
      body: "Votre rôle n’est pas autorisé à ouvrir cette page.",
    },
    capability: {
      title: "Cette fonctionnalité n’est pas activée pour vous",
      body: "Un admin scolaire peut ajuster Rôles & accès si vous en avez besoin.",
    },
    generic: {
      title: "Permission insuffisante",
      body: "Cette page est restreinte pour votre compte.",
    },
  },
  serverError: {
    eyebrow: "Une erreur est survenue",
    hint: "Erreur temporaire de l’application — pas un problème de mot de passe.",
    hintReload:
      "Réessayez. Après un déploiement, un rechargement complet suffit souvent.",
    generic: {
      title: "Erreur inattendue",
      body: "L’application a rencontré un problème en chargeant cet écran. Vos données n’ont pas été volontairement modifiées.",
    },
    chunk: {
      title: "Mise à jour requise",
      body: "Une nouvelle version de l’application est disponible. Rechargez pour continuer.",
    },
  },
  offline: {
    eyebrow: "Application inaccessible",
    title: "Impossible de joindre Gnet SMS",
    body: "L’application ne répond pas. Votre appareil est peut-être hors ligne ou le service est temporairement indisponible.",
    hint: "Vérifiez le Wi-Fi ou les données mobiles. Si les autres sites fonctionnent, le service Gnet SMS peut être temporairement indisponible.",
    hintRetry: "Cette page vérifie automatiquement. Vous pouvez aussi réessayer maintenant.",
  },
  connection: {
    eyebrow: "État de la connexion",
    issueTitle: "Une partie de l’application ne s’est pas chargée",
    issueBody:
      "Une page ou une ressource demandée n’a pas pu être chargée. Cela ne signifie pas nécessairement que votre appareil est hors ligne.",
    issueHint: "Un problème réseau temporaire ou une ressource récemment mise à jour peut en être la cause.",
    issueHintRetry: "Réessayez. Si les autres sites fonctionnent, contactez l’admin de l’école si le problème persiste.",
  },
  http: {
    400: {
      eyebrow: "Requête incorrecte",
      title: "Impossible de traiter cette demande",
      body: "La demande est incomplète ou contient des informations que le serveur ne peut pas utiliser.",
      hint: "Revenez en arrière, vérifiez les informations et réessayez. Si vous avez ouvert un ancien lien, passez par le portail de l’école.",
    },
    401: {
      eyebrow: "Connexion requise",
      title: "Veuillez vous reconnecter",
      body: "Votre session a peut-être expiré ou vous devez vous connecter pour ouvrir cette page.",
      hint: "Connectez-vous puis réessayez. Les données de votre compte n’ont pas été supprimées.",
    },
    408: {
      eyebrow: "Délai de requête dépassé",
      title: "La demande a pris trop de temps",
      body: "Le serveur n’a pas reçu la demande à temps, souvent à cause d’une connexion lente ou interrompue.",
      hint: "Vérifiez votre connexion et réessayez. Si vous enregistriez ou payiez, vérifiez d’abord si l’opération a abouti.",
    },
    429: {
      eyebrow: "Trop de requêtes",
      title: "Veuillez patienter avant de réessayer",
      body: "Une limite temporaire a été atteinte car trop de requêtes ont été envoyées en peu de temps.",
      hint: "Attendez un peu avant de réessayer. Des actualisations répétées peuvent prolonger la limite.",
    },
    502: {
      eyebrow: "Erreur de passerelle",
      title: "Un service a renvoyé une réponse incorrecte",
      body: "Gnet SMS n’a pas pu terminer la demande car un service connecté a mal répondu.",
      hint: "Réessayez bientôt. Si vous enregistriez ou payiez, vérifiez si l’opération a abouti avant de la répéter.",
    },
    503: {
      eyebrow: "Service indisponible",
      title: "Ce service est temporairement indisponible",
      body: "Le service est peut-être très sollicité ou en maintenance. Cela ne vient pas de votre compte.",
      hint: "Patientez un instant puis réessayez. Vérifiez si l’enregistrement ou le paiement a abouti avant de le renvoyer.",
    },
    504: {
      eyebrow: "Délai de passerelle dépassé",
      title: "Un service a mis trop de temps à répondre",
      body: "Gnet SMS n’a pas reçu de réponse à temps. La demande a peut-être tout de même abouti.",
      hint: "Patientez, puis vérifiez le résultat avant de répéter un enregistrement ou un paiement.",
    },
  },
};

export const arErrorPages: ErrorPagesLocale = {
  goHome: "الرئيسية",
  goBack: "رجوع",
  signIn: "تسجيل الدخول",
  tryAgain: "إعادة المحاولة",
  footerNote: "إذا استمر الأمر، تواصل مع مسؤول المدرسة أو دعم Gnet SMS",
  notFound: {
    eyebrow: "الصفحة غير موجودة",
    title: "تعذر العثور على هذه الصفحة",
    body: "قد يكون الرابط معطوبًا أو قديمًا أو مكتوبًا بشكل خاطئ.",
    hint: "تحقق من الرابط، أو استخدم القائمة / الرئيسية للوصول لما تحتاجه.",
  },
  forbidden: {
    eyebrow: "الوصول مرفوض",
    hintLock: "أنت مسجّل الدخول، لكن هذه المنطقة غير مشمولة في دورك أو صلاحياتك.",
    hintAsk: "اطلب من مسؤول المدرسة إذا كنت ترى أنه يجب أن تملك صلاحية الوصول.",
    role: {
      title: "ليس لديك صلاحية لهذه المنطقة",
      body: "دورك غير مسموح له بفتح هذه الصفحة.",
    },
    capability: {
      title: "هذه الميزة غير مفعّلة لحسابك",
      body: "يمكن لمسؤول المدرسة تعديل الأدوار والصلاحيات إذا احتجت هذه الصفحة.",
    },
    generic: {
      title: "ليس لديك إذن",
      body: "هذه الصفحة مقيدة لحسابك.",
    },
  },
  serverError: {
    eyebrow: "حدث خطأ ما",
    hint: "خطأ مؤقت في التطبيق — وليس مشكلة في كلمة المرور.",
    hintReload: "أعد المحاولة. بعد نشر نسخة جديدة، غالبًا يكفي إعادة تحميل الصفحة.",
    generic: {
      title: "خطأ غير متوقع",
      body: "واجه التطبيق مشكلة أثناء تحميل هذه الشاشة. لم تُغيَّر بياناتك عمدًا.",
    },
    chunk: {
      title: "يلزم التحديث",
      body: "تتوفر نسخة أحدث من التطبيق. أعد التحميل للمتابعة.",
    },
  },
  offline: {
    eyebrow: "التطبيق غير متاح",
    title: "تعذر الوصول إلى Gnet SMS",
    body: "تعذر الاتصال بالتطبيق. قد يكون جهازك غير متصل أو قد تكون الخدمة غير متاحة مؤقتًا.",
    hint: "تحقق من Wi-Fi أو بيانات الهاتف. إذا كانت المواقع الأخرى تعمل، فقد تكون خدمة Gnet SMS متوقفة مؤقتًا.",
    hintRetry: "تتحقق هذه الصفحة تلقائيًا. يمكنك إعادة المحاولة الآن أيضًا.",
  },
  connection: {
    eyebrow: "حالة الاتصال",
    issueTitle: "تعذر تحميل جزء من التطبيق",
    issueBody:
      "تعذر تحميل صفحة أو مورد مطلوب. لا يعني ذلك وحده أن جهازك غير متصل بالإنترنت.",
    issueHint: "قد يكون السبب مشكلة مؤقتة في الشبكة أو موردًا تم تحديثه مؤخرًا.",
    issueHintRetry: "أعد المحاولة. إذا كانت المواقع الأخرى تعمل واستمرت المشكلة، فتواصل مع مسؤول المدرسة.",
  },
  http: {
    400: {
      eyebrow: "طلب غير صالح",
      title: "تعذرت معالجة هذا الطلب",
      body: "الطلب غير مكتمل أو يتضمن معلومات لا يستطيع الخادم استخدامها.",
      hint: "ارجع وتحقق من المعلومات ثم أعد المحاولة. إذا فتحت رابطًا محفوظًا، فابدأ من بوابة المدرسة.",
    },
    401: {
      eyebrow: "يلزم تسجيل الدخول",
      title: "يرجى تسجيل الدخول مجددًا",
      body: "ربما انتهت صلاحية جلستك أو يلزم تسجيل الدخول لفتح هذه الصفحة.",
      hint: "سجّل الدخول ثم أعد المحاولة. لم تُحذف بيانات حسابك.",
    },
    408: {
      eyebrow: "انتهت مهلة الطلب",
      title: "استغرق الطلب وقتًا طويلًا",
      body: "لم يتلق الخادم الطلب في الوقت المحدد، غالبًا بسبب اتصال بطيء أو منقطع.",
      hint: "تحقق من اتصالك وأعد المحاولة. إذا كنت تحفظ أو تدفع، فتحقق أولًا مما إذا كانت العملية قد اكتملت.",
    },
    429: {
      eyebrow: "طلبات كثيرة جدًا",
      title: "يرجى الانتظار قبل إعادة المحاولة",
      body: "تم بلوغ حد مؤقت بسبب إرسال طلبات كثيرة خلال فترة قصيرة.",
      hint: "انتظر قليلًا قبل المحاولة مجددًا. قد تؤدي التحديثات المتكررة إلى إطالة فترة الانتظار.",
    },
    502: {
      eyebrow: "خطأ في البوابة",
      title: "أعادت إحدى الخدمات استجابة غير صحيحة",
      body: "تعذر على Gnet SMS إكمال الطلب لأن خدمة متصلة لم تستجب بشكل صحيح.",
      hint: "أعد المحاولة بعد قليل. إذا كنت تحفظ أو تدفع، فتحقق من اكتمال العملية قبل تكرارها.",
    },
    503: {
      eyebrow: "الخدمة غير متاحة",
      title: "هذه الخدمة غير متاحة مؤقتًا",
      body: "قد تكون الخدمة تحت ضغط كبير أو قيد الصيانة. لا توجد مشكلة في حسابك.",
      hint: "انتظر قليلًا ثم أعد المحاولة. تحقق من اكتمال الحفظ أو الدفع قبل الإرسال مرة أخرى.",
    },
    504: {
      eyebrow: "انتهت مهلة البوابة",
      title: "استغرقت إحدى الخدمات وقتًا طويلًا للاستجابة",
      body: "لم يتلق Gnet SMS ردًا في الوقت المحدد. قد يكون الطلب قد اكتمل رغم ذلك.",
      hint: "انتظر قليلًا ثم تحقق من النتيجة قبل تكرار الحفظ أو الدفع.",
    },
  },
};

export const esErrorPages: ErrorPagesLocale = {
  goHome: "Inicio",
  goBack: "Volver",
  signIn: "Iniciar sesión",
  tryAgain: "Reintentar",
  footerNote:
    "Si sigue ocurriendo, contacte al admin de la escuela o al soporte de Gnet SMS",
  notFound: {
    eyebrow: "Página no encontrada",
    title: "No encontramos esa página",
    body: "El enlace puede estar roto, desactualizado o mal escrito.",
    hint: "Revise la URL o use el menú / inicio para encontrar lo que necesita.",
  },
  forbidden: {
    eyebrow: "Acceso denegado",
    hintLock:
      "Ha iniciado sesión, pero esta área no está incluida en su rol o permisos.",
    hintAsk: "Pida a un admin escolar si cree que debería tener acceso.",
    role: {
      title: "No tiene acceso a esta área",
      body: "Su rol no puede abrir esta página.",
    },
    capability: {
      title: "Esta función no está habilitada para usted",
      body: "Un admin escolar puede ajustar Roles y acceso si la necesita.",
    },
    generic: {
      title: "Sin permiso",
      body: "Esta página está restringida para su cuenta.",
    },
  },
  serverError: {
    eyebrow: "Algo salió mal",
    hint: "Error temporal de la aplicación — no es un problema de contraseña.",
    hintReload:
      "Inténtelo de nuevo. Tras un despliegue, suele bastar con recargar.",
    generic: {
      title: "Error inesperado",
      body: "La app tuvo un problema al cargar esta pantalla. Sus datos no se modificaron a propósito.",
    },
    chunk: {
      title: "Actualización requerida",
      body: "Hay una versión más reciente de la app. Recargue para continuar.",
    },
  },
  offline: {
    eyebrow: "Aplicación inaccesible",
    title: "No podemos conectar con Gnet SMS",
    body: "No se pudo contactar con la aplicación. Puede que su dispositivo esté sin conexión o que el servicio no esté disponible temporalmente.",
    hint: "Revise el Wi-Fi o los datos móviles. Si otros sitios funcionan, el servicio Gnet SMS podría estar temporalmente indisponible.",
    hintRetry: "Esta página vuelve a comprobarlo automáticamente. También puede reintentar ahora.",
  },
  connection: {
    eyebrow: "Estado de la conexión",
    issueTitle: "No se cargó una parte de la aplicación",
    issueBody:
      "No se pudo cargar una página o recurso solicitado. Esto no significa por sí solo que su dispositivo esté sin conexión.",
    issueHint: "Puede deberse a un problema de red temporal o a un recurso actualizado recientemente.",
    issueHintRetry: "Reintente. Si otros sitios funcionan y esto continúa, contacte al admin escolar.",
  },
  http: {
    400: {
      eyebrow: "Solicitud incorrecta",
      title: "No pudimos procesar la solicitud",
      body: "La solicitud está incompleta o contiene información que el servidor no puede usar.",
      hint: "Vuelva atrás, revise la información e inténtelo de nuevo. Si abrió un enlace guardado, empiece desde el portal escolar.",
    },
    401: {
      eyebrow: "Inicio de sesión requerido",
      title: "Inicie sesión de nuevo",
      body: "Es posible que su sesión haya caducado o que deba iniciar sesión para abrir esta página.",
      hint: "Inicie sesión e inténtelo de nuevo. Los datos de su cuenta no se han eliminado.",
    },
    408: {
      eyebrow: "Tiempo de espera agotado",
      title: "La solicitud tardó demasiado",
      body: "El servidor no recibió la solicitud a tiempo, a menudo por una conexión lenta o interrumpida.",
      hint: "Revise su conexión y reintente. Si estaba guardando o pagando, compruebe primero si se completó.",
    },
    429: {
      eyebrow: "Demasiadas solicitudes",
      title: "Espere antes de volver a intentarlo",
      body: "Se alcanzó un límite temporal porque se enviaron demasiadas solicitudes en poco tiempo.",
      hint: "Espere un poco antes de reintentar. Actualizar repetidamente puede prolongar el límite.",
    },
    502: {
      eyebrow: "Error de puerta de enlace",
      title: "Un servicio devolvió una respuesta no válida",
      body: "Gnet SMS no pudo completar la solicitud porque un servicio conectado no respondió correctamente.",
      hint: "Inténtelo pronto. Si estaba guardando o pagando, compruebe si se completó antes de repetir la acción.",
    },
    503: {
      eyebrow: "Servicio no disponible",
      title: "Este servicio no está disponible temporalmente",
      body: "El servicio puede estar muy ocupado o en mantenimiento. No es un problema de su cuenta.",
      hint: "Espere un momento y reintente. Compruebe si se completó el guardado o pago antes de enviarlo otra vez.",
    },
    504: {
      eyebrow: "Tiempo de espera de puerta de enlace",
      title: "Un servicio tardó demasiado en responder",
      body: "Gnet SMS no recibió una respuesta a tiempo. Es posible que la solicitud sí se haya completado.",
      hint: "Espere un momento y compruebe el resultado antes de repetir un guardado o pago.",
    },
  },
};

export const deErrorPages: ErrorPagesLocale = {
  goHome: "Startseite",
  goBack: "Zurück",
  signIn: "Anmelden",
  tryAgain: "Erneut versuchen",
  footerNote:
    "Wenn das weiterhin passiert, wenden Sie sich an den Schul-Admin oder den Gnet-SMS-Support",
  notFound: {
    eyebrow: "Seite nicht gefunden",
    title: "Diese Seite gibt es nicht",
    body: "Der Link ist möglicherweise kaputt, veraltet oder falsch eingegeben.",
    hint: "Prüfen Sie die URL oder nutzen Sie Menü / Startseite.",
  },
  forbidden: {
    eyebrow: "Zugriff verweigert",
    hintLock:
      "Sie sind angemeldet, aber dieser Bereich gehört nicht zu Ihrer Rolle oder Berechtigung.",
    hintAsk: "Fragen Sie einen Schul-Admin, wenn Sie Zugriff erwarten.",
    role: {
      title: "Kein Zugriff auf diesen Bereich",
      body: "Ihre Rolle darf diese Seite nicht öffnen.",
    },
    capability: {
      title: "Diese Funktion ist für Sie nicht freigeschaltet",
      body: "Ein Schul-Admin kann Rollen & Zugriff anpassen, wenn Sie die Seite brauchen.",
    },
    generic: {
      title: "Keine Berechtigung",
      body: "Diese Seite ist für Ihr Konto eingeschränkt.",
    },
  },
  serverError: {
    eyebrow: "Etwas ist schiefgelaufen",
    hint: "Vorübergehender Anwendungsfehler — kein Passwortproblem.",
    hintReload:
      "Erneut versuchen. Nach einem Deploy hilft oft ein vollständiger Reload.",
    generic: {
      title: "Unerwarteter Fehler",
      body: "Die App hatte beim Laden dieses Bildschirms ein Problem. Ihre Daten wurden nicht absichtlich geändert.",
    },
    chunk: {
      title: "Update erforderlich",
      body: "Eine neuere Version der App ist verfügbar. Neu laden, um fortzufahren.",
    },
  },
  offline: {
    eyebrow: "App nicht erreichbar",
    title: "Gnet SMS ist nicht erreichbar",
    body: "Die App konnte nicht kontaktiert werden. Ihr Gerät ist möglicherweise offline oder der Dienst vorübergehend nicht verfügbar.",
    hint: "Prüfen Sie WLAN oder mobile Daten. Wenn andere Websites funktionieren, ist der Gnet-SMS-Dienst möglicherweise kurzzeitig nicht verfügbar.",
    hintRetry: "Diese Seite prüft automatisch erneut. Sie können es auch jetzt erneut versuchen.",
  },
  connection: {
    eyebrow: "Verbindungsstatus",
    issueTitle: "Ein Teil der App wurde nicht geladen",
    issueBody:
      "Eine angeforderte Seite oder Ressource konnte nicht geladen werden. Das bedeutet nicht automatisch, dass Ihr Gerät offline ist.",
    issueHint: "Ursache kann ein vorübergehendes Netzwerkproblem oder eine kürzlich aktualisierte App-Ressource sein.",
    issueHintRetry: "Versuchen Sie es erneut. Wenn andere Websites funktionieren und das Problem bleibt, wenden Sie sich an die Schuladministration.",
  },
  http: {
    400: {
      eyebrow: "Ungültige Anfrage",
      title: "Diese Anfrage konnte nicht verarbeitet werden",
      body: "Die Anfrage ist unvollständig oder enthält Informationen, die der Server nicht verwenden kann.",
      hint: "Gehen Sie zurück, prüfen Sie die Angaben und versuchen Sie es erneut. Öffnen Sie gespeicherte Links besser über das Schulportal.",
    },
    401: {
      eyebrow: "Anmeldung erforderlich",
      title: "Bitte melden Sie sich erneut an",
      body: "Ihre Sitzung ist möglicherweise abgelaufen oder Sie müssen sich anmelden, um diese Seite zu öffnen.",
      hint: "Melden Sie sich an und versuchen Sie es erneut. Ihre Kontodaten wurden nicht gelöscht.",
    },
    408: {
      eyebrow: "Zeitüberschreitung",
      title: "Die Anfrage hat zu lange gedauert",
      body: "Der Server hat die Anfrage nicht rechtzeitig erhalten, oft wegen einer langsamen oder unterbrochenen Verbindung.",
      hint: "Prüfen Sie Ihre Verbindung und versuchen Sie es erneut. Prüfen Sie bei Speichern oder Zahlungen zuerst, ob der Vorgang abgeschlossen wurde.",
    },
    429: {
      eyebrow: "Zu viele Anfragen",
      title: "Bitte warten Sie, bevor Sie es erneut versuchen",
      body: "Es wurde vorübergehend eine Grenze erreicht, weil in kurzer Zeit zu viele Anfragen gesendet wurden.",
      hint: "Warten Sie kurz. Wiederholtes Aktualisieren kann die Begrenzung verlängern.",
    },
    502: {
      eyebrow: "Gateway-Fehler",
      title: "Ein Dienst hat eine ungültige Antwort gesendet",
      body: "Gnet SMS konnte die Anfrage nicht abschließen, da ein verbundener Dienst nicht korrekt geantwortet hat.",
      hint: "Versuchen Sie es gleich erneut. Prüfen Sie bei Speichern oder Zahlungen erst, ob der Vorgang abgeschlossen wurde.",
    },
    503: {
      eyebrow: "Dienst nicht verfügbar",
      title: "Dieser Dienst ist vorübergehend nicht verfügbar",
      body: "Der Dienst ist möglicherweise stark ausgelastet oder wird gewartet. Ihr Konto ist nicht die Ursache.",
      hint: "Warten Sie kurz und versuchen Sie es erneut. Prüfen Sie vor dem erneuten Senden, ob Speichern oder Zahlung abgeschlossen wurde.",
    },
    504: {
      eyebrow: "Gateway-Zeitüberschreitung",
      title: "Ein Dienst hat zu lange gebraucht",
      body: "Gnet SMS hat nicht rechtzeitig geantwortet. Die Anfrage kann trotzdem abgeschlossen worden sein.",
      hint: "Warten Sie kurz und prüfen Sie das Ergebnis, bevor Sie Speichern oder Zahlung wiederholen.",
    },
  },
};

export const zhHansErrorPages: ErrorPagesLocale = {
  goHome: "返回首页",
  goBack: "返回",
  signIn: "登录",
  tryAgain: "重试",
  footerNote: "若持续出现，请联系学校管理员或 Gnet SMS 支持",
  notFound: {
    eyebrow: "页面未找到",
    title: "找不到该页面",
    body: "链接可能已失效、过期或输入有误。",
    hint: "请检查网址，或通过侧边栏/首页查找所需内容。",
  },
  forbidden: {
    eyebrow: "拒绝访问",
    hintLock: "您已登录，但此区域未包含在您的角色或权限中。",
    hintAsk: "若您认为应有权限，请联系学校管理员。",
    role: {
      title: "您无权访问此区域",
      body: "您的角色不允许打开此页面。",
    },
    capability: {
      title: "此功能未对您启用",
      body: "如需此页面，学校管理员可在「角色与权限」中调整。",
    },
    generic: {
      title: "没有权限",
      body: "此页面对您的账户受限。",
    },
  },
  serverError: {
    eyebrow: "出了点问题",
    hint: "这是临时应用错误，与密码无关。",
    hintReload: "请重试。若刚部署新版本，完整刷新通常可解决。",
    generic: {
      title: "意外错误",
      body: "加载此屏幕时出错。您的数据未被故意更改。",
    },
    chunk: {
      title: "需要更新",
      body: "有新版本可用。请刷新后继续。",
    },
  },
  offline: {
    eyebrow: "应用无法访问",
    title: "无法连接到 Gnet SMS",
    body: "无法联系应用。您的设备可能处于离线状态，也可能是服务暂时不可用。",
    hint: "请检查 Wi-Fi 或移动数据。如果其他网站可以访问，Gnet SMS 服务可能暂时不可用。",
    hintRetry: "此页面会自动重新检查，也可以立即重试。",
  },
  connection: {
    eyebrow: "连接状态",
    issueTitle: "应用的部分内容未能加载",
    issueBody:
      "请求的页面或资源未能加载。这本身并不表示您的设备处于离线状态。",
    issueHint: "可能是暂时的网络问题，或应用资源最近已更新。",
    issueHintRetry: "请重试。如果其他网站正常但问题仍在，请联系学校管理员。",
  },
  http: {
    400: {
      eyebrow: "请求错误",
      title: "无法处理此请求",
      body: "请求不完整，或包含服务器无法使用的信息。",
      hint: "返回并检查信息后重试。如果您打开的是已保存链接，请从学校门户进入。",
    },
    401: {
      eyebrow: "需要登录",
      title: "请重新登录",
      body: "您的会话可能已过期，或者需要先登录才能打开此页面。",
      hint: "登录后重试。您的账户数据没有被删除。",
    },
    408: {
      eyebrow: "请求超时",
      title: "请求耗时过长",
      body: "服务器未能及时收到请求，通常是连接缓慢或中断导致。",
      hint: "检查网络后重试。如果刚才在保存或付款，请先确认操作是否已完成。",
    },
    429: {
      eyebrow: "请求过于频繁",
      title: "请稍后再试",
      body: "短时间内请求过多，已触发临时限制。",
      hint: "请稍等片刻再试。反复刷新可能会延长限制时间。",
    },
    502: {
      eyebrow: "网关错误",
      title: "某项服务返回了无效响应",
      body: "由于连接的服务未能正确响应，Gnet SMS 无法完成此请求。",
      hint: "请稍后重试。如果刚才在保存或付款，请先确认是否已完成，再重复操作。",
    },
    503: {
      eyebrow: "服务不可用",
      title: "此服务暂时不可用",
      body: "服务可能负载过高或正在维护。这不是您的账户问题。",
      hint: "请稍等片刻再试。重新提交前，请确认保存或付款是否已完成。",
    },
    504: {
      eyebrow: "网关超时",
      title: "某项服务响应时间过长",
      body: "Gnet SMS 未能及时收到响应，但请求仍可能已完成。",
      hint: "请稍等并检查结果，再重复保存或付款操作。",
    },
  },
};

export const hiErrorPages: ErrorPagesLocale = {
  goHome: "होम",
  goBack: "वापस",
  signIn: "साइन इन",
  tryAgain: "फिर कोशिश करें",
  footerNote: "यदि समस्या बनी रहे, स्कूल एडमिन या Gnet SMS सपोर्ट से संपर्क करें",
  notFound: {
    eyebrow: "पेज नहीं मिला",
    title: "यह पेज नहीं मिला",
    body: "लिंक टूटा, पुराना या गलत टाइप किया हो सकता है।",
    hint: "URL जाँचें, या साइडबार / होम से आवश्यक पृष्ठ खोलें।",
  },
  forbidden: {
    eyebrow: "पहुँच अस्वीकृत",
    hintLock: "आप साइन इन हैं, पर यह क्षेत्र आपकी भूमिका या अनुमति में नहीं है।",
    hintAsk: "यदि आपको पहुँच मिलनी चाहिए, स्कूल एडमिन से पूछें।",
    role: {
      title: "आपको इस क्षेत्र की अनुमति नहीं है",
      body: "आपकी भूमिका इस पेज को खोलने की अनुमति नहीं देती।",
    },
    capability: {
      title: "यह सुविधा आपके लिए सक्षम नहीं है",
      body: "यदि ज़रूरत हो तो स्कूल एडमिन Roles & Access में समायोजित कर सकते हैं।",
    },
    generic: {
      title: "अनुमति नहीं है",
      body: "यह पेज आपके खाते के लिए प्रतिबंधित है।",
    },
  },
  serverError: {
    eyebrow: "कुछ गलत हो गया",
    hint: "यह अस्थायी ऐप त्रुटि है — पासवर्ड समस्या नहीं।",
    hintReload: "फिर कोशिश करें। नए डिप्लॉय के बाद पूरा रीलोड अक्सर ठीक करता है।",
    generic: {
      title: "अप्रत्याशित त्रुटि",
      body: "यह स्क्रीन लोड करते समय ऐप में समस्या आई। आपका डेटा जानबूझकर नहीं बदला गया।",
    },
    chunk: {
      title: "अपडेट आवश्यक",
      body: "ऐप का नया संस्करण उपलब्ध है। जारी रखने के लिए रीलोड करें।",
    },
  },
  offline: {
    eyebrow: "ऐप उपलब्ध नहीं है",
    title: "Gnet SMS से संपर्क नहीं हो सका",
    body: "ऐप तक पहुँचा नहीं जा सका। आपका डिवाइस ऑफ़लाइन हो सकता है या सेवा अस्थायी रूप से अनुपलब्ध हो सकती है।",
    hint: "Wi-Fi या मोबाइल डेटा जाँचें। यदि अन्य साइटें खुलती हैं, तो Gnet SMS सेवा कुछ समय के लिए अनुपलब्ध हो सकती है।",
    hintRetry: "यह पेज अपने आप फिर जाँचता है। आप अभी भी दोबारा कोशिश कर सकते हैं।",
  },
  connection: {
    eyebrow: "कनेक्शन स्थिति",
    issueTitle: "ऐप का कुछ हिस्सा लोड नहीं हुआ",
    issueBody:
      "माँगा गया पेज या संसाधन लोड नहीं हो सका। इसका अर्थ अपने आप यह नहीं है कि आपका डिवाइस ऑफ़लाइन है।",
    issueHint: "अस्थायी नेटवर्क समस्या या हाल ही में अपडेट किया गया ऐप संसाधन इसका कारण हो सकता है।",
    issueHintRetry: "फिर कोशिश करें। अन्य साइटें चलती हैं लेकिन यह समस्या बनी रहती है, तो स्कूल एडमिन से संपर्क करें।",
  },
  http: {
    400: {
      eyebrow: "गलत अनुरोध",
      title: "यह अनुरोध संसाधित नहीं हो सका",
      body: "अनुरोध अधूरा है या इसमें ऐसी जानकारी है जिसका सर्वर उपयोग नहीं कर सकता।",
      hint: "वापस जाकर जानकारी जाँचें और फिर कोशिश करें। सहेजे गए लिंक के बजाय स्कूल पोर्टल से शुरू करें।",
    },
    401: {
      eyebrow: "साइन इन आवश्यक",
      title: "कृपया फिर से साइन इन करें",
      body: "आपका सत्र समाप्त हो सकता है या यह पेज खोलने के लिए साइन इन करना आवश्यक है।",
      hint: "साइन इन करके फिर कोशिश करें। आपके खाते का डेटा हटाया नहीं गया है।",
    },
    408: {
      eyebrow: "अनुरोध का समय समाप्त",
      title: "अनुरोध में बहुत समय लगा",
      body: "धीमे या बाधित कनेक्शन के कारण सर्वर को अनुरोध समय पर नहीं मिला।",
      hint: "कनेक्शन जाँचकर फिर कोशिश करें। यदि आप सहेज या भुगतान कर रहे थे, तो पहले देखें कि वह पूरा हुआ या नहीं।",
    },
    429: {
      eyebrow: "बहुत अधिक अनुरोध",
      title: "फिर कोशिश करने से पहले प्रतीक्षा करें",
      body: "कम समय में बहुत अधिक अनुरोध होने के कारण अस्थायी सीमा लागू हुई है।",
      hint: "दोबारा कोशिश करने से पहले थोड़ा इंतज़ार करें। बार-बार रीफ़्रेश करने से सीमा बढ़ सकती है।",
    },
    502: {
      eyebrow: "गेटवे त्रुटि",
      title: "किसी सेवा ने अमान्य जवाब दिया",
      body: "कनेक्ट की गई सेवा से सही जवाब न मिलने के कारण Gnet SMS अनुरोध पूरा नहीं कर सका।",
      hint: "थोड़ी देर बाद कोशिश करें। सहेजने या भुगतान को दोहराने से पहले जाँचें कि वह पूरा हुआ या नहीं।",
    },
    503: {
      eyebrow: "सेवा उपलब्ध नहीं",
      title: "यह सेवा अस्थायी रूप से उपलब्ध नहीं है",
      body: "सेवा पर अधिक भार हो सकता है या रखरखाव चल रहा हो सकता है। यह आपके खाते की समस्या नहीं है।",
      hint: "थोड़ी देर प्रतीक्षा करके फिर कोशिश करें। दोबारा भेजने से पहले सहेजने या भुगतान की स्थिति जाँचें।",
    },
    504: {
      eyebrow: "गेटवे समय समाप्त",
      title: "सेवा को जवाब देने में बहुत समय लगा",
      body: "Gnet SMS को समय पर जवाब नहीं मिला। अनुरोध फिर भी पूरा हो सकता है।",
      hint: "थोड़ी देर प्रतीक्षा करें और सहेजने या भुगतान को दोहराने से पहले परिणाम जाँचें।",
    },
  },
};

// Localizations of the title, summary, first step and note in core/en-US.json.
// The caller checks source eligibility in HelpIndex before using an excerpt.
type Excerpt = [title:string,summary:string,step:string,note:string];
const excerpts:Record<string,{fr:Excerpt;es:Excerpt}>={
  'resource-monitor':{
    fr:['Lire les valeurs du moniteur de ressources',
      'Consultez l’activité du navigateur et des onglets à partir des mesures disponibles.',
      'Ouvrez le moniteur de ressources dans le menu ou saisissez memory dans Terminal OS.',
      'Les valeurs sont des échantillons. La mesure d’un processus partagé ne peut pas être attribuée intégralement à chaque onglet.'],
    es:['Interpretar los valores del monitor de recursos',
      'Consulta la actividad del navegador y de las pestañas con las mediciones disponibles.',
      'Abre el monitor de recursos desde el menú o escribe memory en Terminal OS.',
      'Los valores son muestras. La medición de un proceso compartido no puede atribuirse íntegramente a cada pestaña.']
  },
  'themes-motion':{
    fr:['Changer de thème ou rétablir une animation d’arrière-plan arrêtée',
      'Choisissez une palette, ajustez la taille de l’interface et vérifiez les réglages des animations.',
      'Dans Paramètres → Apparence, choisissez une palette intégrée ou le système adaptatif. Ce dernier permet de choisir les palettes claire et sombre. Le laboratoire de thèmes permet de modifier vos couleurs et de les prévisualiser.',
      'L’animation se met en pause lorsque l’accueil est masqué, lorsque les animations sont réduites ou en mode couleurs forcées. Utilisez Tab pour parcourir les commandes et Entrée ou Espace pour activer un bouton disponible.'],
    es:['Cambiar el tema o restaurar una animación de fondo detenida',
      'Elige una paleta, ajusta el tamaño de la interfaz y revisa la configuración de movimiento.',
      'En Configuración → Apariencia, elige una paleta integrada o el sistema adaptativo. Este permite elegir las paletas clara y oscura. El laboratorio de temas permite editar y previsualizar tus propios colores.',
      'La animación se pausa cuando Inicio está oculto, al reducir el movimiento y en el modo de colores forzados. Usa Tab para recorrer los controles e Intro o Espacio para activar un botón disponible.']
  },
  'display-language':{
    fr:['Changer la langue d’affichage du navigateur',
      'Réglez la langue de l’interface indépendamment de celles de l’IA et de la traduction.',
      'Ouvrez Paramètres → Gestionnaire de langues. Dans « Langue d’affichage du navigateur », choisissez une langue vérifiée.',
      'L’interface du navigateur se met à jour après la sélection. Le centre d’aide propose des articles complets en anglais, en turc et en suédois. Les autres langues d’interface affichent les articles en anglais.'],
    es:['Cambiar el idioma de visualización del navegador',
      'Configura el idioma de la interfaz independientemente de los idiomas de la IA y de la traducción.',
      'Abre Configuración → Gestor de idiomas. En «Idioma de visualización del navegador», elige un idioma verificado.',
      'La interfaz se actualiza tras la selección. El centro de ayuda ofrece artículos completos en inglés, turco y sueco. En los demás idiomas de la interfaz, los artículos se muestran en inglés.']
  },
  'site-privacy':{
    fr:['Vérifier le bouclier de confidentialité et les autorisations des sites',
      'Gérez le filtrage et vérifiez les autorisations dans le profil de navigation actuel.',
      'Ouvrez le bouclier de confidentialité et vérifiez le filtre réseau et les exceptions de sites. Ajoutez une exception uniquement pour le site que vous souhaitez autoriser.',
      'Les données du navigateur et l’inférence locale de l’IA sont gérées sur l’appareil. Les sites, votre moteur de recherche habituel et les services de recherche que vous autorisez reçoivent les requêtes que vous leur adressez.'],
    es:['Revisar el escudo de privacidad y los permisos de los sitios',
      'Controla el filtrado y revisa los permisos del perfil de navegación actual.',
      'Abre el escudo de privacidad y revisa el filtro de red y las excepciones de sitios. Añade una excepción solo para el sitio que quieras permitir.',
      'Los registros del navegador y la inferencia local de IA se gestionan en el dispositivo. Los sitios web, tu proveedor de búsqueda habitual y los servicios de investigación que autorices reciben las solicitudes que les envíes.']
  },
  'workspaces-private':{
    fr:['Utiliser les espaces de travail et les fenêtres privées',
      'Changez d’ensemble d’onglets, séparez les connexions aux sites ou démarrez une session privée en mémoire.',
      'Ouvrez les espaces de travail et sélectionnez un espace existant pour y accéder.',
      'Fermer une fenêtre privée met fin à sa session de navigation en mémoire et efface sa liste de téléchargements. Les fichiers enregistrés restent sur le disque. L’IA, la gestion des langues et l’installation d’extensions sont limitées dans les fenêtres privées.'],
    es:['Usar espacios de trabajo y ventanas privadas',
      'Cambia de conjunto de pestañas, separa los inicios de sesión en sitios web o inicia una sesión privada en memoria.',
      'Abre Espacios de trabajo y selecciona uno existente para cambiar a él.',
      'Al cerrar una ventana privada, termina su sesión de navegación en memoria y se borra su lista de descargas. Los archivos guardados permanecen en el disco. Las ventanas privadas limitan la IA, la gestión de idiomas y la instalación de extensiones.']
  },
  'model-hub':{
    fr:['Configurer Sapifortis Bilgeulak',
      'Choisissez les langues de saisie et de réponse pour les commandes locales et l’aide.',
      'Dans une fenêtre normale, ouvrez Paramètres → IA et intégrations et activez Sapifortis Bilgeulak.',
      'Si le Nano LLM est indisponible, la version pilote reconnaît des formulations de commandes prédéfinies et propose une aide locale. Les commandes manuelles et le centre d’aide restent accessibles lorsque vous désactivez l’assistant.'],
    es:['Configurar Sapifortis Bilgeulak',
      'Elige los idiomas de entrada y respuesta para los comandos locales y la ayuda.',
      'En una ventana normal, abre Configuración → IA e integraciones y activa Sapifortis Bilgeulak.',
      'Si el Nano LLM no está disponible, la versión piloto reconoce patrones de comandos predefinidos y ofrece ayuda local. Los controles manuales y el centro de ayuda siguen disponibles al desactivar el asistente.']
  },
  'ai-web-search':{
    fr:['Trouver des sources par une recherche manuelle',
      'Choisissez un moteur de recherche et consultez les résultats dans le panneau de recherche.',
      'Dans une fenêtre normale, ouvrez la recherche de sources. Vérifiez l’accès à Internet et le moteur sélectionné.',
      'Une recherche en ligne envoie votre requête au fournisseur. Vous pouvez effectuer des recherches manuelles même si Sapifortis Bilgeulak est désactivé.'],
    es:['Encontrar fuentes con la búsqueda manual',
      'Elige un proveedor de búsqueda y revisa los resultados en el panel de investigación.',
      'En una ventana normal, abre la búsqueda de fuentes. Comprueba el acceso a Internet y el proveedor seleccionado.',
      'Las búsquedas en línea envían tu consulta al proveedor. Puedes buscar manualmente aunque Sapifortis Bilgeulak esté desactivado.']
  },
  'download-center':{
    fr:['Retrouver, suspendre ou ouvrir un téléchargement',
      'Consultez la progression et utilisez les commandes disponibles pour le fichier.',
      'Lancez un téléchargement depuis une page et choisissez sa destination à l’ouverture de la boîte de dialogue « Enregistrer sous ».',
      'Un transfert annulé ou interrompu peut laisser un fichier partiel. Effacer l’historique des téléchargements supprime les entrées de la liste. Les téléchargements en fenêtre privée sont aussi enregistrés sur le disque.'],
    es:['Buscar, pausar o abrir una descarga',
      'Consulta el progreso y usa los controles disponibles para el archivo.',
      'Inicia una descarga desde una página y elige su destino cuando se abra el cuadro de diálogo «Guardar como».',
      'Una transferencia cancelada o interrumpida puede dejar un archivo parcial. Borrar el historial de descargas elimina las entradas de la lista. Las descargas de ventanas privadas también se guardan en el disco.']
  },
  'download-engine':{
    fr:['Vérifier SADE, le mode de secours et les limites de débit',
      'Consultez le mode de transfert et réglez les limites pour les nouveaux téléchargements.',
      'Ouvrez Paramètres → Connexions et téléchargements et vérifiez le moteur de téléchargement.',
      'Un transfert segmenté SADE peut afficher les requêtes actives et la progression des segments. Le mode affiché concerne ce transfert.'],
    es:['Comprobar SADE, el método alternativo y los límites de velocidad',
      'Consulta el modo de transferencia y configura los límites para las nuevas descargas.',
      'Abre Configuración → Conexiones y descargas y comprueba el motor de descargas.',
      'Una transferencia segmentada de SADE puede mostrar las solicitudes activas y el progreso de los segmentos. El modo indicado corresponde a esa transferencia.']
  },
  'tab-management':{
    fr:['Ouvrir, restaurer et organiser les onglets',
      'Gérez les pages ouvertes dans la barre ou le panneau des onglets.',
      'Utilisez Ctrl+T pour ouvrir un onglet, Ctrl+W pour le fermer et Ctrl+Maj+T pour rouvrir un onglet récemment fermé.',
      'Les groupes permettent de nommer des ensembles d’onglets liés. Utilisez les espaces de travail pour disposer d’un ensemble d’onglets distinct.'],
    es:['Abrir, restaurar y organizar pestañas',
      'Usa la barra o el panel de pestañas para gestionar las páginas abiertas.',
      'Pulsa Ctrl+T para abrir una pestaña, Ctrl+W para cerrarla y Ctrl+Mayús+T para volver a abrir una pestaña cerrada recientemente.',
      'Los grupos permiten etiquetar pestañas relacionadas. Usa los espacios de trabajo si quieres un conjunto de pestañas independiente.']
  },
  'bookmarks-history':{
    fr:['Organiser les favoris et transférer les données de navigation',
      'Enregistrez des pages dans des dossiers et vérifiez le transfert avant de le confirmer.',
      'Sur une page, appuyez sur Ctrl+D, puis ouvrez les favoris pour la retrouver et la ranger dans un dossier.',
      'Vous pouvez exporter les favoris au format HTML. Sapifortis exporte l’historique du profil actuel au format JSON. Les sources de profils prises en charge pour un transfert direct incluent Chrome, Edge et Brave.'],
    es:['Organizar marcadores y transferir datos de navegación',
      'Guarda páginas en carpetas y revisa la transferencia antes de confirmarla.',
      'En una página, pulsa Ctrl+D y abre Marcadores para encontrarla y organizarla en una carpeta.',
      'Puedes exportar los marcadores en formato HTML. Sapifortis exporta el historial del perfil actual en formato JSON. Entre las fuentes de perfiles compatibles con la transferencia directa se incluyen Chrome, Edge y Brave.']
  },
  'download-recovery':{
    fr:['Reprendre un téléchargement interrompu',
      'Vérifiez si le transfert peut reprendre en toute sécurité après une interruption.',
      'Si le bouton « Reprendre » est disponible, cliquez dessus et vérifiez que le nombre d’octets augmente. Sinon, revenez à la page d’origine et relancez le téléchargement.',
      'Après un redémarrage, les transferts ordinaires peuvent de nouveau apparaître comme interrompus. La reprise dépend de la version du logiciel, du mode de transfert, du serveur et de la validation du fichier.'],
    es:['Reanudar una descarga interrumpida',
      'Comprueba si es seguro reanudar la transferencia tras una interrupción.',
      'Si el botón «Reanudar» está disponible, púlsalo y comprueba que aumenta el número de bytes. De lo contrario, vuelve a la página original e inicia la descarga de nuevo.',
      'Tras un reinicio, las transferencias normales pueden volver a aparecer como interrumpidas. La reanudación depende de la versión del programa, del modo de transferencia, del servidor y de la validación del archivo.']
  },
  'model-no-answer':{
    fr:['Résoudre les problèmes de Sapifortis Bilgeulak',
      'Vérifiez l’état de l’assistant et les deux sens de traduction.',
      'Dans une fenêtre normale, ouvrez Paramètres → IA et intégrations. Vérifiez que Sapifortis Bilgeulak est activé et consultez son état.',
      'Si l’assistant ne peut pas vérifier une réponse, consultez directement le centre d’aide. En cas de doute sur le résultat, vérifiez-le avant de répéter une action.'],
    es:['Solucionar problemas de Sapifortis Bilgeulak',
      'Comprueba el estado del asistente y ambos sentidos de traducción.',
      'En una ventana normal, abre Configuración → IA e integraciones. Comprueba si Sapifortis Bilgeulak está activado y consulta su estado.',
      'Si el asistente no puede verificar una respuesta, busca directamente en el centro de ayuda. Si dudas del resultado, compruébalo antes de repetir una acción.']
  },
  'offline-translation':{
    fr:['Traduire du texte ou un extrait de page hors ligne',
      'Utilisez les paires de langues Bergamot installées sur l’appareil.',
      'Sur la page d’accueil, ouvrez le traducteur hors ligne. Choisissez les langues source et cible, saisissez jusqu’à 1 000 caractères et sélectionnez « Traduire ».',
      'Une fois les paires installées, la traduction s’effectue sur l’appareil. L’outil de traduction de pages traduit un extrait lisible et peut signaler que celui-ci a été raccourci.'],
    es:['Traducir texto o un fragmento de una página sin conexión',
      'Usa los pares de idiomas de Bergamot instalados en el dispositivo.',
      'En Inicio, abre el traductor sin conexión. Elige los idiomas de origen y destino, introduce hasta 1000 caracteres y selecciona «Traducir».',
      'Una vez instalados los pares, la traducción se realiza en el dispositivo. La herramienta de traducción de páginas traduce un fragmento legible y puede indicar si se ha acortado.']
  },
};

export function localizedHelp(id:string,language:string):{title:string;text:string}|undefined {
  if(language!=='fr'&&language!=='es')return;
  const excerpt=excerpts[id]?.[language];
  if(!excerpt)return;
  const [title,...paragraphs]=excerpt;
  return {title,text:paragraphs.join('\n\n')};
}

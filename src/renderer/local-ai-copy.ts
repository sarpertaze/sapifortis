const locales = ["tr", "sv", "de", "fr", "es", "pt-BR", "ru", "ar", "zh-CN"];
const chat: Record<string, string[]> = {
  "Check hardware": ["Donanımı kontrol et","Kontrollera maskinvaran","Hardware prüfen","Vérifier le matériel","Comprobar hardware","Verificar hardware","Проверить оборудование","فحص الأجهزة","检查硬件"],
  "Manage models": ["Modelleri yönet","Hantera modeller","Modelle verwalten","Gérer les modèles","Gestionar modelos","Gerenciar modelos","Управление моделями","إدارة النماذج","管理模型"],
  "Add text file": ["Metin dosyası ekle","Lägg till textfil","Textdatei hinzufügen","Ajouter un fichier texte","Añadir archivo de texto","Adicionar arquivo de texto","Добавить текстовый файл","إضافة ملف نصي","添加文本文件"],
  "Chat history": ["Sohbet geçmişi","Chatthistorik","Chatverlauf","Historique des discussions","Historial de chats","Histórico de conversas","История чатов","سجل المحادثات","聊天记录"],
  "Temporary chat": ["Geçici sohbet","Tillfällig chatt","Temporärer Chat","Discussion temporaire","Chat temporal","Conversa temporária","Временный чат","محادثة مؤقتة","临时聊天"],
  "Delete chat": ["Sohbeti sil","Ta bort chatt","Chat löschen","Supprimer la discussion","Eliminar chat","Excluir conversa","Удалить чат","حذف المحادثة","删除聊天"],
  "Delete this chat?": ["Bu sohbet silinsin mi?","Ta bort den här chatten?","Diesen Chat löschen?","Supprimer cette discussion ?","¿Eliminar este chat?","Excluir esta conversa?","Удалить этот чат?","هل تريد حذف هذه المحادثة؟","删除此聊天？"],
  "Export chat": ["Sohbeti dışa aktar","Exportera chatt","Chat exportieren","Exporter la discussion","Exportar chat","Exportar conversa","Экспортировать чат","تصدير المحادثة","导出聊天"],
  "No saved chats": ["Kayıtlı sohbet yok","Inga sparade chattar","Keine gespeicherten Chats","Aucune discussion enregistrée","No hay chats guardados","Nenhuma conversa salva","Нет сохранённых чатов","لا توجد محادثات محفوظة","没有已保存的聊天"],
  "No response": ["Yanıt alınamadı","Inget svar","Keine Antwort","Aucune réponse","Sin respuesta","Sem resposta","Нет ответа","لا توجد استجابة","无响应"],
  "Regenerate": ["Tekrar yanıtla","Skapa nytt svar","Neu generieren","Régénérer","Volver a generar","Gerar novamente","Повторить ответ","إعادة إنشاء الرد","重新生成"],
  "Shorten the text to 4,000 characters.": ["Metni en fazla 4.000 karaktere kısaltın.","Korta ned texten till högst 4 000 tecken.","Kürzen Sie den Text auf höchstens 4.000 Zeichen.","Limitez le texte à 4 000 caractères.","Acorta el texto a 4000 caracteres.","Reduza o texto para 4.000 caracteres.","Сократите текст до 4000 символов.","اختصر النص إلى ٤٠٠٠ حرف كحد أقصى.","请将文本缩短至 4,000 个字符以内。"],
  "The chat is full. Start a new chat.": ["Sohbet sınırına ulaştınız. Yeni bir sohbet başlatın.","Chatten är full. Starta en ny chatt.","Der Chat ist voll. Starten Sie einen neuen Chat.","Cette discussion est pleine. Démarrez-en une autre.","El chat está lleno. Inicia otro chat.","A conversa está cheia. Inicie outra.","Чат заполнен. Начните новый чат.","المحادثة ممتلئة. ابدأ محادثة جديدة.","聊天已满，请开始新聊天。"],
  "This file is too large.": ["Bu dosya çok büyük.","Filen är för stor.","Diese Datei ist zu groß.","Ce fichier est trop volumineux.","Este archivo es demasiado grande.","Este arquivo é muito grande.","Этот файл слишком большой.","هذا الملف كبير جدًا.","文件太大。"],
  "You": ["Siz","Du","Sie","Vous","Tú","Você","Вы","أنت","你"],
  "Use a regular window.": ["Normal bir pencere kullanın.","Använd ett vanligt fönster.","Verwenden Sie ein normales Fenster.","Utilisez une fenêtre normale.","Usa una ventana normal.","Use uma janela normal.","Откройте обычное окно.","استخدم نافذة عادية.","请使用普通窗口。"],
  "Copy": ["Kopyala","Kopiera"],
};
const optional: Record<string, string[]> = {
  "Copied": ["Kopiert","Copié","Copiado","Copiado","Скопировано","تم النسخ","已复制"],
  "Ask Before Switching": ["Vor dem Wechsel fragen","Demander avant de changer","Preguntar antes de cambiar","Perguntar antes de alternar","Спрашивать перед сменой","السؤال قبل التبديل","切换前询问"],
  "Choose PNG": ["PNG auswählen","Choisir un PNG","Elegir PNG","Selecionar PNG","Выбрать PNG","اختيار ملف PNG","选择 PNG"],
  "Enable AI": ["KI aktivieren","Activer l’IA","Activar IA","Ativar IA","Включить ИИ","تفعيل الذكاء الاصطناعي","启用 AI"],
  "Generating…": ["Antwort wird erstellt…","Génération…","Generando…","Gerando…","Генерация…","جارٍ الإنشاء…","正在生成…"],
  "Remove image": ["Bild entfernen","Retirer l’image","Quitar imagen","Remover imagem","Убрать изображение","إزالة الصورة","移除图片"],
  "Send": ["Senden","Envoyer","Enviar","Enviar","Отправить","إرسال","发送"],
};

export const localAiCopy: Record<string, Record<string, string>> = Object.fromEntries(
  locales.map((locale, index) => [locale, Object.fromEntries([
    ...Object.entries(chat).filter(([, row]) => row[index]).map(([key, row]) => [key, row[index]]),
    ...Object.entries(optional).filter(() => index >= 2).map(([key, row]) => [key, row[index - 2]]),
  ])]),
);

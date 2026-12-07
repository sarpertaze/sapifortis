const english = {
  switchModel: 'Switch the local model for this request?',
  termsQuestion: 'Do you accept the model terms and want to download it?',
  continue: 'Continue',
  selected: 'Used your selected model.',
  locked: 'Used your locked model.',
  task: 'Used an installed model suitable for this task.',
  fallback: 'Used an eligible installed model because your preferred model was unavailable for this task.',
  'selection-required': 'Choose a model for this request.',
  'locked-model-unavailable': 'Your locked model is unavailable or unsuitable for this request.',
  thinkingBudget: 'The Thinking budget ended before the model produced a final answer.',
  thinkingUnavailable: 'Thinking requires Pro AI and a local text-only assistant request.',
  timeout: 'The local AI request reached its time limit.',
  lowMemory: 'There is too little available memory for the selected model and context.',
  invalidImage: 'Choose one valid PNG image up to 2 MiB and 1024 × 1024 pixels.',
  invalidProjector: 'Choose the exact Pro F16 image projector shown in the link. The file must match the published SHA-256.',
  imageSelectionExpired: 'Choose the image again to continue with Pro Fast.',
};

const turkish: typeof english = {
  switchModel: 'Bu istek için yerel model değiştirilsin mi?',
  termsQuestion: 'Model koşullarını kabul edip modeli indirmek istiyor musunuz?',
  continue: 'Devam et',
  selected: 'Seçtiğiniz model kullanıldı.',
  locked: 'Sabit seçtiğiniz model kullanıldı.',
  task: 'Bu göreve uygun kurulu bir model kullanıldı.',
  fallback: 'Tercih ettiğiniz model bu görev için kullanılamadığı için uygun bir kurulu model seçildi.',
  'selection-required': 'Bu istek için bir model seçin.',
  'locked-model-unavailable': 'Sabit seçtiğiniz model bu istek için kullanılamıyor veya uygun değil.',
  thinkingBudget: 'Model son yanıtı üretmeden Düşünme süresi doldu.',
  thinkingUnavailable: 'Düşünme modu, Pro AI ile cihazda çalışan bir metin isteği gerektirir.',
  timeout: 'Yerel yapay zekâ isteğinin süresi doldu.',
  lowMemory: 'Seçilen model ve bağlam için kullanılabilir bellek yetersiz.',
  invalidImage: 'Boyutu en fazla 2 MiB ve 1024 × 1024 piksel olan geçerli bir PNG görseli seçin.',
  invalidProjector: 'Bağlantıda gösterilen Pro F16 görüntü dosyasını seçin. Dosya yayımlanan SHA-256 değeriyle eşleşmeli.',
  imageSelectionExpired: 'Pro Hızlı ile devam etmek için görseli yeniden seçin.',
};

const swedish: typeof english = {
  switchModel: 'Vill du byta lokal modell för den här begäran?',
  termsQuestion: 'Godkänner du modellens villkor och vill ladda ned den?',
  continue: 'Fortsätt',
  selected: 'Din valda modell användes.',
  locked: 'Din låsta modell användes.',
  task: 'En installerad modell som passar uppgiften användes.',
  fallback: 'En lämplig installerad modell användes eftersom din föredragna modell inte var tillgänglig för uppgiften.',
  'selection-required': 'Välj en modell för den här begäran.',
  'locked-model-unavailable': 'Den låsta modellen är inte tillgänglig eller passar inte den här begäran.',
  thinkingBudget: 'Tankebudgeten tog slut innan modellen gav ett slutligt svar.',
  thinkingUnavailable: 'Tankeläget kräver Pro AI och en lokal textfråga till assistenten.',
  timeout: 'Den lokala AI-begäran nådde sin tidsgräns.',
  lowMemory: 'Det finns för lite tillgängligt minne för den valda modellen och kontexten.',
  invalidImage: 'Välj en giltig PNG-bild på högst 2 MiB och 1024 × 1024 pixlar.',
  invalidProjector: 'Välj exakt den Pro F16-bildprojektor som länken visar. Filen måste matcha publicerad SHA-256.',
  imageSelectionExpired: 'Välj bilden igen för att fortsätta med Pro i snabbt läge.',
};

export function aiRuntimeMessages(locale: string, dictionary?: Record<string, string>): typeof english {
  const core = locale === 'tr' ? turkish : locale === 'sv' ? swedish : english;
  if (!dictionary) return core;
  const localized = { ...core };
  for (const key of Object.keys(english) as Array<keyof typeof english>) {
    if (Object.hasOwn(dictionary, english[key])) localized[key] = dictionary[english[key]];
  }
  return localized;
}

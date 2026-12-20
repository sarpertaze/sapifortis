// The native menu and the address bar display the same page zoom commands.
const labels: Record<string, { title: string; in: string; out: string; reset: string }> = {
  'en-US': { title: 'Site zoom', in: 'Zoom in', out: 'Zoom out', reset: 'Reset zoom' },
  tr: { title: 'Site yakınlaştırması', in: 'Yakınlaştır', out: 'Uzaklaştır', reset: 'Yakınlaştırmayı sıfırla' },
  sv: { title: 'Sidzoom', in: 'Zooma in', out: 'Zooma ut', reset: 'Återställ zoom' },
  de: { title: 'Website-Zoom', in: 'Vergrößern', out: 'Verkleinern', reset: 'Zoom zurücksetzen' },
  fr: { title: 'Zoom du site', in: 'Agrandir le zoom', out: 'Réduire le zoom', reset: 'Réinitialiser le zoom' },
  es: { title: 'Zoom del sitio', in: 'Acercar', out: 'Alejar', reset: 'Restablecer el zoom' },
  'pt-BR': { title: 'Zoom do site', in: 'Aumentar o zoom', out: 'Diminuir o zoom', reset: 'Redefinir o zoom' },
  ru: { title: 'Масштаб сайта', in: 'Увеличить масштаб', out: 'Уменьшить масштаб', reset: 'Сбросить масштаб' },
  ar: { title: 'تكبير الموقع', in: 'تكبير', out: 'تصغير', reset: 'إعادة ضبط التكبير' },
  'zh-CN': { title: '网站缩放', in: '放大', out: '缩小', reset: '重置缩放' },
};
export function pageZoomLabels(locale: string) {
  return Object.hasOwn(labels, locale) ? labels[locale] : labels['en-US'];
}

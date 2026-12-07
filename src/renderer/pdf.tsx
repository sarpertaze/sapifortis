import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { AnnotationMode, getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PdfDocument } from '../shared/contracts';
import { useI18n } from './i18n';
import { Button, type Dispatch } from './ui';
import { IconButton } from './visuals';

GlobalWorkerOptions.workerSrc = workerUrl;

export default function PdfViewer({ value, dispatch }: { value: PdfDocument; dispatch: Dispatch }) {
  const { t, language } = useI18n();
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [scale, setScale] = useState(1.15);
  const [displayScale, setDisplayScale] = useState(1);
  const [loadError, setLoadError] = useState<'password' | 'invalid' | null>(null);
  const [drawError, setDrawError] = useState(false);
  const [query, setQuery] = useState('');
  const [findState, setFindState] = useState<'busy' | 'found' | 'empty' | 'error' | null>(null);
  const findId = useRef(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const textLayer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDocument(null);
    setPage(1);
    setPageInput('1');
    setLoadError(null);
    setFindState(null);
    let active = true;
    const loading = getDocument({
      data: value.bytes.slice(), useWasm: false,
      enableXfa: false, isImageDecoderSupported: false,
      stopAtErrors: true, maxImageSize: 16777216,
    });
    loading.promise.then((loaded) => { if (active) setDocument(loaded); }, (error: unknown) => {
      if (active) setLoadError(error instanceof Error && error.name === 'PasswordException' ? 'password' : 'invalid');
    });
    return () => { active = false; ++findId.current; void loading.destroy().catch(() => undefined); };
  }, [value]);

  useEffect(() => {
    if (!document) return;
    const target = canvas.current;
    const textTarget = textLayer.current;
    if (!target || !textTarget) return;
    const ctx = target.getContext('2d');
    if (!ctx) return;
    let active = true;
    let drawing: { cancel(): void } | undefined;
    let text: TextLayer | undefined;
    setDrawError(false);

    async function draw() {
      const pdfPage = await document!.getPage(page);
      if (!active) return;
      const natural = pdfPage.getViewport({ scale: 1 });
      const safeScale = Math.min(scale, 2300 / Math.max(natural.width, natural.height));
      const viewport = pdfPage.getViewport({ scale: safeScale });
      const deviceScale = Math.min(window.devicePixelRatio, 1.5);
      setDisplayScale(safeScale);
      target!.width = Math.max(1, Math.floor(viewport.width * deviceScale));
      target!.height = Math.max(1, Math.floor(viewport.height * deviceScale));
      target!.style.width = `${Math.floor(viewport.width)}px`;
      target!.style.height = `${Math.floor(viewport.height)}px`;
      textTarget!.replaceChildren();
      const renderTask = pdfPage.render({ canvas: target, canvasContext: ctx!, viewport, annotationMode: AnnotationMode.DISABLE, transform: [deviceScale, 0, 0, deviceScale, 0, 0] });
      drawing = renderTask;
      await renderTask.promise;
      if (!active) return;
      text = new TextLayer({ textContentSource: pdfPage.streamTextContent(), container: textTarget!, viewport });
      await text.render();
    }

    void draw().catch(() => { if (active) setDrawError(true); });
    return () => {
      active = false;
      drawing?.cancel();
      text?.cancel();
      textTarget.replaceChildren();
      target.width = 0;
      target.height = 0;
    };
  }, [document, page, scale]);

  function goTo(target: number) {
    const next = Math.max(1, Math.min(document?.numPages ?? 1, Math.floor(target) || 1));
    setPage(next);
    setPageInput(String(next));
  }

  async function find(event: FormEvent) {
    event.preventDefault();
    if (!document || !query.trim()) return;
    const id = ++findId.current;
    const needle = query.trim().toLocaleLowerCase(language);
    setFindState('busy');
    try {
      for (let offset = 1; offset <= document.numPages && findId.current === id; ++offset) {
        const index = (page + offset - 1) % document.numPages + 1;
        const content = await (await document.getPage(index)).getTextContent();
        if (findId.current !== id) return;
        if (content.items.flatMap((item) => 'str' in item ? [item.str] : []).join(' ').toLocaleLowerCase(language).includes(needle)) {
          goTo(index);
          setFindState('found');
          return;
        }
      }
      if (findId.current === id) setFindState('empty');
    } catch { if (findId.current === id) setFindState('error'); }
  }

  if (loadError) return <p role="alert" className="empty">{t(loadError === 'password' ? 'This PDF is password-protected.' : 'This PDF could not be opened.')}</p>;
  if (!document) return <p role="status">{t('Opening PDF…')}</p>;
  const selectionStyle = { '--total-scale-factor': displayScale } as CSSProperties;
  return <section className="pdf-viewer stack" aria-label={t('PDF viewer')}>
    <h2>{value.name}</h2>
    <div className="button-row pdf-nav">
      <IconButton icon="back" label="Previous PDF page" disabled={page <= 1} onClick={() => goTo(page - 1)} />
      <form className="row" onSubmit={(event) => { event.preventDefault(); goTo(Number(pageInput)); }}>
        <input className="field pdf-page-number" type="number" min={1} max={document.numPages} value={pageInput} aria-label={t('PDF page number')} onChange={(event) => setPageInput(event.target.value)} onBlur={() => goTo(Number(pageInput))} />
        <span>{t('of {pages}', { pages: document.numPages })}</span>
      </form>
      <IconButton icon="forward" label="Next PDF page" disabled={page === document.numPages} onClick={() => goTo(page + 1)} />
      <IconButton icon="minus" label="Zoom out PDF" disabled={scale <= .45} onClick={() => setScale(Math.max(.45, scale - .15))} />
      <span>{Math.round(displayScale * 100)}%</span>
      <IconButton icon="plus" label="Zoom in PDF" disabled={scale >= 2.35} onClick={() => setScale(Math.min(2.35, scale + .15))} />
      <Button icon="download" onClick={() => void dispatch({ type: 'pdf:save' })}>{t('Save PDF copy')}</Button>
      <Button onClick={() => window.print()}>{t('Print current page')}</Button>
    </div>
    <form className="form-row" onSubmit={find}><label>{t('Find text in PDF')}<input value={query} maxLength={120} onChange={(event) => { ++findId.current; setQuery(event.target.value); setFindState(null); }} /></label><Button icon="search" type="submit" disabled={!query.trim() || findState === 'busy'}>{t('Find next')}</Button></form>
    {findState && <p role="status" className="muted">{findState === 'found' ? t('Text found on page {page}', { page }) : t({ busy: 'Searching PDF…', empty: 'No matching text in this PDF.', error: 'PDF search failed.' }[findState])}</p>}
    {drawError && <p role="alert" className="warning-text">{t('Part of this PDF page could not be rendered.')}</p>}
    <div className="pdf-frame"><div className="pdf-page" style={selectionStyle}><canvas ref={canvas} aria-label={t('PDF page {page}', { page })} /><div className="textLayer" ref={textLayer} /></div></div>
  </section>;
}

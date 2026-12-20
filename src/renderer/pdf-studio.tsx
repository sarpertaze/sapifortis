import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { PDF_EDIT_LIMIT } from '../shared/pdf';
import { confirmAction, confirmationOpen } from './app-confirm';
import { openRanges, closePdf, readBytes, saveBlocks } from './pdf-ranges';
import { GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import fontUrl from 'dejavu-fonts-ttf/ttf/DejaVuSans.ttf?url';
import { call, type PdfContent } from './api';
import { localizedSearch } from './logic';
import { ErrorLine, errorText, useLocale } from './ui';
import { change, fitText, originalOrder, rotate, sheets, startEdition, step, type Mark, type Sheet, type WriteRequest } from './pdf-model';
import { prepareContext } from './local-context';
import { Paper, PageRail, type Tool } from './pdf-view';
import { PdfButton, PdfIcon } from './pdf-tools';
import './pdf-studio.css';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
const tools = { select: 'Select', text: 'Text', highlight: 'Highlight', ink: 'Pen', box: 'Rectangle', arrow: 'Arrow' };
const hints = {
  select: 'Select a mark to move, edit or delete it.',
  text: 'Type a line, then click the page to place it.',
  ink: 'Drag to draw on the page.',
  highlight: 'Drag across the area to highlight.',
  box: 'Drag to outline an area.',
  arrow: 'Drag from the tail to the tip.',
};
const palette = ['#181e33', '#2159ce', '#da3549', '#108366', '#9040bc', '#ffcf26'];
const zooms = [25, 50, 75, 100, 125, 150, 175, 200, 250, 300];
type Source = PdfContent & { pdf: PDFDocumentProxy; readOnly: boolean; form: boolean; dispose: () => void };
export type PdfActions = { canClose: () => Promise<boolean>; find: () => void };

async function loadFile(selected: PdfContent, onError: (message: string) => void): Promise<Source> {
  const task = openRanges(selected, error => onError(errorText(error)));
  const dispose = () => {
    closePdf(selected.id);
    void task.destroy().catch(() => {});
  };
  try {
    const pdf = await task.promise;
    const { info } = await pdf.getMetadata() as { info: Record<string, unknown> };
    const readOnly = selected.size > PDF_EDIT_LIMIT || !!(info.IsSignaturesPresent || info.EncryptFilterName || info.IsXFAPresent);
    return { ...selected, pdf, readOnly, form: !!info.IsAcroFormPresent, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

async function exportBytes(files: Source[], pages: Sheet[]) {
  const request: WriteRequest = { files: [], pages };
  // Only materialize the sources used in this export, then transfer ownership to the writer.
  for (const id of new Set(pages.map(sheet => sheet.source))) {
    request.files[id] = await readBytes(files[id]);
  }
  if (pages.some(sheet => sheet.marks.some(mark => mark.kind === 'text'))) {
    const response = await fetch(fontUrl);
    if (!response.ok) throw new Error('The PDF font could not be loaded.');
    request.font = new Uint8Array(await response.arrayBuffer());
  }
  const worker = new Worker(new URL('./pdf-writer.worker.ts', import.meta.url), { type: 'module' });
  let bytes: Uint8Array;
  try {
    bytes = await new Promise<Uint8Array>((resolve, reject) => {
      worker.onerror = () => reject(new Error('Could not create the edited PDF.'));
      worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data.bytes);
      worker.postMessage(request, request.files.filter(Boolean).map(file => file.buffer));
    });
  } finally { worker.terminate(); }
  if (bytes.length > PDF_EDIT_LIMIT) throw new Error('The edited PDF exceeds 512 MiB.');
  const check = openRanges(bytes);
  try {
    const result = await check.promise;
    if (result.numPages !== pages.length) throw new Error('Could not verify the saved pages.');
  } finally { await check.destroy(); }
  return bytes;
}

export function PdfStudio({ actions, localAi }: { actions: RefObject<PdfActions | null>; localAi?: React.ReactNode }) {
  const { t, locale } = useLocale();
  const sources = useRef<Source[]>([]);
  const [history, setHistory] = useState(() => startEdition([]));
  const [saved, setSaved] = useState<Sheet[]>([]);
  const [zoom, setZoom] = useState(100);
  const [tool, setTool] = useState<Tool>('select');
  const [selected, select] = useState(-1);
  const [color, setColor] = useState(palette[1]);
  const [weight, setWeight] = useState(3);
  const [fontSize, setFontSize] = useState(18);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [assistant, setAssistant] = useState(false);
  const [find, setFind] = useState(false);
  const [rail, setRail] = useState(true);
  const [printing, setPrinting] = useState(false);
  const paper = useRef<HTMLDivElement>(null);
  const bounds = useRef<number[]>([]);
  const labelInput = useRef<HTMLInputElement>(null);
  const { pages, index } = history.present;
  const sheet = pages[index];
  const first = sources.current[0];
  const dirty = !!sheet && saved !== pages;
  const picked = selected < 0 ? undefined : sheet?.marks[selected];
  const kind = picked?.kind ?? tool;
  const size = picked?.size ?? (kind === 'text' ? fontSize : weight);
  const ink = picked?.color ?? color;
  const structural = !first?.form && !first?.readOnly;
  const currentText = text + (sheet?.marks.filter(mark => mark.kind === 'text').map(mark => '\n' + mark.text).join('') ?? '');
  const needle = localizedSearch(query, locale);
  const matches = needle ? localizedSearch(currentText, locale).split(needle).length - 1 : 0;

  async function canClose() {
    return !busy && (!dirty || await confirmAction(t('Discard unsaved PDF changes?'), t('Discard changes'), t('Cancel')));
  }
  useImperativeHandle(actions, () => ({ canClose, find: () => setFind(true) }), [busy, dirty, pages, locale, t]);
  useLayoutEffect(() => {
    if (!dirty) return;
    void call('documents.pdfDirty', { dirty: true, locale }).catch(error => setError(errorText(error)));
  }, [dirty, locale, pages]);
  useLayoutEffect(() => {
    if (!dirty) return;
    return () => { void call('documents.pdfDirty', { dirty: false }).catch(() => {}); };
  }, [dirty]);
  useEffect(() => { void document.fonts.load('18px "Studio Sans"').catch(() => setError('The PDF font could not be loaded.')); }, []);
  useEffect(() => () => { sources.current.forEach(file => file.dispose()); }, []);
  useEffect(() => {
    if (!printing) return;
    const frame = requestAnimationFrame(() => {
      try { window.print(); } finally { setPrinting(false); }
    });
    return () => cancelAnimationFrame(frame);
  }, [printing]);
  useLayoutEffect(() => {
    setReady(false);
    setText('');
    paper.current?.scrollTo(0, 0);
  }, [first, sheet?.source, sheet?.page, sheet?.turn]);
  useEffect(() => {
    if (tool === 'text') labelInput.current?.focus();
  }, [tool]);

  function resetSelection() { select(-1); setStatus(''); setError(''); }
  function navigate(next: number) {
    if (next < 0 || next >= pages.length || next === index) return;
    resetSelection();
    setHistory({ ...history, present: { pages, index: next } });
  }
  function modify(next: Sheet[], at = index) {
    setStatus(''); setError('');
    setHistory(change(history, next, at));
  }
  function replace(item: Sheet) { modify(pages.with(index, item)); }
  function put(at: number, mark: Mark) {
    if (mark.kind === 'text' && mark.text) {
      if (!ready) return;
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.font = mark.size + 'px "Studio Sans"';
      ctx.fontKerning = 'none';
      const fitted = fitText(mark, bounds.current, ctx.measureText(mark.text).width);
      if (!fitted) { setError('Shorten the text or choose a smaller font size.'); return; }
      mark = fitted;
    }
    replace({ ...sheet, marks: at < 0 ? [...sheet.marks, mark] : sheet.marks.with(at, mark) });
    if (at < 0 && mark.kind === 'text') {
      select(sheet.marks.length); setTool('select'); setLabel('');
    }
  }
  function removeMark() {
    if (!picked) return;
    replace({ ...sheet, marks: sheet.marks.toSpliced(selected, 1) });
    select(-1);
  }
  function chooseTool(next: Tool) {
    resetSelection();
    if (next === 'highlight') setColor(palette[5]);
    else if (tool === 'highlight') setColor(palette[1]);
    setTool(next);
  }
  function undo(redo = false) {
    resetSelection();
    setHistory(step(history, redo));
  }
  function move(delta: number) {
    const to = index + delta;
    if (to < 0 || to >= pages.length) return;
    resetSelection();
    modify(pages.with(index, pages[to]).with(to, sheet), to);
  }
  function removePage() {
    if (pages.length < 2) return;
    resetSelection();
    modify(pages.toSpliced(index, 1), Math.min(index, pages.length - 2));
  }

  async function chooseFile(insert = false) {
    if (busy || (!insert && !await canClose())) return;
    setBusy(true); setError(''); setStatus('');
    try {
      const selectedFile = await call('documents.openPdf');
      if (!selectedFile) return;
      if (insert && sources.current.reduce((sum, item) => sum + item.size, selectedFile.size) > PDF_EDIT_LIMIT) {
        closePdf(selectedFile.id);
        throw new Error('The combined input exceeds 512 MiB.');
      }
      const source = await loadFile(selectedFile, setError);
      if (insert && (!structural || source.readOnly || source.form)) {
        source.dispose();
        throw new Error('Choose an unsigned PDF without forms or encryption.');
      }
      const added = sheets(insert ? sources.current.length : 0, source.pdf.numPages);
      if (insert) {
        sources.current.push(source);
        modify([...pages.slice(0, index + 1), ...added, ...pages.slice(index + 1)], index + 1);
      } else {
        sources.current.forEach(file => file.dispose());
        sources.current = [source];
        setHistory(startEdition(added)); setSaved(added); setZoom(100);
        setQuery(''); setFind(false); setLabel('');
      }
      chooseTool('select');
    } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  }

  async function save(single = false) {
    if (!sheet || busy || first.size > PDF_EDIT_LIMIT) return;
    const output = single ? [sheet] : pages;
    const intact = originalOrder(output, first.pdf.numPages);
    if (!intact && !await confirmAction(t('This copy contains the selected pages. Document bookmarks and attachments may be lost. Continue?'), t('Continue'), t('Cancel'))) return;
    setBusy(true); setError(''); setStatus('');
    try {
      const original = intact && pages.every(item => !item.turn && !item.marks.length);
      const bytes = original ? first : await exportBytes(sources.current, output);
      const stem = first.name.replace(/\.pdf$/iu, '').slice(0, 75);
      const name = stem + (single ? '-p' + (index + 1) : '-copy') + '.pdf';
      const result = await saveBlocks(name, bytes);
      if (result) {
        if (!single) setSaved(pages);
        setStatus(t('Saved {name}', { name: result.name }));
      }
    } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (confirmationOpen() || event.isComposing || !sheet || busy) return;
      const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement;
      const key = event.key.toLowerCase();
      const ctrl = event.ctrlKey || event.metaKey;
      if (ctrl && key === 's') void save();
      else if (ctrl && key === 'f') setFind(true);
      else if (ctrl && key === 'p' && ready) setPrinting(true);
      else if (typing && key !== 'escape') return;
      else if (ctrl && (key === 'z' || key === 'y')) undo(key === 'y' || event.shiftKey);
      else if (key === 'delete' && picked) removeMark();
      else if (key === 'pageup' || key === 'pagedown') navigate(index + (key === 'pageup' ? -1 : 1));
      else if (key === 'escape' && find) setFind(false);
      else if (key === 'escape' && (picked || tool !== 'select')) chooseTool('select');
      else return;
      event.preventDefault(); event.stopImmediatePropagation();
    }
    window.addEventListener('keydown', shortcut, true);
    return () => window.removeEventListener('keydown', shortcut, true);
  });

  if (!sheet) return <div className="pdf-start">
    <div className="pdf-emblem"><PdfIcon icon="file" /></div>
    <h2>{t('Open a PDF to start editing')}</h2>
    <p>{t('Add text, draw and rearrange pages. Your document stays on this device.')}</p>
    <PdfButton className="primary" icon="folder" label="Choose PDF" show disabled={busy} onClick={() => void chooseFile()} />
    <small>{busy ? t('Loading…') : t('View up to 2 GiB · Edit and merge up to 512 MiB')}</small>
    <ErrorLine error={t(error)} />
  </div>;

  async function draftDocument() {
    // Sample each page within the local prompt budget and mark excerpts explicitly.
    setBusy(true);
    const selected = pages.length > 64 ? Array.from({length: 64}, (_, n) =>
      pages[Math.round(n * (pages.length - 1) / 63)]) : pages;
    const budget = Math.floor(3400 / selected.length);
    let partial = selected.length !== pages.length;
    const parts: string[] = [];
    try {
      for (const item of selected) {
        const page = await sources.current[item.source].pdf.getPage(item.page + 1);
        const content = await page.getTextContent();
        const value = content.items.map(part => 'str' in part ? part.str : '').join(' ').trim();
        partial ||= value.length > budget;
        parts.push(value.slice(0, budget));
      }
      if (!parts.join('').trim()) setError('No extractable text on this page.');
      else if (paper.current) prepareContext(t, 'Summarize', parts.join('\n'), partial);
    } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  }

  const currentLabel = t('Page {current} of {total}', { current: index + 1, total: pages.length });
  return <div className={`pdf-studio${printing ? ' print-current-pdf' : ''}`} aria-busy={busy}>
    <div className="pdf-file">
      <PdfButton icon="folder" label="Choose PDF" onClick={() => void chooseFile()} disabled={busy} />
      <strong title={first.name} dir="auto">{first.name}</strong>
      {dirty && <small className="pdf-dirty">{t('Unsaved changes')}</small>}
      {localAi && <button type="button" aria-pressed={assistant} onClick={() => setAssistant(!assistant)}>{t('Local AI')}</button>}
      <PdfButton icon="find" label="Find in page" aria-pressed={find} onClick={() => setFind(!find)} />
      <PdfButton icon="print" label="Print current page" disabled={busy || !ready} onClick={() => setPrinting(true)} />
      <PdfButton icon="save" label="Save a copy" show className="primary" disabled={busy || first.size > PDF_EDIT_LIMIT} onClick={() => void save()} />
    </div>
    <fieldset disabled={busy || first.readOnly} className="pdf-toolbar">
      {(Object.keys(tools) as Tool[]).map(key => <PdfButton key={key} icon={key} label={tools[key]} show
        aria-pressed={tool === key} onClick={() => chooseTool(key)} />)}
      <span className="pdf-divider" />
      <PdfButton icon="undo" label="Undo" disabled={!history.past.length} onClick={() => undo()} />
      <PdfButton icon="redo" label="Redo" disabled={!history.future.length} onClick={() => undo(true)} />
      <PdfButton icon="delete" label="Delete mark" disabled={!picked} onClick={removeMark} />
    </fieldset>
    <div className="pdf-properties">
      {first.readOnly ? <small aria-live="polite">{status || t(first.size > PDF_EDIT_LIMIT
        ? 'Read-only · This PDF exceeds 512 MiB.' : 'Signed, encrypted and XFA documents are read-only.')}</small> : <>
        {kind !== 'select' && <fieldset className="pdf-style" disabled={busy}>
          {kind === 'text' && <input aria-label={t('Text to add')} ref={labelInput} type="text" maxLength={250}
            placeholder={t('Text to add')} value={picked?.text ?? label} onChange={event => {
              const text = event.currentTarget.value;
              if (picked) put(selected, { ...picked, text }); else setLabel(text);
            }} onBlur={() => { if (picked && !picked.text?.trim()) removeMark(); }} />}
          {palette.map(hex => <button key={hex} type="button" className="pdf-swatch" aria-label={t('Color') + ' ' + hex}
            aria-pressed={hex === ink} style={{ backgroundColor: hex }} onClick={() => {
              if (picked) put(selected, { ...picked, color: hex }); else setColor(hex);
            }} />)}
          {kind !== 'highlight' && <select aria-label={t(kind === 'text' ? 'Font size' : 'Stroke width')} value={size}
            onChange={event => {
              const value = Number(event.currentTarget.value);
              if (picked) put(selected, { ...picked, size: value });
              else if (kind === 'text') setFontSize(value); else setWeight(value);
            }}>
            {(kind === 'text' ? [8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 64] : [1, 2, 3, 4, 6, 8, 12]).map(n =>
              <option key={n} value={n}>{n} pt</option>)}
          </select>}
        </fieldset>}
        <small aria-live="polite">{busy ? t('Loading…') : status || t(picked ? 'Drag the selected mark to move it.' :
          first.form && tool === 'select' ? 'Page operations are unavailable for forms.' : hints[tool])}</small>
      </>}
    </div>
    <ErrorLine error={t(error)} />
    <div className="pdf-workspace">
      {rail && <PageRail key={first.id} pages={pages} index={index} label={t('Pages')}
        documentFor={source => sources.current[source].pdf} navigate={navigate} />}
      <div ref={paper} className="pdf-paper" dir="ltr" aria-busy={!ready} data-locked={busy || first.readOnly}>
        <Paper key={sheet.source + '-' + sheet.page} pdf={sources.current[sheet.source].pdf} sheet={sheet} label={currentLabel}
          zoom={zoom} controls={{ bounds, tool, selected, select, update: put, color: ink, size, labelText: label, warn: setError }}
          onText={setText} onReady={setReady} onError={setError} />
      </div>
      {localAi && assistant && <aside className="pdf-local" aria-label={t('Local AI')}>
        <div className="form-row">
          <button type="button" disabled={busy} onClick={() => void draftDocument()}>{t('Summarize PDF')}</button>
          <button type="button" disabled={!currentText.trim() || busy} onClick={() =>
            prepareContext(t, 'Ask about page', currentText)}>{t('Ask about page')}</button>
        </div>
        {localAi}
      </aside>}
      {find && <aside className="pdf-find">
        <div><strong>{t('Text on this page')}</strong><PdfButton label="Close" icon="close" onClick={() => setFind(false)} /></div>
        <input autoFocus type="search" aria-label={t('Find in page')} placeholder={t('Find in page')}
          value={query} onChange={event => setQuery(event.currentTarget.value)} />
        {query && <output aria-live="polite">{t('{count} matches', { count: matches })}</output>}
        {localAi && <button type="button" onMouseDown={event => event.preventDefault()} onClick={event => {
          const range = window.getSelection();
          const pre = event.currentTarget.nextElementSibling;
          if (!range?.toString().trim() || !pre?.contains(range.anchorNode) || !pre.contains(range.focusNode)) {
            setError('Select text on this page.'); return;
          }
          setError(''); setAssistant(true); setFind(false);
          prepareContext(t, 'Explain', range.toString());
        }}>{t('Explain selection')}</button>}
        <pre dir="auto">{currentText.trim() || t('No extractable text on this page.')}</pre>
      </aside>}
    </div>
    <div className="pdf-bottom">
      <PdfButton icon="pages" label="Pages" aria-pressed={rail} onClick={() => setRail(!rail)} />
      <PdfButton icon="back" label="Previous page" disabled={!index} onClick={() => navigate(index - 1)} />
      <input type="number" aria-label={t('Page')} min="1" max={pages.length} value={index + 1}
        onChange={event => { const n = event.currentTarget.valueAsNumber; if (Number.isInteger(n)) navigate(n - 1); }} />
      <span aria-label={currentLabel}>/ {pages.length}</span>
      <PdfButton icon="next" label="Next page" disabled={index === pages.length - 1} onClick={() => navigate(index + 1)} />
      <span className="pdf-divider" />
      <PdfButton icon="minus" label="Zoom out" disabled={zoom === zooms[0]} onClick={() => setZoom(zooms.filter(z => z < (zoom || 100)).at(-1)!)} />
      <select aria-label={t('Zoom')} value={zoom} onChange={event => setZoom(Number(event.currentTarget.value))}>
        <option value={0}>{t('Fit width')}</option>
        {zooms.map(value => <option value={value} key={value}>{value}%</option>)}
      </select>
      <PdfButton icon="plus" label="Zoom in" disabled={zoom === zooms.at(-1)} onClick={() => setZoom(zooms.find(z => z > (zoom || 100))!)} />
      <span className="pdf-divider" />
      <fieldset disabled={busy || !structural}>
        <PdfButton icon="rotate" label="Rotate clockwise" onClick={() => replace({ ...sheet, turn: rotate(sheet.turn + 90) })} />
        <PdfButton icon="up" label="Move page earlier" disabled={!index} onClick={() => move(-1)} />
        <PdfButton icon="down" label="Move page later" disabled={index === pages.length - 1} onClick={() => move(1)} />
        <PdfButton icon="merge" label="Insert PDF after this page" onClick={() => void chooseFile(true)} />
        <PdfButton icon="export" label="Save current page" onClick={() => void save(true)} />
        <PdfButton icon="delete" label="Delete page" disabled={pages.length < 2} onClick={removePage} />
      </fieldset>
    </div>
  </div>;
}

// Editor de código (Ace) para HTML con plantilla, HTML y CSS. Adaptado del SqlEditor de zentro-imports: pantalla
// completa vía portal (Escape sale sin cerrar diálogos), inserción en el cursor y tema según el modo oscuro del sistema.
// Lo que se escribe aquí sigue pasando por el saneador del servidor: el editor solo ayuda a escribir.
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import AceEditor from 'react-ace';
import { Button } from 'primereact/button';

import 'ace-builds/src-noconflict/mode-handlebars';
import 'ace-builds/src-noconflict/mode-html';
import 'ace-builds/src-noconflict/mode-css';
import 'ace-builds/src-noconflict/theme-github';
import 'ace-builds/src-noconflict/theme-monokai';
import 'ace-builds/src-noconflict/ext-language_tools';

const useDarkMode = () => {
  const [dark, setDark] = useState(() => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return undefined;
    const on = (e) => setDark(e.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return dark;
};

/** mode: 'handlebars' (HTML + {{plantilla}}) · 'html' · 'css'. `reference.current.insertAtCursor(texto)` inserta en el cursor. */
export default function CodeEditor({ value, onChange, height = '300px', readOnly = false, reference = null, mode = 'handlebars', name }) {
  const dark = useDarkMode();
  const editorRef = useRef(null);
  const autoId = useId();
  const [fullscreen, setFullscreen] = useState(false);

  // Ace mide su contenedor al montarse: tras entrar/salir de pantalla completa hay que pedirle que vuelva a medir.
  useEffect(() => {
    const raf = requestAnimationFrame(() => editorRef.current?.editor?.resize());
    return () => cancelAnimationFrame(raf);
  }, [fullscreen]);

  useEffect(() => {
    if (!fullscreen) return undefined;
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [fullscreen]);

  if (reference) {
    reference.current = {
      insertAtCursor: (text) => {
        const editor = editorRef.current?.editor;
        if (!editor) return;
        editor.insert(text);
        editor.focus();
      },
    };
  }

  const block = (
    <div data-scroll-lock={fullscreen ? '' : undefined} className={fullscreen ? 'fixed inset-0 z-[9999] flex flex-col gap-1 bg-white p-3 dark:bg-neutral-900' : 'flex flex-col gap-1'}>
      <div className="flex justify-end">
        <Button type="button" label={fullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'} icon={fullscreen ? 'pi pi-window-minimize' : 'pi pi-window-maximize'} size="small" text onClick={() => setFullscreen((p) => !p)} />
      </div>
      <div className={fullscreen ? 'min-h-0 flex-1' : 'overflow-hidden rounded-lg border border-line'}>
        <AceEditor
          ref={editorRef}
          mode={mode}
          theme={dark ? 'monokai' : 'github'}
          name={name || autoId}
          value={value || ''}
          onChange={onChange}
          readOnly={readOnly}
          width="100%"
          height={fullscreen ? '100%' : height}
          fontSize={13}
          showPrintMargin={false}
          wrapEnabled
          setOptions={{ enableBasicAutocompletion: true, enableLiveAutocompletion: false, showLineNumbers: true, tabSize: 2, useWorker: false }}
        />
      </div>
    </div>
  );

  // Dentro de un Dialog de PrimeReact (transform permanente) el overlay quedaría recortado: se saca a <body>.
  return fullscreen ? createPortal(block, document.body) : block;
}

import { useLayoutEffect, useState } from 'react';

interface WindowControlsOverlay extends EventTarget {
  readonly visible: boolean;
}

export function useWindowCaption(fullscreen: boolean) {
  const [visible, setVisible] = useState(false);
  useLayoutEffect(() => {
    const overlay = (navigator as Navigator & { windowControlsOverlay?: WindowControlsOverlay }).windowControlsOverlay;
    if (!overlay) return;
    const update = () => setVisible(overlay.visible);
    update();
    overlay.addEventListener('geometrychange', update);
    return () => overlay.removeEventListener('geometrychange', update);
  }, []);
  return visible && !fullscreen;
}

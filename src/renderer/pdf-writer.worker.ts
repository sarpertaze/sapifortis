import { writeEdition } from './pdf-export';
import type { WriteRequest } from './pdf-model';

self.onmessage = async (event: MessageEvent<WriteRequest>) => {
  try {
    const bytes = await writeEdition(event.data);
    self.postMessage({ bytes }, { transfer: [bytes.buffer] });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Could not create the edited PDF.' });
  }
};

import { useSyncExternalStore } from "react";

// The shell and website are separate native views. Tell PaneControls to put
// the shell above the page while the HTML dialog owns keyboard focus.
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
let dismiss: (() => void) | undefined;
export const confirmationOpen = () => !!dismiss;
export const cancelConfirmation = () => dismiss?.();
export const useConfirmationOpen = () => useSyncExternalStore(subscribe, confirmationOpen);

export function confirmAction(message: string, action: string, cancel: string): Promise<boolean> {
  if (dismiss) return Promise.resolve(false);
  return new Promise(resolve => {
    const box = document.createElement("dialog");
    box.className = "app-confirm";
    box.setAttribute("role", "alertdialog");
    box.setAttribute("aria-labelledby", "app-confirm-message");
    const header = document.createElement("header");
    header.textContent = "Sapifortis";
    const text = document.createElement("p");
    text.id = "app-confirm-message";
    text.textContent = message;
    const actions = document.createElement("footer");
    const negative = document.createElement("button");
    negative.type = "button";
    negative.dataset.action = "cancel";
    negative.autofocus = true;
    negative.textContent = cancel;
    const positive = document.createElement("button");
    positive.type = "button";
    positive.dataset.action = "accept";
    positive.className = "primary";
    positive.textContent = action;
    actions.append(negative, positive);
    box.append(header, text, actions);

    function settle(accepted: boolean) {
      if (dismiss !== reject) return;
      window.removeEventListener("pagehide", reject);
      box.close();
      box.remove();
      dismiss = undefined;
      listeners.forEach(listener => listener());
      resolve(accepted);
    }
    function reject() { settle(false); }
    dismiss = reject;
    negative.onclick = reject;
    positive.onclick = () => settle(true);
    box.oncancel = reject;
    box.onclose = reject;
    box.onkeydown = event => event.stopPropagation();
    window.addEventListener("pagehide", reject);
    document.body.append(box);
    try {
      box.showModal();
      listeners.forEach(listener => listener());
    } catch {
      reject();
    }
  });
}

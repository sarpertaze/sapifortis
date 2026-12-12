export type AddressFields = {
  name: string;
  email: string;
  telephone: string;
  streetAddress: string;
  addressLevel2: string;
  addressLevel1: string;
  postalCode: string;
  country: string;
};

type Login = { username: string; password: string };
type Command = { mode: 'probe' | 'capture'; href: string; documentId?: number } |
  { mode: 'password'; href: string; documentId: number; login: Login } |
  { mode: 'address'; href: string; documentId: number; address: AddressFields };

// Serialized into a dedicated Chromium isolated world. Keep dependencies inside this function.
export function credentialForm(command: Command) {
  if (window !== window.top || document.contentType !== 'text/html' || location.protocol !== 'https:' ||
      location.href !== command.href || (command.documentId !== undefined && command.documentId !== performance.timeOrigin)) return null;

  type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  const isField = (element: Element): element is Field => element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement;
  const token = (field: Field) => field.autocomplete.toLowerCase().trim().split(/\s+/u).findLast(word => word !== 'webauthn') ?? '';
  const writeable = (field: Field) => !field.matches(':disabled, [readonly]') &&
    !field.closest('[inert]') && field.getClientRects().length > 0 &&
    field.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const sameOrigin = (form: HTMLFormElement) => {
    try {
      return new URL(form.action).origin === location.origin && !Array.from(form.elements).some(element =>
        (element instanceof HTMLButtonElement || element instanceof HTMLInputElement) && element.hasAttribute('formaction') &&
        new URL(element.formAction).origin !== location.origin);
    } catch { return false; }
  };
  let loginForm: { username: HTMLInputElement; password: HTMLInputElement } | undefined;
  let loginCount = 0;
  for (const form of document.forms) {
    if (!sameOrigin(form)) continue;
    const inputs = Array.from(form.elements).filter((field): field is HTMLInputElement => field instanceof HTMLInputElement);
    const passwords = inputs.filter(field => field.type === 'password');
    if (passwords.length !== 1 || !['', 'on', 'off', 'current-password'].includes(token(passwords[0])) || !writeable(passwords[0])) continue;
    const text = inputs.filter(field => (field.type === 'text' || field.type === 'email') && writeable(field));
    const marked = text.filter(field => token(field) === 'username');
    const fallback = text.filter(field => field.type === 'email' || /^(?:user(?:name)?|login|email|identifier|account)$/iu.test(field.name || field.id));
    const candidates = marked.length ? marked : fallback;
    if (candidates.length !== 1) continue;
    loginForm = { username: candidates[0], password: passwords[0] };
    ++loginCount;
  }
  if (loginCount !== 1) loginForm = undefined;

  const addressTokens = new Set(['name', 'given-name', 'additional-name', 'family-name', 'email', 'tel', 'street-address',
    'address-line1', 'address-line2', 'address-line3', 'address-level2', 'address-level1', 'postal-code', 'country', 'country-name']);
  const groups = new Map<HTMLFormElement, Map<string, Field[]>>();
  for (const field of document.querySelectorAll('input[autocomplete], textarea[autocomplete], select[autocomplete]')) {
    if (!isField(field) || !field.form || !addressTokens.has(token(field)) || !writeable(field) ||
        field instanceof HTMLInputElement && !['text', 'email', 'tel', 'search'].includes(field.type)) continue;
    if (!groups.has(field.form)) {
      if (!sameOrigin(field.form)) continue;
      groups.set(field.form, new Map());
    }
    const formGroups = groups.get(field.form)!;
    const section = field.autocomplete.toLowerCase().trim().split(/\s+/u)
      .filter(word => word.startsWith('section-') || word === 'shipping' || word === 'billing').join(' ');
    const fields = formGroups.get(section) ?? [];
    fields.push(field);
    formGroups.set(section, fields);
  }
  const addressGroups = [...groups.values()].flatMap(formGroups => [...formGroups.values()]);
  const focusedGroup = addressGroups.find(fields => fields.some(field => field === document.activeElement));
  const addressForm = focusedGroup ?? (addressGroups.length === 1 ? addressGroups[0] : undefined);

  if (command.mode === 'probe') {
    return { documentId: performance.timeOrigin, login: Boolean(loginForm), address: Boolean(addressForm) };
  }
  if (command.mode === 'capture') {
    return loginForm ? { username: loginForm.username.value, password: loginForm.password.value } : null;
  }
  const events: Field[] = [];
  function set(field: Field, value: string, replace = false) {
    if (!value || !replace && field.value || !writeable(field) || !field.form || !sameOrigin(field.form)) return;
    const prototype = field instanceof HTMLInputElement ? HTMLInputElement.prototype :
      field instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLTextAreaElement.prototype;
    if (field instanceof HTMLSelectElement) {
      const normalized = value.toLocaleLowerCase();
      const option = Array.from(field.options).find(option =>
        !option.disabled && (option.value.toLocaleLowerCase() === normalized || option.text.trim().toLocaleLowerCase() === normalized));
      if (!option) return;
      value = option.value;
    }
    if (!(field instanceof HTMLSelectElement) && field.maxLength >= 0 && value.length > field.maxLength) return;
    Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(field, value);
    if (field.value === value) events.push(field);
  }
  if (command.mode === 'password' && loginForm) {
    set(loginForm.username, command.login.username, true);
    if (loginForm.username.value === command.login.username) set(loginForm.password, command.login.password, true);
  }
  if (command.mode === 'address' && addressForm) {
    const { address } = command;
    const [given = '', ...otherNames] = address.name.trim().split(/\s+/u);
    const family = otherNames.pop() ?? '';
    const [line1 = '', line2 = '', line3 = ''] = address.streetAddress.split(/\r?\n/u);
    let countryName = address.country;
    if (/^[A-Z]{2}$/u.test(address.country)) {
      try { countryName = new Intl.DisplayNames([document.documentElement.lang || navigator.language], { type: 'region' })
        .of(address.country) ?? countryName; } catch {}
    }
    const values: Record<string, string> = {
      name: address.name, 'given-name': given, 'additional-name': otherNames.join(' '), 'family-name': family,
      email: address.email, tel: address.telephone, 'street-address': address.streetAddress,
      'address-line1': line1, 'address-line2': line2, 'address-line3': line3,
      'address-level2': address.addressLevel2, 'address-level1': address.addressLevel1,
      'postal-code': address.postalCode, country: address.country, 'country-name': countryName,
    };
    for (const field of addressForm) set(field, values[token(field)], field instanceof HTMLSelectElement);
  }
  // Defer site handlers until the intended fields are updated, and never submit the form.
  for (const field of events) {
    field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
  return { filled: events.length };
}

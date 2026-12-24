/** Copies text; true when it worked. A phone opens this page on plain http, where only the old way is allowed. */
export async function copyText(text) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text).then(() => true, () => false);
  const box = document.createElement('textarea');
  box.value = text;
  box.setAttribute('readonly', '');
  box.style.position = 'fixed';
  box.style.opacity = '0';
  (document.querySelector?.('.setup-card') ?? document.body).append(box); // inside the open window, which holds the focus
  box.focus({ preventScroll: true });
  box.setSelectionRange(0, text.length);
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    // blocked: say so
  }
  box.remove();
  return copied;
}

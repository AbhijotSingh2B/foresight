/** Puts a piece's own HTML (the fixed text in its view.js) into the page. Never for text from the server. */
export function loadView(html, host) {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  host.append(...parsed.body.childNodes);
}

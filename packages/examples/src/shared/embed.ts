/**
 * Where an example goes: `?embed=shadow` puts it into a shadow root and
 * `?embed=iframe` into the document of a frame, with the styles of the page.
 */
export function embed(root: HTMLElement): HTMLElement {
  const where = new URLSearchParams(window.location.search).get('embed');
  if (where !== 'shadow' && where !== 'iframe') return root;
  let styles: Node = root;
  let page = document;
  if (where === 'shadow') {
    styles = root.attachShadow({ mode: 'open' });
  } else {
    const frame = document.createElement('iframe');
    frame.title = 'Embedded grid';
    frame.style.cssText = 'width:100%;height:700px;border:0';
    root.appendChild(frame);
    page = frame.contentDocument ?? document;
    styles = page.head;
  }
  for (const style of document.head.querySelectorAll('style, link[rel="stylesheet"]')) styles.appendChild(style.cloneNode(true));
  const inner = page.createElement('div');
  (where === 'shadow' ? styles : page.body).appendChild(inner);
  return inner;
}

// Keep notebook storage readable by existing clients. Each unescaped star run
// toggles italic (one), bold (two) or both (three), within one paragraph.
function paragraph(line: string) {
  const heading = /^(#{1,3}) /.exec(line)?.[1]?.length ?? 0;
  const content = line.slice(heading ? heading + 1 : 0);
  const tokens = content.split(/(\\[\\*#]|\*{1,3})/g);
  const balanced = !tokens.reduce((mask, token) => token.startsWith("*") ? mask ^ token.length : mask, 0);
  let state = 0;
  const spans: { text: string; bold: boolean; italic: boolean }[] = [];
  for (const token of tokens) {
    if (!token) continue;
    if (balanced && token.startsWith("*")) {
      state ^= token.length;
      continue;
    }
    spans.push({ text: token.replace(/^\\([\\*#])$/, "$1"), bold: !!(state & 2), italic: !!(state & 1) });
  }
  return { heading, spans };
}
export const noteLines = (value: string) => value.split(/\r?\n/).map(paragraph);
export const plainNote = (value: string) =>
  noteLines(value).map(({ spans }) => spans.map(s => s.text).join("")).join("\n");

function body(value: string) {
  return noteLines(value).map(({ heading, spans }) => {
    const tag = heading ? "h" + heading : "div";
    const text = spans.map(span => {
      let safe = span.text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      if (span.bold) safe = "<b>" + safe + "</b>";
      if (span.italic) safe = "<i>" + safe + "</i>";
      return safe;
    }).join("");
    return "<" + tag + ">" + (text || "<br>") + "</" + tag + ">";
  }).join("");
}

// Static offline document. Imported notes are escaped, pasted text is never
// interpreted as HTML, and the native bridge accepts only the serialized note.
export function noteDocument(value: string, dark: boolean) {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<style>
*{box-sizing:border-box}
body{margin:0;display:flex;flex-direction:column;height:100vh;font:16px/1.55 system-ui,sans-serif;background:${dark ? "#000" : "#fff"};color:${dark ? "#fff9f3" : "#241b17"};--accent:${dark ? "#ffb38d" : "#a33f24"};--bar:${dark ? "#1e1b19" : "#faf6f2"}}
#note{flex:1;overflow:auto;outline:none;padding:12px;white-space:pre-wrap;overflow-wrap:anywhere;caret-color:var(--accent)}
#note[data-empty=true]:before{content:"Type or paste your notes…";position:absolute;opacity:.65;pointer-events:none}
#note *{margin:0}h1,h2,h3{line-height:1.35}h1{font-size:28px}h2{font-size:23px}h3{font-size:19px}
#bar{display:flex;background:var(--bar);padding:4px;overflow-x:auto}
button{border:none;background:none;flex:1;min-width:36px;height:42px;font:600 16px system-ui;color:inherit;border-radius:10px}
button[aria-pressed=true]{background:var(--accent);color:var(--bar)}button:first-child,button:nth-child(2){font-size:22px}
#limit{color:var(--accent);font-size:13px}
</style></head><body>
<div id="note" role="textbox" aria-label="Note text" aria-multiline="true" contenteditable="true">${body(value)}</div>
<div id="limit" hidden>Notes can contain up to 50,000 characters.</div>
<div id="bar" role="toolbar" aria-label="Text formatting">
<button data-key="undo" aria-label="Undo">↶</button><button data-key="redo" aria-label="Redo">↷</button>
<button data-key="h1" aria-label="Heading 1">H1</button><button data-key="h2" aria-label="Heading 2">H2</button><button data-key="h3" aria-label="Heading 3">H3</button>
<button data-key="bold" aria-label="Bold"><b>B</b></button><button data-key="italic" aria-label="Italic"><i>I</i></button>
<button data-key="insertUnorderedList" aria-label="Bullet list">☷</button></div>
` + editorScript;
}

const editorScript = String.raw`<script>
const note = document.getElementById('note'), bar = document.getElementById('bar');
let saved, last;
document.execCommand('defaultParagraphSeparator', false, 'div');
function serialize() {
  const lines = [];
  let open = false, state = 0, line = '';
  function finish() {
    if (!open) return;
    lines.push(line + '*'.repeat(state));
    open = false; line = ''; state = 0;
  }
  function walk(node, mask) {
    if (node.nodeType === 3) {
      const raw = node.nodeValue.replace(/\u00a0/g,' ');
      if (!raw) return;
      let text = raw.replace(/[\\*]/g,'\\$&');
      if (!line && /^#{1,3} /.test(text)) text = '\\' + text;
      line += '*'.repeat(mask ^ state) + text;
      state = mask; open = true;
      return;
    }
    const tag = node.tagName;
    if (tag === 'BR') {
      if (node.nextSibling) { open = true; finish(); }
      return;
    }
    const block = /^(DIV|P|H[123]|LI)$/.test(tag);
    if (block) {
      if (line) finish();
      open = true;
      if (tag[0] === 'H') line = '#'.repeat(Number(tag[1])) + ' ';
      if (tag === 'LI') line = '• ';
    }
    if (tag === 'B' || tag === 'STRONG' || node.style?.fontWeight === 'bold') mask |= 2;
    if (tag === 'I' || tag === 'EM' || node.style?.fontStyle === 'italic') mask |= 1;
    for (const child of node.childNodes) walk(child, mask);
    if (block) finish();
  }
  for (const child of note.childNodes) walk(child, 0);
  finish();
  return lines.join('\n');
}
function update() {
  const value = serialize();
  note.dataset.empty = String(!note.textContent && note.children.length <= 1);
  if (value === last) return;
  document.getElementById('limit').hidden = value.length <= 50000;
  if (value.length > 50000) {
    document.execCommand('undo');
    return;
  }
  last = value;
  const data = JSON.stringify({ type: 'note', value });
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(data);
  else if (parent !== window) parent.postMessage(data,'*');
}
function selection() {
  const s = getSelection();
  if (!s.rangeCount || !note.contains(s.anchorNode) || !note.contains(s.focusNode)) return;
  saved = s.getRangeAt(0).cloneRange();
  const heading = document.queryCommandValue('formatBlock').toLowerCase();
  for (const button of bar.children) {
    const key = button.dataset.key;
    if (key !== 'undo' && key !== 'redo')
      button.setAttribute('aria-pressed',String(key[0] === 'h' ? heading === key : document.queryCommandState(key)));
  }
}
bar.addEventListener('mousedown', e => e.preventDefault());
bar.addEventListener('click', e => {
  const button = e.target.closest('button');
  if (!button) return;
  note.focus();
  if (saved && note.contains(saved.commonAncestorContainer)) {
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(saved);
  }
  const key = button.dataset.key;
  if (key[0] === 'h') {
    const current = document.queryCommandValue('formatBlock').toLowerCase();
    document.execCommand('formatBlock',false,current === key ? 'div' : key);
  } else document.execCommand(key,false);
  selection(); update();
});
document.addEventListener('selectionchange', selection);
note.addEventListener('paste', e => {
  e.preventDefault();
  document.execCommand('insertText',false,e.clipboardData.getData('text/plain'));
});
note.addEventListener('drop', e => e.preventDefault());
note.addEventListener('input', update);
note.dataset.empty = String(!note.textContent && note.children.length <= 1);
last = serialize();
</script></body></html>`;

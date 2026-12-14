import './style.css';

const paths = {
  brush: 'M7 11C9 8 15 2 17 2S16 7 10 13M7 11C3 11 5 15 2 17Q11 19 10 13Z',
  erase: 'M2 12L12 2L18 8L9 17H7ZM6 8L12 14M9 17H18',
  pan: 'M10 2V18M2 10H18M7 5L10 2L13 5M7 15L10 18L13 15M5 7L2 10L5 13M15 7L18 10L15 13',
  undo: 'M3 8L8 3M3 8L8 13M3 8H12Q17 8 17 13T12 18H10',
  redo: 'M17 8L12 3M17 8L12 13M17 8H8Q3 8 3 13T8 18H10',
  fit: 'M3 8V3H8M12 3H17V8M17 12V17H12M8 17H3V12',
  two: 'M2 3H18V17H2ZM10 3V17',
  four: 'M2 2H18V18H2ZM10 2V18M2 10H18',
};
export const colors = ['#ffffff', '#ff922b', '#39dc7c', '#529cff'];
const icon = (key) =>
  `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
const slider = (id, name, min, max, value, step = 1) =>
  `<label>${name}<input id="${id}" type="range" min="${min}" max="${max}" value="${value}" step="${step}"><output id="${id}Value"></output></label>`;
function panel(id, title, axis) {
  return `<section>
 <div class="cap"><b>${title}</b><span class="time"></span>
 <label class="idx"><input type="range" data-axis="${axis}" aria-label="${title} slice" min="1"><output></output></label></div>
 <div id="${id}" class="scene"><i hidden class="pointer"></i><i hidden class="cursor"></i></div></section>`;
}
export function createUI() {
  document.title = 'CT labelmap · vtk.js';
  document.body.innerHTML = `<main>
  <header><div class="brand"><svg viewBox="0 0 40 40"><rect x="1" y="1" width="38" height="38" rx="11" fill="#123932"/><path d="M9 29V22H16V15H23V9H31" stroke="#68bfad" stroke-width="1.7" stroke-linejoin="round" fill="none"/><path d="M11 31 Q16 30 21 22T31 13" stroke="#79ffce" stroke-width="2.6" stroke-linecap="round" fill="none"/></svg>
  <div><h1>Chest CT · Labelmap outlines</h1><div class="sub">vtk.js &nbsp; / &nbsp; ImageResliceMapperLabelOutline</div></div></div>
  <a href="?mode=classic" target="_blank" rel="noopener">Original controls ↗</a></header>
  <nav>
   <label>Mask<select id="mask"><option value="lungs">Lung regions</option><option value="official">Example shapes</option><option value="blank">Empty labelmap</option></select></label>
   <span id="info" class="caption"></span>
   <div class="group end"><button id="two">${icon('two')} 2 views</button><button id="four">${icon('four')} 4 views</button></div>
   <label class="on"><input type="checkbox" checked id="smooth">Smooth</label>
   <button id="fit">${icon('fit')} Fit</button>
  </nav>
  <div class="tools">
    <div id="tool" class="group">
    <button id="brush" title="Brush (B)">${icon('brush')} Brush</button>
    <button id="erase" title="Erase (E) or right drag">${icon('erase')} Erase</button>
    <button id="pan" title="Pan (P) or Shift + drag">${icon('pan')} Pan</button>
    </div>
    <div class="labels">${[1, 2, 3].map((i) => `<button style="--ink:${colors[i]}" value="${i}" title="Paint label ${i}" aria-label="Label ${i}"><i></i>${i}</button>`).join('')}</div>
    ${slider('diameter', 'Size', 2, 50, 14, 2)}
    <div class="history"><button id="undo" title="Undo (⌘/Ctrl + Z)" aria-label="Undo">${icon('undo')}</button><button id="redo" title="Redo (⌘/Ctrl + Shift + Z)" aria-label="Redo">${icon('redo')}</button><button id="reset">Reset mask</button></div>
  </div>
  <div id="grid">
   ${panel('raw', 'Axial · Voxel edges', 2)}
   ${panel('smoothView', 'Axial · Smooth', 2)}
   ${panel('front', 'Coronal', 1)}
   ${panel('side', 'Sagittal', 0)}
  </div>
  <div class="controls">
    ${slider('strength', 'Smoothing', 1, 100, 79)}
    ${slider('width', 'Outline', 0, 4, 1)}
    ${slider('fill', 'Fill', 0, 100, 20)}
    ${slider('zoom', 'Zoom', 70, 500, 100)}
  </div>
  <footer><button id="test">Time GPU</button><span id="timing">Drag in any pane to paint. Other planes follow the brush.</span><span class="hint">Scroll to zoom &nbsp; · &nbsp; Shift + drag to pan</span></footer>
 </main>`;
  const iconLink = document.querySelector('link[rel=icon]');
  iconLink.rel = 'icon';
  iconLink.href =
    'data:image/svg+xml,' +
    encodeURIComponent(
      document
        .querySelector('.brand svg')
        .outerHTML.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')
    );
  document.head.append(iconLink);
  return Object.fromEntries(
    Array.from(document.querySelectorAll('[id]'), (el) => [el.id, el])
  );
}

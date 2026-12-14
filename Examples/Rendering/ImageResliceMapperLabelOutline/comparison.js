import { createUI } from './ui';
import { loadCT } from './chest';
import { createLabelMapFromImage } from './labelmap';
import { createView } from './views';
import { edit } from './paint';
import { measure } from './timer';

export async function start(params) {
  document.body.innerHTML = '<div id="loading">Opening chest CT…</div>';
  if (!document.createElement('canvas').getContext('webgl2'))
    throw Error('Enable WebGL 2 to use the CT comparison.');
  const ct = await loadCT();
  const ui = createUI();
  const state = {
    zoom: 1,
    pan: [
      [0, 0],
      [0, 0],
      [0, 0],
    ],
  };
  const masks = new Map();
  const views = [
    createView(ui.raw, 2, ct, state, ui, true),
    createView(ui.smoothView, 2, ct, state, ui),
  ];
  const instructions = ui.timing.textContent;
  let version = 0;
  function updateControls() {
    ui.strength.disabled = !ui.smooth.checked;
    ui.strengthValue.textContent = ui.smooth.checked
      ? ui.strength.value + '%'
      : 'Off';
    ui.widthValue.textContent = ui.width.value;
    ui.fillValue.textContent = ui.fill.value + '%';
    ui.zoomValue.textContent = ui.zoom.value + '%';
    ui.diameterValue.textContent = ui.diameter.value + ' mm';
    ui.smoothView.parentElement.querySelector('b').textContent = ui.smooth
      .checked
      ? 'Axial · Smooth'
      : 'Axial · Voxel edges';
  }
  function render(extent) {
    version++;
    if (ui.timing.textContent !== instructions) {
      ui.timing.textContent = instructions;
      views.forEach((v) => {
        v.time.textContent = '';
      });
    }
    for (const v of views) v.draw(extent);
  }
  function fit() {
    state.zoom = 1;
    ui.zoom.value = 100;
    updateControls();
    state.pan = [
      [0, 0],
      [0, 0],
      [0, 0],
    ];
  }
  function zoomTo(n, axis, dx = 0, dy = 0) {
    ui.zoom.value = n;
    const zoom = +ui.zoom.value / 100;
    for (let i = 0; i < 3; i++) {
      const x = i === axis ? dx : 0,
        y = i === axis ? dy : 0;
      const [a, b] = state.pan[i];
      state.pan[i] = [
        x + ((a - x) * zoom) / state.zoom,
        y + ((b - y) * zoom) / state.zoom,
      ];
    }
    state.zoom = zoom;
    ui.zoomValue.textContent = ui.zoom.value + '%';
    render();
  }
  const editing = edit(state, ui, views, render, zoomTo);
  function sample() {
    editing.end();
    editing.hide();
    const name = ui.mask.value;
    if (!masks.has(name)) {
      const labels = createLabelMapFromImage(
        ct,
        name === 'official' ? 2 : 1,
        name
      );
      const pixels = labels.getPointData().getScalars().getData();
      // Start inside a lung for the CT preset and at the center of the sphere for the shapes.
      const focus = name === 'official' ? [0.5, 0.5, 0.5] : [0.74, 0.51, 0.54];
      const cross = labels
        .getDimensions()
        .map((size, i) => Math.floor(size * focus[i]));
      masks.set(name, {
        labels,
        pixels,
        initial: pixels.slice(),
        cross,
        undo: [],
        redo: [],
      });
    }
    state.mask = masks.get(name);
    const info = {
      lungs: 'CT threshold · illustrative mask',
      official: 'Sphere, cube and cylinder',
      blank: 'Paint labels 1, 2 and 3',
    };
    ui.info.textContent =
      state.mask.labels.getDimensions().join(' × ') + '  ·  ' + info[name];
    views.forEach((v) => v.setLabel(state.mask.labels));
    editing.history();
    fit();
    render();
  }
  if (['lungs', 'official', 'blank'].includes(params.get('sample')))
    ui.mask.value = params.get('sample');
  ui.mask.onchange = sample;
  sample();
  // Read all layout information before changing the canvases or readouts.
  function resize() {
    views.forEach((v) => v.measure());
    render();
  }
  const observer = new ResizeObserver(resize);
  window.addEventListener('resize', resize);
  window.addEventListener(
    'scroll',
    () => views.forEach((v) => v.measure()),
    true
  );
  function register(v) {
    observer.observe(v.container);
    editing.bind(v);
  }
  views.forEach(register);
  function layout(four) {
    editing.end();
    editing.hide();
    ui.two.setAttribute('aria-pressed', String(!four));
    ui.four.setAttribute('aria-pressed', String(four));
    ui.grid.classList.toggle('quad', four);
    if (four && views.length === 2) {
      for (const v of [
        createView(ui.front, 1, ct, state, ui),
        createView(ui.side, 0, ct, state, ui),
      ]) {
        views.push(v);
        v.setLabel(state.mask.labels);
        register(v);
      }
    }
    fit();
    resize();
  }
  ui.two.onclick = () => layout(false);
  ui.four.onclick = () => layout(true);
  layout(params.get('views') !== '2');
  ui.zoom.oninput = () => zoomTo(ui.zoom.value);
  ui.fit.onclick = () => {
    fit();
    render();
  };
  for (const el of [ui.strength, ui.smooth, ui.width, ui.fill, ui.diameter])
    el.oninput = () => {
      updateControls();
      render();
    };
  ui.test.onclick = async () => {
    ui.test.disabled = true;
    const id = version;
    try {
      const pair = await measure(views.slice(0, 2), () => id === version);
      pair.forEach((ms, i) => {
        views[i].time.textContent = ms.toFixed(2) + ' ms';
      });
      ui.timing.textContent =
        'Axial panes · Median of 21 GPU redraws · ' +
        views[0].view.getSize().join(' × ') +
        ' pixels each';
    } catch (e) {
      ui.timing.textContent = e.message;
    } finally {
      ui.test.disabled = false;
    }
  };
  window.ctDemo = { ct, views, state, render };
}

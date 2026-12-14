import '@kitware/vtk.js/Rendering/OpenGL/Camera';
import '@kitware/vtk.js/Rendering/OpenGL/Renderer';
import '@kitware/vtk.js/Rendering/OpenGL/ImageResliceMapper';
import '@kitware/vtk.js/Rendering/OpenGL/ImageSlice';
import vtkRenderWindow from '@kitware/vtk.js/Rendering/Core/RenderWindow';
import vtkOpenGLRenderWindow from '@kitware/vtk.js/Rendering/OpenGL/RenderWindow';
import vtkRenderer from '@kitware/vtk.js/Rendering/Core/Renderer';
import vtkImageResliceMapper from '@kitware/vtk.js/Rendering/Core/ImageResliceMapper';
import vtkImageSlice from '@kitware/vtk.js/Rendering/Core/ImageSlice';
import vtkPlane from '@kitware/vtk.js/Common/DataModel/Plane';
import { createProperties } from './labelmap';

// Axes in physical LPS space. The comparison always uses an identical
// plane, focal point, CT and label texture for its two axial cameras.
const axes = [
  { normal: [1, 0, 0], up: [0, 0, 1], right: [0, 1, 0], u: 1, v: 2 },
  { normal: [0, -1, 0], up: [0, 0, 1], right: [1, 0, 0], u: 0, v: 2 },
  { normal: [0, 0, -1], up: [0, -1, 0], right: [1, 0, 0], u: 0, v: 1 },
];

export function createView(container, axis, ct, state, ui, reference = false) {
  const { normal, up, right, u, v } = axes[axis];
  const renderer = vtkRenderer.newInstance({ background: [0, 0, 0] });
  const renderWindow = vtkRenderWindow.newInstance();
  const view = vtkOpenGLRenderWindow.newInstance();
  renderWindow.addRenderer(renderer);
  renderWindow.addView(view);
  view.setContainer(container);
  const mapper = vtkImageResliceMapper.newInstance();
  const plane = vtkPlane.newInstance();
  plane.setNormal(...normal);
  mapper.setSlicePlane(plane);
  mapper.setInputData(ct);
  const { bgPpty, labelPpty, labelOfun } = createProperties();
  bgPpty.setInterpolationTypeToLinear();
  bgPpty.setColorWindow(1550);
  bgPpty.setColorLevel(-380);
  const actor = vtkImageSlice.newInstance();
  actor.setMapper(mapper);
  actor.setProperty(0, bgPpty);
  actor.setProperty(1, labelPpty);
  renderer.addActor(actor);
  const camera = renderer.getActiveCamera();
  camera.setParallelProjection(true);
  camera.setViewUp(...up);
  const slider = container.parentElement.querySelector('input');
  const readout = container.parentElement.querySelector('output');
  const pointer = container.querySelector('.pointer');
  const cursor = container.querySelector('.cursor');
  const time = container.parentElement.querySelector('.time');
  const dims = ct.getDimensions(),
    spacing = ct.getSpacing();
  const center = ct.getCenter();
  let lastFill = -1;
  let scale = 1,
    target = center;
  function setLabel(labels) {
    labelPpty.setUpdatedExtents([]);
    if (mapper.getNumberOfInputPorts() === 1) mapper.addInputData(labels);
    else mapper.setInputData(labels, 1);
    slider.max = labels.getDimensions()[axis];
  }
  let bounds;
  let w = 0;
  let h = 0;
  function measure() {
    bounds = container.getBoundingClientRect();
    w = container.clientWidth;
    h = container.clientHeight;
  }
  function point(e) {
    const x = (e.clientX - bounds.left - bounds.width / 2) / scale;
    const y = (e.clientY - bounds.top - bounds.height / 2) / scale;
    const world = target.map((c, i) => c + x * right[i] - y * up[i]);
    const ijk = state.mask.labels
      .worldToIndex(world, [0, 0, 0])
      .map(Math.round);
    ijk[axis] = state.mask.cross[axis];
    return ijk;
  }
  function showCursor(ijk, active, color) {
    pointer.hidden = true;
    cursor.hidden = true;
    if (!ijk || !w) return;
    const { labels, cross } = state.mask;
    if (ijk[axis] !== cross[axis]) return;
    const world = labels.indexToWorld(ijk, [0, 0, 0]);
    const ring = active === axis;
    const c = ring ? pointer : cursor;
    c.hidden = false;
    c.style.left = w / 2 + (world[u] - target[u]) * right[u] * scale + 'px';
    c.style.top = h / 2 - (world[v] - target[v]) * up[v] * scale + 'px';
    if (ring) {
      c.style.width = c.style.height = ui.diameter.value * scale + 'px';
      c.style.color = color;
    }
  }
  function draw(extent) {
    if (!w || !h) return;
    const { labels, cross } = state.mask;
    const dpr = window.devicePixelRatio || 1;
    view.setSize(Math.round(w * dpr), Math.round(h * dpr));
    const origin = labels.indexToWorld(cross, [0, 0, 0]);
    // Moving the crosshair within this plane leaves its geometry unchanged.
    plane.setOrigin(
      ...center.map((value, i) => (i === axis ? origin[i] : value))
    );
    scale =
      Math.min(w / (dims[u] * spacing[u]), h / (dims[v] * spacing[v])) *
      state.zoom;
    const [dx, dy] = state.pan[axis];
    target = Array.from(center, (value, i) =>
      i === axis ? origin[i] : value + (-dx * right[i] + dy * up[i]) / scale
    );
    camera.setPosition(...target.map((x, i) => x + normal[i] * 650));
    camera.setFocalPoint(...target);
    camera.setParallelScale(h / (2 * scale));
    camera.setClippingRange(1, 1300);
    labelPpty.setLabelOutlineSmoothing(
      !reference && ui.smooth.checked ? ui.strength.value / 100 : 0
    );
    if (labelPpty.getLabelOutlineThicknessByReference()[0] !== +ui.width.value)
      labelPpty.setLabelOutlineThickness([+ui.width.value]);
    const fill = ui.fill.value / 100;
    if (lastFill !== fill) {
      for (let i = 1; i <= 3; i++) labelOfun.addPoint(i, fill);
      lastFill = fill;
    }
    const slice = cross[axis] + 1;
    if (+slider.value !== slice) slider.value = slice;
    const text = slice + ' / ' + slider.max;
    if (readout.textContent !== text) readout.textContent = text;
    if (extent) labelPpty.setUpdatedExtents([extent]);
    renderWindow.render();
  }
  return {
    view,
    renderWindow,
    renderer,
    actor,
    mapper,
    plane,
    labelPpty,
    container,
    axis,
    u,
    v,
    measure,
    point,
    draw,
    setLabel,
    slider,
    showCursor,
    time,
  };
}

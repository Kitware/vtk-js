import { it, expect } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';

import 'vtk.js/Sources/Rendering/Misc/RenderingAPIs';
import vtkRenderWindow from 'vtk.js/Sources/Rendering/Core/RenderWindow';
import vtkRenderer from 'vtk.js/Sources/Rendering/Core/Renderer';
import vtkRTAnalyticSource from 'vtk.js/Sources/Filters/Sources/RTAnalyticSource';
import vtkImageMapper from 'vtk.js/Sources/Rendering/Core/ImageMapper';
import vtkMapper from 'vtk.js/Sources/Rendering/Core/Mapper';
import vtkActor from 'vtk.js/Sources/Rendering/Core/Actor';
import vtkImageSlice from 'vtk.js/Sources/Rendering/Core/ImageSlice';
import vtkCellPicker from 'vtk.js/Sources/Rendering/Core/CellPicker';
import vtkPolyData from 'vtk.js/Sources/Common/DataModel/PolyData';
import { areEquals } from 'vtk.js/Sources/Common/Core/Math';

const { SlicingMode } = vtkImageMapper;

it('Test vtkCellPicker image mapper', () => {
  // Create some control UI
  const gc = testUtils.createGarbageCollector();
  const container = document.querySelector('body');
  const renderWindowContainer = gc.registerDOMElement(
    document.createElement('div')
  );
  container.appendChild(renderWindowContainer);

  // create what we will view
  const renderWindow = gc.registerResource(vtkRenderWindow.newInstance());
  const renderer = gc.registerResource(vtkRenderer.newInstance());
  renderWindow.addRenderer(renderer);

  // create what we will view
  const rtSource = vtkRTAnalyticSource.newInstance();
  rtSource.setWholeExtent(0, 200, 0, 200, 0, 200);
  rtSource.setCenter(100, 100, 100);
  rtSource.setStandardDeviation(0.3);

  const mapper = gc.registerResource(vtkImageMapper.newInstance());
  mapper.setInputConnection(rtSource.getOutputPort());
  mapper.setSlicingMode(SlicingMode.K);
  mapper.setSlice(12);

  const actor = gc.registerResource(vtkImageSlice.newInstance());
  actor.getProperty().setColorWindow(100);
  actor.getProperty().setColorLevel(50);
  actor.setMapper(mapper);

  renderer.addActor(actor);

  // now create something to view it, in this case webgl
  const glwindow = gc.registerResource(renderWindow.newAPISpecificView());
  glwindow.setContainer(renderWindowContainer);
  renderWindow.addView(glwindow);
  glwindow.setSize(400, 400);

  renderWindow.render();

  // Test picker
  const picker = vtkCellPicker.newInstance();

  const p = [165, 176, 0];
  picker.pick(p, renderer);

  const actors = picker.getActors();
  expect(actors.length).toBe(1);
  expect(actors[0]).toBe(actor);

  const positions = picker.getPickedPositions();
  expect(positions.length).toBe(1);
  const xyz = positions[0];
  const expectedPosition = [64.33654020304944, 75.54505613923392, 12.0];
  expect(areEquals(xyz, expectedPosition)).toBeTruthy();

  const ijk = picker.getCellIJK();
  expect(ijk[0]).toBe(64);
  expect(ijk[1]).toBe(75);
  expect(ijk[2], 'Make sure the class definition exists').toBe(12);

  gc.releaseResources();
});

it('Test vtkCellPicker instance', () => {
  expect(vtkCellPicker).toBeTruthy();
  const instance = vtkCellPicker.newInstance();
  expect(instance).toBeTruthy();
});

it('Test vtkCellPicker on triangles', () => {
  // Create some control UI
  const gc = testUtils.createGarbageCollector();
  const container = document.querySelector('body');
  const renderWindowContainer = gc.registerDOMElement(
    document.createElement('div')
  );
  container.appendChild(renderWindowContainer);

  // Setup window
  const renderWindow = gc.registerResource(vtkRenderWindow.newInstance());
  const renderer = gc.registerResource(vtkRenderer.newInstance());
  renderWindow.addRenderer(renderer);

  // Create what we will view
  const points = Float32Array.from([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
  const polys = new Float32Array([3, 0, 1, 2, 3, 0, 2, 3]);
  const polyData = vtkPolyData.newInstance();
  polyData.getPoints().setData(points);
  polyData.getPolys().setData(polys);

  const mapper = gc.registerResource(vtkMapper.newInstance());
  mapper.setInputData(polyData);
  const actor = gc.registerResource(vtkActor.newInstance());
  actor.setMapper(mapper);

  renderer.addActor(actor);

  // now create something to view it, in this case webgl
  const glwindow = gc.registerResource(renderWindow.newAPISpecificView());
  glwindow.setContainer(renderWindowContainer);
  renderWindow.addView(glwindow);
  glwindow.setSize(400, 400);

  renderer.resetCamera();
  renderWindow.render();

  // Test picker
  const picker = vtkCellPicker.newInstance();

  const p = [125, 200, 0];
  picker.pick(p, renderer);

  const actors = picker.getActors();

  expect(actors.length).toBe(1);
  expect(actors[0]).toBe(actor);

  const positions = picker.getPickedPositions();
  expect(positions.length).toBe(1);
  const xyz = positions[0];
  const expectedPosition = [0.22548094716167097, 0.5, 0];
  expect(areEquals(xyz, expectedPosition)).toBeTruthy();

  gc.releaseResources();
});

it('Test vtkCellPicker on quads', () => {
  // Create some control UI
  const gc = testUtils.createGarbageCollector();
  const container = document.querySelector('body');
  const renderWindowContainer = gc.registerDOMElement(
    document.createElement('div')
  );
  container.appendChild(renderWindowContainer);

  // Setup window
  const renderWindow = gc.registerResource(vtkRenderWindow.newInstance());
  const renderer = gc.registerResource(vtkRenderer.newInstance());
  renderWindow.addRenderer(renderer);

  // Create what we will view
  const points = Float32Array.from([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
  const polys = new Float32Array([4, 0, 1, 2, 3]);
  const polyData = gc.registerResource(vtkPolyData.newInstance());
  polyData.getPoints().setData(points);
  polyData.getPolys().setData(polys);

  const mapper = gc.registerResource(vtkMapper.newInstance());
  mapper.setInputData(polyData);
  const actor = gc.registerResource(vtkActor.newInstance());
  actor.setMapper(mapper);

  renderer.addActor(actor);

  // now create something to view it, in this case webgl
  const glwindow = gc.registerResource(renderWindow.newAPISpecificView());
  glwindow.setContainer(renderWindowContainer);
  renderWindow.addView(glwindow);
  glwindow.setSize(400, 400);

  renderer.resetCamera();
  renderWindow.render();

  // Test picker
  const picker = vtkCellPicker.newInstance();

  const p = [125, 200, 0];
  picker.pick(p, renderer);
  const actors = picker.getActors();

  expect(actors.length).toBe(1);
  expect(actors[0]).toBe(actor);

  const positions = picker.getPickedPositions();
  expect(positions.length).toBe(1);
  const xyz = positions[0];
  const expectedPosition = [0.22548094716167097, 0.5, 0];
  expect(areEquals(xyz, expectedPosition)).toBeTruthy();

  gc.releaseResources();
});

// Render a mesh in the plane z = 0, seen from +z, and return a function that
// picks at a position of that plane.
function createPickScene(gc, points, cells) {
  const renderWindow = gc.registerResource(vtkRenderWindow.newInstance());
  const renderer = gc.registerResource(vtkRenderer.newInstance());
  renderWindow.addRenderer(renderer);
  const view = gc.registerResource(renderWindow.newAPISpecificView());
  view.setContainer(testUtils.createRenderContainer(gc, 300));
  view.setSize(300, 300);
  renderWindow.addView(view);

  const polyData = gc.registerResource(vtkPolyData.newInstance());
  polyData.getPoints().setData(Float32Array.from(points), 3);
  Object.entries(cells).forEach(([type, values]) =>
    polyData.get(type)[type].setData(Uint32Array.from(values))
  );
  const mapper = gc.registerResource(vtkMapper.newInstance());
  mapper.setInputData(polyData);
  const actor = gc.registerResource(vtkActor.newInstance());
  actor.setMapper(mapper);
  renderer.addActor(actor);
  renderer.resetCamera();
  renderWindow.render();

  const picker = gc.registerResource(
    vtkCellPicker.newInstance({ tolerance: 0.001 })
  );
  const pickAt = (x, y) => {
    const [displayX, displayY] = view.worldToDisplay(x, y, 0, renderer);
    picker.pick([displayX, displayY, 0], renderer);
    return picker;
  };
  return { pickAt, polyData };
}

const PENTAGON = [-1, -1, 0, 1, -1, 0, 1.5, 0.5, 0, 0, 1.5, 0, -1.5, 0.5, 0];

it('Test vtkCellPicker on a polygon', () => {
  const gc = testUtils.createGarbageCollector();
  const { pickAt } = createPickScene(gc, PENTAGON, {
    polys: [5, 0, 1, 2, 3, 4],
  });

  const picker = pickAt(0.1, 1.2);
  expect(picker.getCellId()).toBe(0);
  expect(picker.getPointId()).toBe(3);
  expect(areEquals(picker.getMapperPosition(), [0.1, 1.2, 0])).toBeTruthy();

  pickAt(1.2, 1.2);
  expect(picker.getCellId()).toBe(-1);
  expect(picker.getPointId()).toBe(-1);
  expect(picker.getActors()).toHaveLength(0);

  gc.releaseResources();
});

it('Test vtkCellPicker on a concave polygon', () => {
  const gc = testUtils.createGarbageCollector();
  // An L shape
  const { pickAt } = createPickScene(
    gc,
    [0, 0, 0, 2, 0, 0, 2, 1, 0, 1, 1, 0, 1, 2, 0, 0, 2, 0],
    { polys: [6, 0, 1, 2, 3, 4, 5] }
  );

  expect(pickAt(1.7, 0.3).getCellId()).toBe(0);
  expect(pickAt(0.3, 1.7).getCellId()).toBe(0);
  expect(pickAt(1.5, 1.5).getCellId()).toBe(-1);

  gc.releaseResources();
});

it('Test vtkCellPicker on triangle strips', () => {
  const gc = testUtils.createGarbageCollector();
  // Two strips of two triangles. The points of the second one do not start at 0.
  const { pickAt } = createPickScene(
    gc,
    [0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 2, 0, 0, 2, 1, 0, 3, 0, 0, 3, 1, 0],
    { strips: [4, 0, 1, 2, 3, 4, 4, 5, 6, 7] }
  );

  let picker = pickAt(0.1, 0.1);
  expect(picker.getCellId()).toBe(0);
  expect(picker.getPointId()).toBe(0);
  picker = pickAt(0.9, 0.8);
  expect(picker.getCellId()).toBe(0);
  expect(picker.getPointId()).toBe(3);
  picker = pickAt(2.9, 0.8);
  expect(picker.getCellId()).toBe(1);
  expect(picker.getPointId()).toBe(7);
  expect(areEquals(picker.getMapperPosition(), [2.9, 0.8, 0])).toBeTruthy();
  expect(pickAt(1.5, 0.5).getCellId()).toBe(-1);

  gc.releaseResources();
});

it('Test vtkCellPicker on the hit segment of a polyline', () => {
  const gc = testUtils.createGarbageCollector();
  const { pickAt } = createPickScene(gc, [0, 0, 0, 1, 0, 0, 1, 1, 0, 2, 1, 0], {
    lines: [4, 0, 1, 2, 3],
  });

  const expectPick = (x, y, pointId) => {
    const picker = pickAt(x, y);
    expect(picker.getCellId()).toBe(0);
    expect(picker.getPointId()).toBe(pointId);
    expect(areEquals(picker.getMapperPosition(), [x, y, 0])).toBeTruthy();
  };
  expectPick(0.2, 0, 0);
  expectPick(1, 0.8, 2);
  expectPick(1.9, 1, 3);

  gc.releaseResources();
});

it('Test vtkCellPicker on a mesh with several types of cells', () => {
  const gc = testUtils.createGarbageCollector();
  // A line, a triangle, a quad, a pentagon and a strip, from left to right
  const { pickAt } = createPickScene(
    gc,
    [
      0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 0, 0, 2, 1, 0, 3, 0, 0, 4, 0, 0, 4, 1, 0, 3,
      1, 0, 5, 0, 0, 6, 0, 0, 6, 1, 0, 5.5, 1.5, 0, 5, 1, 0, 7, 0, 0, 7, 1, 0,
      8, 0, 0,
    ],
    {
      lines: [2, 0, 1],
      polys: [3, 2, 3, 4, 4, 5, 6, 7, 8, 5, 9, 10, 11, 12, 13],
      strips: [3, 14, 15, 16],
    }
  );

  const expectPick = (x, y, cellId, pointId) => {
    const picker = pickAt(x, y);
    expect(picker.getCellId()).toBe(cellId);
    expect(picker.getPointId()).toBe(pointId);
  };
  expectPick(0, 0.9, 0, 1);
  expectPick(1.9, 0.8, 1, 4);
  expectPick(3.9, 0.8, 2, 7);
  expectPick(5.5, 1.4, 3, 12);
  expectPick(7.1, 0.8, 4, 15);

  gc.releaseResources();
});

it('Test vtkCellPicker after the cells changed', () => {
  const gc = testUtils.createGarbageCollector();
  const { pickAt, polyData } = createPickScene(gc, PENTAGON, {
    polys: [5, 0, 1, 2, 3, 4],
  });
  expect(pickAt(0, 0).getCellId()).toBe(0);

  // The same surface as a triangle strip
  polyData.getPolys().setData(new Uint32Array());
  polyData.getStrips().setData(Uint32Array.from([5, 0, 1, 4, 2, 3]));
  polyData.modified();

  const picker = pickAt(0.1, 1.2);
  expect(picker.getCellId()).toBe(0);
  expect(picker.getPointId()).toBe(3);

  gc.releaseResources();
});

import { it, expect } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';

import 'vtk.js/Sources/Rendering/Misc/RenderingAPIs';
import vtkRenderWindow from 'vtk.js/Sources/Rendering/Core/RenderWindow';
import vtkRenderWindowInteractor from 'vtk.js/Sources/Rendering/Core/RenderWindowInteractor';
import vtkRenderer from 'vtk.js/Sources/Rendering/Core/Renderer';
import vtkRTAnalyticSource from 'vtk.js/Sources/Filters/Sources/RTAnalyticSource';
import vtkImageMapper from 'vtk.js/Sources/Rendering/Core/ImageMapper';
import vtkMapper from 'vtk.js/Sources/Rendering/Core/Mapper';
import vtkActor from 'vtk.js/Sources/Rendering/Core/Actor';
import vtkImageSlice from 'vtk.js/Sources/Rendering/Core/ImageSlice';
import vtkCellPicker from 'vtk.js/Sources/Rendering/Core/CellPicker';
import vtkVolume from 'vtk.js/Sources/Rendering/Core/Volume';
import vtkVolumeMapper from 'vtk.js/Sources/Rendering/Core/VolumeMapper';
import vtkPolyData from 'vtk.js/Sources/Common/DataModel/PolyData';
import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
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
  expect(areEquals(picker.getMapperPosition(), expectedPosition)).toBeTruthy();
  expect(areEquals(picker.getPickPosition(), expectedPosition)).toBeTruthy();
  expect(picker.getMapperNormal()).toEqual([0, 0, 1]);
  expect(picker.getPickNormal()).toEqual([0, 0, 1]);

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

function createTriangleScene(gc) {
  const renderWindow = gc.registerResource(vtkRenderWindow.newInstance());
  const renderer = gc.registerResource(vtkRenderer.newInstance());
  renderWindow.addRenderer(renderer);
  const view = gc.registerResource(renderWindow.newAPISpecificView());
  view.setContainer(testUtils.createRenderContainer(gc, 300));
  view.setSize(300, 300);
  renderWindow.addView(view);

  const polyData = gc.registerResource(vtkPolyData.newInstance());
  polyData
    .getPoints()
    .setData(Float32Array.from([-1, -1, 0, 1, -1, 0, 0, 1, 0]), 3);
  polyData.getPolys().setData(Uint32Array.from([3, 0, 1, 2]));
  const mapper = gc.registerResource(vtkMapper.newInstance());
  mapper.setInputData(polyData);
  const actor = gc.registerResource(vtkActor.newInstance());
  actor.setMapper(mapper);
  renderer.addActor(actor);

  const picker = gc.registerResource(vtkCellPicker.newInstance());
  return { renderWindow, renderer, actor, polyData, picker };
}

it('picks a translated and rotated triangle without point normals', () => {
  const gc = testUtils.createGarbageCollector();
  const { renderWindow, renderer, actor, picker } = createTriangleScene(gc);
  actor.setPosition(10, 0, 0);
  actor.rotateY(45);
  renderer.resetCamera();
  renderWindow.render();

  picker.pick([150, 150, 0], renderer);

  expect(picker.getCellId()).toBe(0);
  expect(areEquals(picker.getMapperPosition(), [0, 0, 0])).toBeTruthy();
  expect(areEquals(picker.getPickPosition(), [10, 0, 0])).toBeTruthy();
  expect(areEquals(picker.getMapperNormal(), [0, 0, 1])).toBeTruthy();
  const expectedNormal = [Math.SQRT1_2, 0, Math.SQRT1_2];
  expect(areEquals(picker.getPickNormal(), expectedNormal)).toBeTruthy();

  gc.releaseResources();
});

it('transforms interpolated normals with the inverse transpose', () => {
  const gc = testUtils.createGarbageCollector();
  const { renderWindow, renderer, actor, polyData, picker } =
    createTriangleScene(gc);
  const normals = vtkDataArray.newInstance({
    numberOfComponents: 3,
    values: Float32Array.from([1, 0, 0, 1, 0, 0, 0, 0, 1]),
  });
  polyData.getPointData().setNormals(gc.registerResource(normals));
  actor.setScale(2, 1, 1);
  renderer.resetCamera();
  renderWindow.render();

  picker.pick3DPoint([0.5, 0, 1, 1], [0.5, 0, -1, 1], renderer);

  expect(areEquals(picker.getMapperPosition(), [0.25, 0, 0])).toBeTruthy();
  expect(areEquals(picker.getPickPosition(), [0.5, 0, 0])).toBeTruthy();
  // At y = 0, the two base vertices together have the same weight as the tip.
  const mapperNormal = [Math.SQRT1_2, 0, Math.SQRT1_2];
  const worldNormal = [1 / Math.sqrt(5), 0, 2 / Math.sqrt(5)];
  expect(areEquals(picker.getMapperNormal(), mapperNormal)).toBeTruthy();
  expect(areEquals(picker.getPickNormal(), worldNormal)).toBeTruthy();

  gc.releaseResources();
});

it('replaces a farther triangle hit with a translated volume hit', () => {
  const gc = testUtils.createGarbageCollector();
  const { renderWindow, renderer, actor, polyData, picker } =
    createTriangleScene(gc);
  // Reverse the winding so the triangle's normal points along -Z.
  polyData.getPolys().setData(Uint32Array.from([3, 2, 1, 0]));
  const source = gc.registerResource(vtkRTAnalyticSource.newInstance());
  source.setWholeExtent(0, 2, 0, 2, 0, 2);
  const mapper = gc.registerResource(vtkVolumeMapper.newInstance());
  mapper.setInputConnection(source.getOutputPort());
  const volume = gc.registerResource(vtkVolume.newInstance());
  volume.setMapper(mapper);
  volume.setPosition(-1, -1, 1);
  renderer.addVolume(volume);
  const interactor = gc.registerResource(
    vtkRenderWindowInteractor.newInstance()
  );
  interactor.setView(renderWindow.getViews()[0]);
  renderer.resetCamera();
  renderWindow.render();

  picker.setPickFromList(true);
  picker.setPickList([actor, volume]);
  picker.pick3DPoint([0, 0, 5, 1], [0, 0, -1, 1], renderer);

  expect(picker.getActors()[0]).toBe(volume);
  expect(picker.getActors()[1]).toBe(actor);
  const [hit] = picker.getPickedPositions();
  expect(areEquals(picker.getPickPosition(), hit)).toBeTruthy();
  const mapperHit = [1, 1, hit[2] - 1];
  expect(areEquals(picker.getMapperPosition(), mapperHit)).toBeTruthy();
  expect(picker.getMapperNormal()).toEqual([0, 0, 1]);
  expect(picker.getPickNormal()).toEqual([0, 0, 1]);

  gc.releaseResources();
});

it('faces the camera on off-center perspective and parallel misses', () => {
  const gc = testUtils.createGarbageCollector();
  const { renderWindow, renderer, picker } = createTriangleScene(gc);
  const camera = renderer.getActiveCamera();
  camera.setPosition(3, 0, 4);
  camera.setFocalPoint(0, 0, 0);
  camera.setViewAngle(90);
  camera.setParallelScale(5);
  renderWindow.render();

  // At half the distance from the center to the top, the ray hits y = 2.5
  // on the focal plane, above the triangle.
  const selection = [150, 225, 0];
  picker.pick(selection, renderer);
  expect(picker.getActors()).toHaveLength(0);
  const length = Math.hypot(3, 2.5, 4);
  const normal = [3 / length, -2.5 / length, 4 / length];
  expect(areEquals(picker.getPickNormal(), normal)).toBeTruthy();

  camera.setParallelProjection(true);
  picker.pick(selection, renderer);
  expect(picker.getActors()).toHaveLength(0);
  expect(areEquals(picker.getPickNormal(), [0.6, 0, 0.8])).toBeTruthy();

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

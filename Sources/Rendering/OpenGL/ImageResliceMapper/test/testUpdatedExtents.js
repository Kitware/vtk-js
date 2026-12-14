import { expect, it, vi } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';
import { createTrackedRenderView } from 'vtk.js/Sources/Testing/renderTestUtils';
import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkImageData from 'vtk.js/Sources/Common/DataModel/ImageData';
import vtkPiecewiseFunction from 'vtk.js/Sources/Common/DataModel/PiecewiseFunction';
import vtkColorTransferFunction from 'vtk.js/Sources/Rendering/Core/ColorTransferFunction';
import vtkPlane from 'vtk.js/Sources/Common/DataModel/Plane';
import vtkImageResliceMapper from 'vtk.js/Sources/Rendering/Core/ImageResliceMapper';
import vtkImageSlice from 'vtk.js/Sources/Rendering/Core/ImageSlice';
import vtkVolume from 'vtk.js/Sources/Rendering/Core/Volume';
import vtkImageProperty from 'vtk.js/Sources/Rendering/Core/ImageProperty';
import vtkVolumeMapper from 'vtk.js/Sources/Rendering/Core/VolumeMapper';

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'patches reslice textures without a volume scan or a second upload on navigation',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { renderer, renderWindow, view } = createTrackedRenderView(gc);
    const gl = view.getContext();
    const image = gc.registerResource(vtkImageData.newInstance());
    image.setDimensions(8, 8, 8);
    const values = new Uint8Array(8 ** 3).fill(2);
    const scalars = gc.registerResource(vtkDataArray.newInstance({ values }));
    image.getPointData().setScalars(scalars);
    const plane = gc.registerResource(vtkPlane.newInstance());
    plane.setNormal(0, 0, 1);
    const mapper = gc.registerResource(vtkImageResliceMapper.newInstance());
    mapper.setInputData(image);
    mapper.setSlicePlane(plane);
    const actor = gc.registerResource(vtkImageSlice.newInstance());
    actor.setMapper(mapper);
    const property = actor.getProperty();
    const extent = [1, 1, 0, 0, 0, 0];
    // The producer can start editing before the first render.
    property.setUpdatedExtents([extent]);
    renderer.addActor(actor);
    renderer.resetCamera();
    renderWindow.render();
    const texture = () => view.getGraphicsResourceForObject(scalars).oglObject;
    const first = texture();
    expect(first.getHandle()).toBeTruthy();
    expect(property.getUpdatedExtents()).toEqual([]);

    const ranges = vi.spyOn(vtkDataArray, 'computeRange');
    const patch = vi.spyOn(gl, 'texSubImage3D');
    const upload = vi.spyOn(gl, 'texImage3D');
    values[1] = 9;
    scalars.dataChange();
    property.addUpdatedExtent(extent);
    values[6] = 5;
    scalars.dataChange();
    property.addUpdatedExtent([6, 6, 0, 0, 0, 0]);
    renderWindow.render();
    expect(ranges).toHaveBeenCalledTimes(1);
    expect(ranges.mock.calls[0][0]).toHaveLength(8 * 8);
    expect(patch.mock.calls.map((args) => args.slice(2, 8))).toEqual([
      [1, 0, 0, 1, 1, 1],
      [6, 0, 0, 1, 1, 1],
    ]);
    expect(property.getUpdatedExtents()).toEqual([]);
    plane.setOrigin(0, 0, 1);
    renderWindow.render();
    expect(texture()).toBe(first);
    expect(patch).toHaveBeenCalledTimes(2);
    expect(upload).not.toHaveBeenCalled();
    expect(ranges).toHaveBeenCalledTimes(1);
    ranges.mockRestore();

    // Changing the CPU buffer before the first metadata read must not
    // change the descriptor of the texture already on the GPU.
    values[1] = 2;
    scalars.dataChange();
    const snapshot = first.getVolumeInfo();
    expect(snapshot.dataComputedScale).toEqual([7]);
    expect(snapshot.dataComputedOffset).toEqual([2]);
    values[1] = 9;
    scalars.dataChange();
    property.addUpdatedExtent(extent);
    renderWindow.render();

    // A projection using the same texture needs the actual scalar range.
    const volume = gc.registerResource(vtkVolume.newInstance());
    const projection = gc.registerResource(vtkVolumeMapper.newInstance());
    projection.setInputData(image);
    projection.setBlendModeToMaximumIntensity();
    volume.setMapper(projection);
    renderer.addVolume(volume);
    renderer.resetCamera();
    renderWindow.render();
    expect(
      view.getViewNodeFor(projection).get('scalarTextures').scalarTextures[0]
    ).toBe(first);
    expect(texture()).toBe(first);
    const info = first.getVolumeInfo();
    expect(info.scale).toEqual([255]);
    expect(info.dataComputedScale).toEqual([7]);
    expect(info.dataComputedOffset).toEqual([2]);
    expect(scalars.getRange()).toEqual([2, 9]);
    values[1] = 2;
    values[6] = 2;
    scalars.dataChange();
    property.setUpdatedExtents([[1, 6, 0, 0, 0, 0]]);
    renderWindow.render();
    expect(texture()).toBe(first);
    expect(texture().getVolumeInfo().dataComputedScale).toEqual([1]);
    expect(snapshot.dataComputedScale).toEqual([7]);
    expect(gl.getError()).toBe(gl.NO_ERROR);
    gc.releaseResources();
  }
);

it('replaces a dirty list or explicitly queues a copied extent', () => {
  const property = vtkImageProperty.newInstance();
  const bounds = [1, 1, 0, 0, 0, 0];
  property.setUpdatedExtents([bounds]);
  bounds[0] = 3;
  bounds[1] = 3;
  expect(property.addUpdatedExtent(bounds)).toBe(true);
  expect(property.addUpdatedExtent(bounds)).toBe(false);
  expect(property.getUpdatedExtents()).toEqual([[1, 1, 0, 0, 0, 0], bounds]);
  property.setUpdatedExtents([bounds]);
  expect(property.getUpdatedExtents()).toEqual([bounds]);
  property.setUpdatedExtents([]);
  expect(property.getUpdatedExtents()).toEqual([]);
  property.addUpdatedExtent(bounds);
  property.setUpdatedExtents(null);
  expect(property.getUpdatedExtents()).toEqual([]);
  property.addUpdatedExtent(bounds);
  property.setUpdatedExtents(undefined);
  expect(property.getUpdatedExtents()).toEqual([]);
  property.delete();
});
const size = 21;
const pixels = 210;

function linkedScene(gc) {
  const depth = 3;
  const { renderer, renderWindow, view } = createTrackedRenderView(gc);
  view.setSize(pixels, pixels);
  const gl = view.getContext();
  const makeImage = (values) => {
    const image = gc.registerResource(vtkImageData.newInstance());
    image.setDimensions(size, size, depth);
    image
      .getPointData()
      .setScalars(gc.registerResource(vtkDataArray.newInstance({ values })));
    return image;
  };
  const values = new Uint8Array(size * size * depth);
  const mapper = gc.registerResource(vtkImageResliceMapper.newInstance());
  const actor = gc.registerResource(vtkImageSlice.newInstance());
  actor.setMapper(mapper);
  const plane = gc.registerResource(vtkPlane.newInstance());
  plane.setNormal(0, 0, 1);
  plane.setOrigin(10, 10, 1);
  mapper.setSlicePlane(plane);
  const labels = makeImage(values);
  mapper.setInputData(makeImage(new Uint8Array(values.length)));
  mapper.addInputData(labels);
  const property = gc.registerResource(vtkImageProperty.newInstance());
  actor.setProperty(1, property);
  // Input 0 is black. Input 1 draws a red pixel wherever we paint.
  for (const input of [actor.getProperty(), property]) {
    const color = gc.registerResource(vtkColorTransferFunction.newInstance());
    color.addRGBPoint(0, 0, 0, 0);
    color.addRGBPoint(1, 1, 0, 0);
    const opacity = gc.registerResource(vtkPiecewiseFunction.newInstance());
    opacity.addPoint(0, input === property ? 0 : 1);
    opacity.addPoint(1, 1);
    input.setRGBTransferFunction(color);
    input.setPiecewiseFunction(opacity);
    input.setUseLookupTableScalarRange(true);
    input.setIndependentComponents(true);
    input.setInterpolationTypeToNearest();
  }
  property.setUseLabelOutline(true);
  renderer.setBackground(0, 0, 0);
  renderer.addActor(actor);
  renderer.getActiveCamera().setParallelProjection(true);
  renderer.resetCamera();
  renderer.getActiveCamera().setParallelScale(size / 2);

  function draw() {
    renderWindow.render();
    const rgba = new Uint8Array(pixels * pixels * 4);
    gl.readPixels(0, 0, pixels, pixels, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    expect(gl.getError()).toBe(gl.NO_ERROR);
    return rgba;
  }
  return { draw, plane, mapper, property, values, actor, labels, renderer };
}

it.skipIf(__VTK_TEST_NO_WEBGL__).each([false, true])(
  'keeps both edits on overlay input 1 when a window skips a frame (shared property %s)',
  (shared) => {
    const gc = testUtils.createGarbageCollector();
    const a = linkedScene(gc);
    const b = linkedScene(gc);
    b.mapper.setInputData(a.labels, 1);
    if (shared) b.actor.setProperty(1, a.property);
    const scalars = a.labels.getPointData().getScalars();
    function paint(x) {
      a.values[x + size * (10 + size)] = 1;
      scalars.dataChange();
      a.property.addUpdatedExtent([x, x, 10, 10, 1, 1]);
      if (!shared) b.property.addUpdatedExtent([x, x, 10, 10, 1, 1]);
    }
    const read = (win) => {
      const rgba = win.draw();
      return [55, 155].map((x) => rgba[4 * (pixels * 105 + x)] > 240);
    };
    expect(read(a)).toEqual([false, false]);
    expect(read(b)).toEqual([false, false]);
    paint(5);
    expect(read(a)).toEqual([true, false]);
    paint(15);
    // In the shared case B sees only the second extent. Its texture is
    // still missing the first edit that A already acknowledged.
    if (!shared) expect(read(a)).toEqual([true, true]);
    expect(read(b)).toEqual([true, true]);
    b.plane.setOrigin(10, 10, 2);
    expect(read(b)).toEqual([false, false]);
    b.plane.setOrigin(10, 10, 1);
    expect(read(b)).toEqual([true, true]);
    expect(read(a)).toEqual([true, true]);
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'clips brush bounds to the texture before updating both the range and the pixels',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { draw, property, labels, values, plane, renderer } = linkedScene(gc);
    const scalars = labels.getPointData().getScalars();
    const red = (x, y) => draw()[4 * (10 * x + 5 + pixels * (10 * y + 5))];
    // The fixture initially frames only the middle plane. Include the whole volume.
    renderer.getActiveCamera().setClippingRange(0.1, 1000);
    plane.setOrigin(10, 10, 0);
    expect(red(0, 0)).toBe(0);

    // A brush centered on a corner includes out-of-volume rows and slices.
    const lower = [-2, 0, -3, 0, -1, 0];
    const upper = [size - 1, size + 2, size - 1, size, 2, 4];
    const last = values.length - 1;
    for (const label of [1, 0]) {
      values[0] = label;
      values[last] = label;
      scalars.dataChange();
      property.setUpdatedExtents([lower, upper]);
      // Neither an empty region nor a disjoint one should be uploaded.
      property.addUpdatedExtent([0, 0, 0, 0, 1, 0]);
      property.addUpdatedExtent([size, size + 3, 0, 0, 0, 0]);
      plane.setOrigin(10, 10, 0);
      expect(red(0, 0)).toBe(255 * label);
      expect(scalars.getRange()).toEqual([0, label]);
      expect(property.getUpdatedExtents()).toEqual([]);
      plane.setOrigin(10, 10, 2);
      expect(red(size - 1, size - 1)).toBe(255 * label);
    }
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'refreshes a changed labelmap if none of the supplied regions intersect it',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { draw, property, labels, values } = linkedScene(gc);
    const scalars = labels.getPointData().getScalars();
    const center = () => draw()[4 * (105 + pixels * 105)];
    expect(center()).toBe(0);
    values[10 + size * (10 + size)] = 1;
    scalars.dataChange();
    property.addUpdatedExtent([0, 1, 0, 1, -3, -1]);
    expect(center()).toBe(255);
    expect(scalars.getRange()).toEqual([0, 1]);
    expect(property.getUpdatedExtents()).toEqual([]);
    gc.releaseResources();
  }
);

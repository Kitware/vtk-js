import { expect, it } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';
import { createTrackedRenderView } from 'vtk.js/Sources/Testing/renderTestUtils';
import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkImageData from 'vtk.js/Sources/Common/DataModel/ImageData';
import vtkPlane from 'vtk.js/Sources/Common/DataModel/Plane';
import vtkPiecewiseFunction from 'vtk.js/Sources/Common/DataModel/PiecewiseFunction';
import vtkColorTransferFunction from 'vtk.js/Sources/Rendering/Core/ColorTransferFunction';
import vtkImageMapper from 'vtk.js/Sources/Rendering/Core/ImageMapper';
import { SlicingMode } from 'vtk.js/Sources/Rendering/Core/ImageMapper/Constants';
import vtkImageProperty from 'vtk.js/Sources/Rendering/Core/ImageProperty';
import vtkImageResliceMapper from 'vtk.js/Sources/Rendering/Core/ImageResliceMapper';
import vtkImageSlice from 'vtk.js/Sources/Rendering/Core/ImageSlice';

it('defaults to voxel edges and bounds the smoothing strength', () => {
  const property = vtkImageProperty.newInstance();
  expect(property.getLabelOutlineSmoothing()).toBe(0);
  expect(property.setLabelOutlineSmoothing(1.5)).toBe(true);
  expect(property.getLabelOutlineSmoothing()).toBe(1);
  expect(property.setLabelOutlineSmoothing(1)).toBe(false);
  expect(property.setLabelOutlineSmoothing(-1)).toBe(true);
  expect(property.getLabelOutlineSmoothing()).toBe(0);
  expect(property.getUseLabelOutline()).toBe(false);
  property.delete();
});

const size = 21;
const pixels = 210;

function scene(gc, mode, ArrayType) {
  const { renderer, renderWindow, view } = createTrackedRenderView(gc);
  view.setSize(pixels, pixels);
  const gl = view.getContext();
  const makeImage = (values) => {
    const image = gc.registerResource(vtkImageData.newInstance());
    image.setDimensions(size, size, 3);
    image
      .getPointData()
      .setScalars(gc.registerResource(vtkDataArray.newInstance({ values })));
    return image;
  };
  // Two labels meet on a staircase. A single red voxel is isolated at
  // the center. The green label (2) must never appear between 1 and 3.
  const values = new ArrayType(size * size * 3);
  for (let k = 0; k < 3; ++k) {
    const start = size * size * k;
    for (let y = 2; y < 9; ++y) {
      for (let x = 2; x < 9; ++x) {
        values[start + x + size * y] = x > y ? 1 : 3;
      }
    }
    values[start + 10 + 10 * size] = 1;
  }
  const overlay = mode === 'overlay';
  const mapper = gc.registerResource(
    (mode === 'image' ? vtkImageMapper : vtkImageResliceMapper).newInstance()
  );
  const actor = gc.registerResource(vtkImageSlice.newInstance());
  actor.setMapper(mapper);
  const plane = gc.registerResource(vtkPlane.newInstance());
  if (mode === 'image') {
    mapper.setSlicingMode(SlicingMode.K);
    mapper.setSlice(1);
  } else {
    plane.setNormal(0, 0, 1);
    plane.setOrigin(10, 10, 1);
    mapper.setSlicePlane(plane);
  }
  const labels = makeImage(values);
  if (overlay) {
    mapper.setInputData(makeImage(new Uint8Array(values.length)));
    mapper.addInputData(labels);
    const background = actor.getProperty();
    const gray = gc.registerResource(vtkColorTransferFunction.newInstance());
    gray.addRGBPoint(0, 0, 0, 0);
    gray.addRGBPoint(255, 1, 1, 1);
    const opaque = gc.registerResource(vtkPiecewiseFunction.newInstance());
    opaque.addPoint(0, 1);
    opaque.addPoint(255, 1);
    background.setRGBTransferFunction(gray);
    background.setPiecewiseFunction(opaque);
    background.setIndependentComponents(true);
    background.setUseLookupTableScalarRange(true);
  } else {
    mapper.setInputData(labels);
  }

  const property = gc.registerResource(vtkImageProperty.newInstance());
  actor.setProperty(overlay ? 1 : 0, property);
  const color = gc.registerResource(vtkColorTransferFunction.newInstance());
  color.addRGBPoint(0, 0, 0, 0);
  color.addRGBPoint(1, 1, 0, 0);
  color.addRGBPoint(2, 0, 1, 0);
  color.addRGBPoint(3, 0, 0, 1);
  const opacity = gc.registerResource(vtkPiecewiseFunction.newInstance());
  opacity.addPoint(0, 0);
  opacity.addPoint(1, 1);
  opacity.addPoint(3, 1);
  property.setRGBTransferFunction(color);
  property.setPiecewiseFunction(opacity);
  property.setUseLookupTableScalarRange(true);
  property.setIndependentComponents(overlay);
  property.setUseLabelOutline(true);
  property.setInterpolationTypeToNearest();
  renderer.setBackground(0, 0, 0);
  renderer.addActor(actor);
  renderer.getActiveCamera().setParallelProjection(true);
  renderer.resetCamera();
  renderer.getActiveCamera().setParallelScale(size / 2);

  function draw(strength) {
    property.setLabelOutlineSmoothing(strength);
    renderWindow.render();
    const rgba = new Uint8Array(pixels * pixels * 4);
    gl.readPixels(0, 0, pixels, pixels, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    expect(gl.getError()).toBe(gl.NO_ERROR);
    return rgba;
  }
  return { draw, plane, mapper, property, values };
}

it.skipIf(__VTK_TEST_NO_WEBGL__).each([
  ['image', Uint8Array],
  ['reslice', Uint16Array],
  ['overlay', Uint8Array],
  ['overlay', Float32Array],
])(
  'smooths %s boundaries without modifying labels (case %#)',
  (mode, ArrayType) => {
    const gc = testUtils.createGarbageCollector();
    const { draw, values, property } = scene(gc, mode, ArrayType);
    const original = values.slice();
    const native = draw(0);
    const smooth = draw(1);
    expect(smooth.some((v, i) => v !== native[i])).toBe(true);
    const center = (pixels / 2) * (pixels + 1) * 4;
    expect(smooth[center]).toBeGreaterThan(200);
    let blended = 0;
    let green = 0;
    for (let i = 0; i < smooth.length; i += 4) {
      if (smooth[i] > 10 && smooth[i + 2] > 10) ++blended;
      green = Math.max(green, smooth[i + 1]);
    }
    expect(blended).toBeGreaterThan(0);
    expect(green).toBeLessThan(5);
    expect(draw(0.2).some((v, i) => v !== smooth[i])).toBe(true);
    expect(draw(0).every((v, i) => v === native[i])).toBe(true);
    property.setInterpolationTypeToLinear();
    const linear = draw(0);
    expect(draw(1).every((v, i) => v === linear[i])).toBe(true);
    expect(values).toEqual(original);
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'retains the native path for slabs and oblique label grids',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { draw, plane, mapper } = scene(gc, 'overlay', Uint8Array);
    mapper.setSlabThickness(2);
    const slab = draw(0);
    expect(draw(1).every((v, i) => v === slab[i])).toBe(true);
    mapper.setSlabThickness(0);
    plane.setNormal(0.1, 0, 1);
    const oblique = draw(0);
    expect(draw(1).every((v, i) => v === oblique[i])).toBe(true);
    plane.setNormal(0, 0, 1);
    const axial = draw(0);
    expect(draw(1).some((v, i) => v !== axial[i])).toBe(true);
    gc.releaseResources();
  }
);

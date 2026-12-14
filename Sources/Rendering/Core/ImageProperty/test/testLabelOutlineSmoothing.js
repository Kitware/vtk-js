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

function fillDisc(values, radius) {
  const center = Math.floor(size / 2);
  for (let i = 0; i < values.length; ++i) {
    const x = (i % size) - center;
    const y = (Math.floor(i / size) % size) - center;
    values[i] = x * x + y * y <= radius * radius ? 1 : 0;
  }
}

function scene(gc, mode, ArrayType, depth = 3) {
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
  // Two labels meet on a staircase. A single red voxel is isolated at
  // the center. The green label (2) must never appear between 1 and 3.
  const values = new ArrayType(size * size * depth);
  for (let k = 0; k < depth; ++k) {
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
  return {
    draw,
    plane,
    mapper,
    property,
    values,
    actor,
    makeImage,
    renderer,
    labels,
  };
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

it.skipIf(__VTK_TEST_NO_WEBGL__).each(['image', 'reslice', 'overlay'])(
  'keeps a solid %s stroke at its requested width throughout smoothing',
  (mode) => {
    const gc = testUtils.createGarbageCollector();
    const { draw, property, values } = scene(gc, mode, Uint8Array);
    // One straight edge at x=50. Each label voxel spans ten pixels.
    for (let i = 0; i < values.length; ++i) {
      values[i] = i % size >= 5 ? 1 : 0;
    }
    property.getPiecewiseFunction().addPoint(1, 0.2);
    property.setLabelOutlineOpacity(1);
    const scale = pixels / size;
    for (const width of [1, 3, 5]) {
      property.setLabelOutlineThickness([width]);
      const expected = mode === 'image' ? width : width * scale;
      for (const strength of [0.01, 0.11, 0.15, 0.79, 1]) {
        const rgba = draw(strength);
        // Check every pixel across several rows of voxels. Sampling just
        // the center of the stroke misses periodic gaps at low strengths.
        let mismatches = 0;
        for (let y = 8 * scale; y < 13 * scale; ++y) {
          for (let x = 4 * scale; x < 12 * scale; ++x) {
            const inStroke = x >= 5 * scale && x < 5 * scale + expected;
            const red = rgba[4 * (pixels * y + x)];
            if (red > 150 !== inStroke) ++mismatches;
          }
        }
        expect(mismatches, `width ${width} at ${strength}`).toBe(0);
      }
    }
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each(['image', 'reslice', 'overlay'])(
  'preserves one-voxel lines and holes in a smoothed %s mask',
  (mode) => {
    const gc = testUtils.createGarbageCollector();
    const { draw, values, property } = scene(gc, mode, Uint8Array);
    for (let i = 0; i < values.length; ++i) {
      const x = i % size;
      const y = Math.floor(i / size) % size;
      values[i] = x === 3 || (x >= 8 && !(x === 13 && y === 10)) ? 1 : 0;
    }
    for (const strength of [0.11, 0.79, 1]) {
      const rgba = draw(strength);
      const red = (x, y) => rgba[4 * (pixels * y + x)];
      expect(red(135, 105)).toBeLessThan(10);
      expect(red(145, 105)).toBeGreaterThan(240);
      for (let y = 30; y < 180; ++y) expect(red(35, y)).toBeGreaterThan(235);
    }
    // A single missing voxel must also have a visible rim against a faint fill.
    property.getPiecewiseFunction().addPoint(1, 0.2);
    property.setLabelOutlineOpacity(1);
    property.setLabelOutlineThickness([1]);
    const rim = draw(1);
    const edge = mode === 'image' ? 140 : 145;
    expect(rim[4 * (105 * pixels + edge)]).toBeGreaterThan(150);
    expect(rim[4 * (105 * pixels + 170)]).toBeLessThan(90);
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each(['image', 'reslice', 'overlay'])(
  'keeps the 1 / 2 / 1 stack separate in axial and coronal %s views',
  (mode) => {
    const gc = testUtils.createGarbageCollector();
    const { draw, plane, renderer, mapper, values } = scene(
      gc,
      mode,
      Uint8Array,
      size
    );
    values.fill(0);
    // Identical discs on three adjacent slices. The middle label is
    // one voxel thick in a coronal reconstruction.
    for (let z = 9; z <= 11; ++z) {
      for (let y = 0; y < size; ++y) {
        for (let x = 0; x < size; ++x) {
          if ((x - 10) ** 2 + (y - 10) ** 2 <= 36) {
            values[x + size * (y + size * z)] = z === 10 ? 2 : 1;
          }
        }
      }
    }
    const saved = values.slice();
    const camera = renderer.getActiveCamera();
    function axial(z) {
      if (mode === 'image') mapper.setSlice(z);
      else plane.setOrigin(10, 10, z);
      camera.setPosition(10, 10, z + 50);
      camera.setFocalPoint(10, 10, z);
      renderer.resetCameraClippingRange();
      return draw(0.79);
    }
    const channel = (x, y) => 4 * (pixels * y + x);
    const center = channel(105, 105);
    const first = axial(9);
    const second = axial(10);
    const third = axial(11);
    expect(first[center]).toBeGreaterThan(240);
    expect(second[center + 1]).toBeGreaterThan(240);
    expect(third[center]).toBeGreaterThan(240);
    expect(axial(9).every((v, i) => v === first[i])).toBe(true);

    if (mode === 'image') {
      mapper.setSlicingMode(SlicingMode.J);
      mapper.setSlice(10);
    } else {
      plane.setNormal(0, -1, 0);
      plane.setOrigin(10, 10, 10);
    }
    camera.setViewUp(0, 0, 1);
    camera.setPosition(10, -40, 10);
    camera.setFocalPoint(10, 10, 10);
    renderer.resetCameraClippingRange();
    const native = draw(0);
    const scale = pixels / size;
    const expected = [0, 1, 2, 1, 0].flatMap((id) => Array(scale).fill(id));
    for (const strength of [0, 0.11, 0.55, 0.79, 1]) {
      const rgba = strength === 0 ? native : draw(strength);
      // Compare the entire cross-section, including the empty slices
      // above and below. Each stripe must remain exactly one voxel tall.
      const bands = expected.map((_, row) => {
        const i = channel(pixels / 2, 8 * scale + row);
        if (rgba[i] > 127) return 1;
        return rgba[i + 1] > 127 ? 2 : 0;
      });
      expect(bands).toEqual(expected);
      if (strength > 0) expect(rgba.some((v, i) => v !== native[i])).toBe(true);
    }
    expect(draw(0).every((v, i) => v === native[i])).toBe(true);
    expect(values).toEqual(saved);
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'renders matching voxel and smooth masks as two translucent layers over one image',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { actor, mapper, makeImage, property, values, draw } = scene(
      gc,
      'overlay',
      Uint8Array
    );
    fillDisc(values, 7);
    // A red voxel outline and a blue smoothed outline of the same disc.
    const overlay = gc.registerResource(vtkImageProperty.newInstance());
    const blue = gc.registerResource(vtkColorTransferFunction.newInstance());
    blue.addRGBPoint(0, 0, 0, 0);
    blue.addRGBPoint(1, 0, 0, 1);
    overlay.setRGBTransferFunction(blue);
    overlay.setPiecewiseFunction(property.getPiecewiseFunction());
    overlay.setIndependentComponents(true);
    overlay.setUseLookupTableScalarRange(true);
    overlay.setInterpolationTypeToNearest();
    overlay.setUseLabelOutline(true);
    overlay.setLabelOutlineSmoothing(0.79);
    overlay.setLabelOutlineOpacity(0.5);
    property.getPiecewiseFunction().addPoint(1, 0);
    property.setLabelOutlineOpacity(1);
    mapper.addInputData(makeImage(values.slice()));
    actor.setProperty(2, overlay);
    const pixelsBoth = draw(0);
    let raw = 0,
      smooth = 0,
      both = 0;
    for (let i = 0; i < pixelsBoth.length; i += 4) {
      const r = pixelsBoth[i] > 60;
      const b = pixelsBoth[i + 2] > 60;
      if (r && b) ++both;
      else if (r) ++raw;
      else if (b) ++smooth;
    }
    expect(raw).toBeGreaterThan(10);
    expect(smooth).toBeGreaterThan(10);
    expect(both).toBeGreaterThan(10);
    overlay.setLabelOutlineSmoothing(0);
    expect(draw(0).some((v, i) => v !== pixelsBoth[i])).toBe(true);
    overlay.setLabelOutlineSmoothing(0.79);
    expect(draw(0).every((v, i) => v === pixelsBoth[i])).toBe(true);
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each(['image', 'reslice', 'overlay'])(
  'rounds the single-voxel tip of a disc in the %s view',
  (mode) => {
    const gc = testUtils.createGarbageCollector();
    const { draw, values } = scene(gc, mode, Uint8Array);
    fillDisc(values, 8);
    // A radius of eight places just one sample on the outermost row.
    // Its base is wide, unlike a one-voxel line or an isolated sample.
    const height = (rgba, x) => {
      for (let y = pixels - 1; y >= 0; --y) {
        if (rgba[4 * (pixels * y + x)] > 127) return y;
      }
      return -1;
    };
    const old = draw(0);
    const smooth = draw(0.79);
    const center = pixels / 2;
    const adjacent = center + pixels / size;
    expect(height(old, center) - height(old, adjacent)).toBe(pixels / size);
    expect(height(smooth, center)).toBeGreaterThan((17 * pixels) / size);
    expect(
      Math.abs(height(smooth, center) - height(smooth, adjacent))
    ).toBeLessThan(4);
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each(['image', 'reslice', 'overlay'])(
  'keeps the inside edge of a round %s outline free of voxel bumps',
  (mode) => {
    const gc = testUtils.createGarbageCollector();
    const { draw, values, property } = scene(gc, mode, Uint8Array);
    fillDisc(values, 8);
    const scale = pixels / size;
    property.getPiecewiseFunction().addPoint(1, 0);
    property.setLabelOutlineOpacity(1);
    property.setLabelOutlineThickness([mode === 'image' ? scale : 1]);
    const rgba = draw(0.79);
    // The eight voxel corners near 30 and 60 degrees used to push
    // the stroke inward. Probe the fill and the rim on each radius.
    const red = (x, y) => {
      const col = Math.floor(pixels / 2 + x * scale);
      const row = Math.floor(pixels / 2 + y * scale);
      return rgba[4 * (pixels * row + col)];
    };
    for (const dx of [-1, 1]) {
      for (const dy of [-1, 1]) {
        expect(red(dx * 5.85, dy * 3.35)).toBeLessThan(90);
        expect(red(dx * 3.35, dy * 5.85)).toBeLessThan(90);
        expect(red(dx * 6.35, dy * 3.65)).toBeGreaterThan(220);
        expect(red(dx * 3.65, dy * 6.35)).toBeGreaterThan(220);
      }
    }
    gc.releaseResources();
  }
);

function opaqueOutline(property) {
  property.getPiecewiseFunction().addPoint(1, 0.2);
  property.setLabelOutlineOpacity(1);
  property.setLabelOutlineThickness([1]);
}

function red(rgba, x, y) {
  return rgba[4 * (pixels * y + x)];
}

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'keeps the ImageMapper independent-component path unchanged',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { property, draw } = scene(gc, 'image', Uint8Array);
    property.setIndependentComponents(true);
    const native = draw(0);
    expect(draw(0.79).every((v, i) => v === native[i])).toBe(true);
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each(['reslice', 'overlay'])(
  'preserves the four in-plane borders of a cropped %s label',
  (mode) => {
    const gc = testUtils.createGarbageCollector();
    const { values, draw, property, plane, renderer } = scene(
      gc,
      mode,
      Uint8Array
    );
    values.fill(1);
    opaqueOutline(property);
    // The entire mask touches the first slice. Only its perimeter is a stroke.
    plane.setOrigin(10, 10, 0);
    renderer.resetCameraClippingRange();
    for (const strength of [0, 0.11, 0.79, 1]) {
      const rgba = draw(strength);
      for (const i of [5, pixels - 6]) {
        expect(red(rgba, i, 105)).toBeGreaterThan(235);
        expect(red(rgba, 105, i)).toBeGreaterThan(235);
      }
      expect(red(rgba, 12, 105)).toBeLessThan(75);
      expect(red(rgba, 105, 105)).toBeLessThan(75);
    }
    property.setLabelOutlineThickness([0]);
    expect(red(draw(1), 5, 105)).toBeLessThan(75);
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'keeps an aligned, rotated label smooth at high zoom after translation',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { labels, draw, renderer, plane, values, property } = scene(
      gc,
      'reslice',
      Uint8Array
    );
    opaqueOutline(property);
    for (let i = 0; i < values.length; ++i) {
      values[i] = i % size <= 10 && Math.floor(i / size) % size <= 10 ? 1 : 0;
    }
    const camera = renderer.getActiveCamera();
    const c = Math.cos(Math.PI / 12);
    const s = Math.sin(Math.PI / 12);
    labels.setDirection(c, 0, -s, 0, 1, 0, s, 0, c);
    plane.setNormal(s, 0, c);
    camera.setParallelScale(1.5);
    function position(origin) {
      labels.setOrigin(...origin);
      const focus = labels.indexToWorld([10.45, 10.45, 1]);
      plane.setOrigin(...focus);
      camera.setFocalPoint(...focus);
      camera.setPosition(focus[0] + 50 * s, focus[1], focus[2] + 50 * c);
      renderer.resetCameraClippingRange();
    }
    position([0, 0, 0]);
    const reference = draw(0.79);
    // Allow small antialiasing differences. Switching to the native path
    // for individual fragments used to produce stripes across the corner.
    function changedPixels(rgba) {
      let count = 0;
      for (let i = 0; i < rgba.length; i += 4) {
        if (Math.abs(reference[i] - rgba[i]) > 32) ++count;
      }
      return count;
    }
    expect(changedPixels(draw(0))).toBeGreaterThan(3000);
    position([-250, -250, -1200]);
    expect(changedPixels(draw(0.79))).toBeLessThan(pixels * pixels * 0.01);
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'uses the axis and spacing of a coarser, rotated label overlay',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { mapper, labels, draw, values, property } = scene(
      gc,
      'overlay',
      Uint8Array,
      size
    );
    opaqueOutline(property);
    const background = mapper.getInputData(0);
    const n = 2 * size;
    background.setDimensions(n, n, n);
    background.setSpacing(0.5, 0.5, 0.5);
    background.setOrigin(-0.25, -0.25, -0.25);
    background
      .getPointData()
      .getScalars()
      .setData(new Uint8Array(n ** 3));
    // The axial background cuts a J slice of the labelmap. K points down.
    labels.setDirection(1, 0, 0, 0, 0, 1, 0, -1, 0);
    labels.setOrigin(0, 20, 0);
    for (let i = 0; i < values.length; ++i) {
      values[i] = i % size >= 10 && Math.floor(i / (size * size)) <= 10 ? 1 : 0;
    }
    const native = draw(0);
    const smooth = draw(0.79);
    expect(smooth.some((v, i) => v !== native[i])).toBe(true);
    for (let i = 85; i < 130; ++i) {
      const stroke = i >= 100 && i < 110;
      expect(red(smooth, 150, i) > 150).toBe(stroke);
      expect(red(smooth, i, 150) > 150).toBe(stroke);
    }
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'keeps the same physical stroke width across an anisotropic coronal slice',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { draw, labels, values, property, plane, renderer } = scene(
      gc,
      'reslice',
      Uint8Array,
      size
    );
    opaqueOutline(property);
    labels.setSpacing(0.7, 0.7, 5);
    const focus = labels.indexToWorld([9.5, 10, 9.5]);
    plane.setOrigin(...focus);
    plane.setNormal(0, -1, 0);
    const camera = renderer.getActiveCamera();
    camera.setViewUp(0, 0, 1);
    camera.setFocalPoint(...focus);
    camera.setPosition(focus[0], focus[1] - 150, focus[2]);
    camera.setParallelScale((0.7 * size) / 2);
    renderer.resetCameraClippingRange();
    // Both strokes should span 0.7 mm (10 pixels), even along the 5 mm axis.
    for (const alongX of [true, false]) {
      for (let i = 0; i < values.length; ++i) {
        const index = alongX ? i % size : Math.floor(i / (size * size));
        values[i] = index >= 10 ? 1 : 0;
      }
      labels.getPointData().getScalars().dataChange();
      for (const strength of [0.11, 0.79, 1]) {
        const rgba = draw(strength);
        for (let i = 90; i < 145; ++i) {
          const r = alongX ? red(rgba, i, 105) : red(rgba, 105, i);
          expect(
            r > 150,
            `alongX ${alongX}, pixel ${i}, strength ${strength}`
          ).toBe(i >= 105 && i < 115);
        }
      }
    }
    gc.releaseResources();
  }
);

it('keeps pending edits when bounds are reused and accepts an explicit reset', () => {
  const property = vtkImageProperty.newInstance();
  const extent = [1, 1, 0, 0, 0, 0];
  property.setUpdatedExtents([extent]);
  extent[0] = 3;
  extent[1] = 3;
  property.setUpdatedExtents([...property.getUpdatedExtents(), extent]);
  expect(property.getUpdatedExtents()).toEqual([
    [1, 1, 0, 0, 0, 0],
    [3, 3, 0, 0, 0, 0],
  ]);
  property.setUpdatedExtents([]);
  expect(property.getUpdatedExtents()).toEqual([]);
  property.delete();
});

it.skipIf(__VTK_TEST_NO_WEBGL__).each([false, true])(
  'keeps both edits on overlay input 1 when a window skips a frame (shared property %s)',
  (shared) => {
    const gc = testUtils.createGarbageCollector();
    const a = scene(gc, 'overlay', Uint8Array);
    const b = scene(gc, 'overlay', Uint8Array);
    a.values.fill(0);
    b.mapper.setInputData(a.labels, 1);
    if (shared) b.actor.setProperty(1, a.property);
    const scalars = a.labels.getPointData().getScalars();
    function paint(x) {
      a.values[x + size * (10 + size)] = 1;
      scalars.dataChange();
      a.property.setUpdatedExtents([[x, x, 10, 10, 1, 1]]);
      if (!shared) b.property.setUpdatedExtents([[x, x, 10, 10, 1, 1]]);
    }
    const read = (win) => {
      const rgba = win.draw(0);
      return [55, 155].map((x) => red(rgba, x, 105) > 240);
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

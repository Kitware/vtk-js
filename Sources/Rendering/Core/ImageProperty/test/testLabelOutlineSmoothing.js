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

function scene(
  gc,
  mode,
  ArrayType,
  depth = 3,
  gridSize = size,
  sidePixels = gridSize * (pixels / size)
) {
  const { renderer, renderWindow, view } = createTrackedRenderView(gc);
  view.setSize(sidePixels, sidePixels);
  const gl = view.getContext();
  const makeImage = (values) => {
    const image = gc.registerResource(vtkImageData.newInstance());
    image.setDimensions(gridSize, gridSize, depth);
    image
      .getPointData()
      .setScalars(gc.registerResource(vtkDataArray.newInstance({ values })));
    return image;
  };
  // Two labels meet on a staircase. A single red voxel is isolated at
  // the center. The green label (2) must never appear between 1 and 3.
  const values = new ArrayType(gridSize * gridSize * depth);
  for (let k = 0; k < depth; ++k) {
    const start = gridSize * gridSize * k;
    for (let y = 2; y < 9; ++y) {
      for (let x = 2; x < 9; ++x) {
        values[start + x + gridSize * y] = x > y ? 1 : 3;
      }
    }
    values[start + 10 + 10 * gridSize] = 1;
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
  renderer.getActiveCamera().setParallelScale(gridSize / 2);

  function draw(strength) {
    property.setLabelOutlineSmoothing(strength);
    renderWindow.render();
    const rgba = new Uint8Array(sidePixels * sidePixels * 4);
    gl.readPixels(
      0,
      0,
      sidePixels,
      sidePixels,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      rgba
    );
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

// Use a wide field so the largest diagonal stroke stays away from the
// cropped image borders. Ten screen pixels correspond to one fine voxel.
const grid = 65;
const side = 10 * grid;
const mid = (grid - 1) / 2;
const center = side / 2;
const sample = (rgba, x, y) => rgba[4 * (x + side * y)];
const halfway = 153; // between 20% fill and opaque red

function maskScene(gc, mode, depth = 3) {
  const sc = scene(gc, mode, Uint8Array, depth, grid);
  opaqueOutline(sc.property);
  sc.plane.setOrigin(mid, mid, 1);
  sc.renderer.resetCamera();
  sc.renderer.getActiveCamera().setParallelScale(grid / 2);
  sc.setMask = (predicate) => {
    for (let i = 0; i < sc.values.length; ++i) {
      const x = (i % grid) - mid;
      const y = (Math.floor(i / grid) % grid) - mid;
      const z = Math.floor(i / (grid * grid)) - mid;
      sc.values[i] = predicate(x, y, z) ? 1 : 0;
    }
    sc.labels.getPointData().getScalars().dataChange();
  };
  return sc;
}

it.skipIf(__VTK_TEST_NO_WEBGL__).each(['reslice', 'overlay'])(
  'preserves the complete rim of short %s holes at high smoothing',
  (mode) => {
    const gc = testUtils.createGarbageCollector();
    const { setMask, draw } = maskScene(gc, mode);
    const widths = [1, 2, 3, 4];
    setMask(
      (x, y) =>
        !widths.some(
          (n, i) => y === 0 && x >= i * 11 - 17 && x < i * 11 - 17 + n
        )
    );
    for (const strength of [0.8, 1]) {
      const rgba = draw(strength);
      widths.forEach((n, i) => {
        const left = (mid + i * 11 - 17) * 10;
        const right = left + n * 10;
        // Check the opening and both long edges from end to end.
        for (let x = left + 2; x < right - 2; ++x) {
          expect(sample(rgba, x, center)).toBeLessThan(20);
          for (const y of [center - 9, center + 9]) {
            expect(sample(rgba, x, y)).toBeGreaterThan(200);
          }
        }
        for (let x = left - 5; x < right + 5; ++x) {
          expect(sample(rgba, x, center + 9)).toBeGreaterThan(150);
        }
        for (const x of [left - 5, right + 5]) {
          expect(sample(rgba, x, center)).toBeGreaterThan(200);
        }
        expect(sample(rgba, left - 20, center)).toBeLessThan(80);
      });
    }
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each(['coronal', 'sagittal'])(
  'keeps a continuous stroke across a thick-slice %s step',
  (view) => {
    const gc = testUtils.createGarbageCollector();
    const { setMask, labels, draw, plane, renderer } = maskScene(
      gc,
      'reslice',
      grid
    );
    labels.setSpacing(0.5, 0.5, 5);
    const camera = renderer.getActiveCamera();
    const coronal = view === 'coronal';
    const axis = coronal ? 1 : 0;
    const normal = coronal ? [0, -1, 0] : [1, 0, 0];
    plane.setNormal(...normal);
    camera.setViewUp(0, 0, 1);
    camera.setParallelScale(grid * 0.25);
    for (const jump of [1, 2]) {
      setMask((x, y, z) => z >= ((coronal ? x : y) < 0 ? 0 : jump));
      const focus = [mid - 0.5, mid - 0.5, mid + 0.5 * (jump - 1)];
      focus[axis] = mid;
      const origin = labels.indexToWorld(focus);
      plane.setOrigin(...origin);
      camera.setFocalPoint(...origin);
      camera.setPosition(...origin.map((p, i) => p + 400 * normal[i]));
      renderer.resetCameraClippingRange();
      for (const strength of [0.8, 1]) {
        const rgba = draw(strength);
        // Each scan line must cross the rim above half contrast. Check both
        // directions so a hairline connecting two flat bands cannot pass.
        const runs = (a, vertical) => {
          let count = 0;
          for (let b = center - 150; b < center + 150; ++b) {
            if ((vertical ? sample(rgba, a, b) : sample(rgba, b, a)) >= halfway)
              ++count;
          }
          return count;
        };
        for (let i = -70; i <= 70; ++i) {
          expect(runs(center + i, true)).toBeGreaterThan(6);
        }
        for (let i = -20; i <= 20; ++i) {
          expect(runs(center + i, false)).toBeGreaterThanOrEqual(9);
          expect(runs(center + i, false)).toBeLessThanOrEqual(11);
        }
      }
    }
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'measures diagonal width perpendicular to the smoothed boundary',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { property, draw, setMask } = maskScene(gc, 'reslice');
    setMask((x, y) => x + y >= 0);
    for (const width of [1, 3, 5, 10]) {
      property.setLabelOutlineThickness([width]);
      for (const strength of [0.8, 1]) {
        const rgba = draw(strength);
        let total = 0;
        for (let x = center - 30; x < center + 30; ++x) {
          for (let y = 175; y < 510; ++y) {
            if (sample(rgba, x, y) >= halfway) ++total;
          }
        }
        const thickness = total / (60 * 10 * Math.SQRT2);
        expect(Math.abs(thickness - width)).toBeLessThan(0.12);
      }
    }
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'keeps coverage continuous when leaving a uniform 3x3 block',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { labels, setMask, draw, property, renderer } = maskScene(
      gc,
      'reslice'
    );
    setMask((x, y) => Math.abs(x) <= 1 && Math.abs(y) <= 1);
    property.getPiecewiseFunction().addPoint(1, 1);
    property.setLabelOutlineThickness([0]);
    const camera = renderer.getActiveCamera();
    for (const pitch of [1, 1.5, 2]) {
      camera.setParallelScale(center * pitch);
      const at = (offset) => {
        const c = mid + offset - 0.5 * pitch;
        const focus = labels.indexToWorld([c, c, 1]);
        camera.setFocalPoint(...focus);
        camera.setPosition(focus[0], focus[1], focus[2] + 250);
        renderer.resetCameraClippingRange();
        return sample(draw(1), center, center);
      };
      expect(Math.abs(at(0.495) - at(0.505))).toBeLessThan(5);
    }
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'keeps every radial section of a disc continuous',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { setMask, draw, property } = maskScene(gc, 'reslice');
    setMask((x, y) => x * x + y * y <= 144);
    for (const width of [1, 3, 5]) {
      property.setLabelOutlineThickness([width]);
      for (const strength of [0.8, 1]) {
        const rgba = draw(strength);
        let min = Infinity,
          max = 0,
          gaps = 0;
        for (let i = 0; i < 720; i++) {
          const a = (Math.PI * i) / 360;
          let count = 0,
            inside = false,
            runs = 0;
          for (let r = 50; r < 140; ++r) {
            const x = Math.floor(center + Math.cos(a) * r);
            const y = Math.floor(center + Math.sin(a) * r);
            const hit = sample(rgba, x, y) >= halfway;
            if (hit && !inside) ++runs;
            if (hit) ++count;
            inside = hit;
          }
          if (runs !== 1) ++gaps;
          min = Math.min(min, count);
          max = Math.max(max, count);
        }
        const context = 'width ' + width + ', smoothing ' + strength;
        expect(gaps, context).toBe(0);
        expect(min, context).toBeGreaterThanOrEqual(10 * width - 2);
        expect(max, context).toBeLessThanOrEqual(10 * width + 2);
      }
    }
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'ignores a fifth label outside the smoothing footprint',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { draw, labels, values } = scene(gc, 'reslice', Uint8Array);
    const offset = size * size;
    for (let y = 0; y < size; ++y) {
      for (let x = 0; x < size; ++x) {
        values[offset + x + y * size] = x > y ? 1 : 3;
      }
    }
    const windowRed = (rgba) => {
      const result = [];
      for (let y = 101; y < 109; ++y) {
        for (let x = 101; x < 109; ++x) {
          result.push(red(rgba, x, y));
        }
      }
      return result;
    };
    const reference = windowRed(draw(0.2));
    expect(reference).not.toEqual(windowRed(draw(0)));
    // Inside the six-cell tile, but outside the 0.81-voxel kernel.
    values[offset + 8 + 8 * size] = 0;
    values[offset + 8 + 12 * size] = 2;
    values[offset + 12 + 8 * size] = 4;
    labels.getPointData().getScalars().dataChange();
    expect(windowRed(draw(0.2))).toEqual(reference);
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'keeps the full interior of three thin coronal bands opaque',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { values, labels, property, plane, renderer, draw } = maskScene(
      gc,
      'reslice',
      grid
    );
    values.fill(0);
    // The fill is faint, so an incorrect switch from stroke to fill
    // remains visible even if the label ID and band height are correct.
    property.getPiecewiseFunction().addPoint(2, 0.2);
    for (let z = mid - 1; z <= mid + 1; ++z) {
      const start = z * grid * grid;
      values.fill(z === mid ? 2 : 1, start, start + grid * grid);
    }
    labels.setSpacing(1.51, 1.51, 2);
    const [x, y, z] = labels.indexToWorld([mid, mid, mid]);
    plane.setOrigin(x, y, z);
    plane.setNormal(0, -1, 0);
    const camera = renderer.getActiveCamera();
    camera.setViewUp(0, 0, 1);
    camera.setFocalPoint(x, y, z);
    camera.setPosition(x, y - 100, z);
    const band = 48;
    camera.setParallelScale(side / band);
    renderer.resetCameraClippingRange();
    for (const strength of [0.2, 0.4, 0.6, 0.8, 1]) {
      const rgba = draw(strength);
      for (const layer of [-1, 0, 1]) {
        const row = center + layer * band;
        let minimum = 255;
        for (let j = row - band / 2 + 2; j < row + band / 2 - 2; ++j) {
          for (let i = center - 200; i < center + 200; ++i) {
            const channel = layer === 0 ? 1 : 0;
            minimum = Math.min(minimum, rgba[4 * (i + side * j) + channel]);
          }
        }
        expect(
          minimum,
          `layer ${layer}, smoothing ${strength}`
        ).toBeGreaterThan(240);
      }
    }
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'keeps the inner edge of a magnified disc continuous at tile boundaries',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { draw, setMask, renderer } = maskScene(gc, 'reslice');
    setMask((x, y) => x * x + y * y <= 64);
    const zoom = 21;
    renderer.getActiveCamera().setParallelScale(side / (2 * zoom));
    for (const strength of [0.2, 0.4, 0.6, 0.8, 1]) {
      const rgba = draw(strength);
      // Every column across the top arc crosses a single connected stroke.
      let split = 0;
      let thinnest = Infinity;
      for (let x = center - 4 * zoom; x < center + 4 * zoom; ++x) {
        let runs = 0,
          count = 0;
        let previous = false;
        for (let y = center + 4 * zoom; y < center + 10 * zoom; ++y) {
          const hit = sample(rgba, x, y) >= halfway;
          if (hit && !previous) ++runs;
          if (hit) ++count;
          previous = hit;
        }
        if (runs !== 1) ++split;
        thinnest = Math.min(thinnest, count);
      }
      expect(split, `smoothing ${strength}`).toBe(0);
      if (strength >= 0.6) expect(thinnest).toBeGreaterThanOrEqual(zoom - 1);
    }
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each(['image', 'reslice', 'overlay'])(
  'keeps the rim of a round %s hole uniform at the four axial tips',
  (mode) => {
    const gc = testUtils.createGarbageCollector();
    const { setMask, draw, property } = maskScene(gc, mode);
    setMask((x, y) => x * x + y * y > 64);
    for (const width of [1, 3]) {
      property.setLabelOutlineThickness([
        mode === 'image' ? width * 10 : width,
      ]);
      for (const strength of [0.8, 1]) {
        const rgba = draw(strength);
        let error = 0;
        let gaps = 0;
        for (let i = 0; i < 360; ++i) {
          const a = (Math.PI * i) / 180;
          let count = 0;
          let end = -1;
          for (let r = 60; r < 140; ++r) {
            const col = Math.floor(center + r * Math.cos(a));
            const row = Math.floor(center + r * Math.sin(a));
            if (sample(rgba, col, row) >= halfway) {
              if (end >= 0 && r !== end + 1) ++gaps;
              ++count;
              end = r;
            }
          }
          error = Math.max(error, Math.abs(count - 10 * width));
        }
        expect(gaps).toBe(0);
        expect(
          error,
          `width ${width}, smoothing ${strength}`
        ).toBeLessThanOrEqual(2);
      }
    }
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each(['image', 'reslice', 'overlay'])(
  'leaves only fill where smoothing closes a 2x2 %s opening',
  (mode) => {
    const gc = testUtils.createGarbageCollector();
    const { draw, setMask, property, renderer } = maskScene(gc, mode);
    setMask((x, y) => x < 0 || x > 1 || y < 0 || y > 1);
    // Place the exact symmetry point at a pixel center to catch single dots.
    const camera = renderer.getActiveCamera();
    camera.setFocalPoint(mid + 0.45, mid + 0.45, 1);
    camera.setPosition(mid + 0.45, mid + 0.45, 101);
    renderer.resetCameraClippingRange();
    for (const width of [1, 3, 5]) {
      property.setLabelOutlineThickness([
        mode === 'image' ? 10 * width : width,
      ]);
      const open = draw(0.4);
      expect(sample(open, center, center)).toBeLessThan(15);
      expect(sample(open, center + 14, center)).toBeGreaterThan(225);
      for (const strength of [0.8, 1]) {
        const closed = draw(strength);
        let error = 0;
        for (let j = -65; j <= 65; j++) {
          for (let i = -65; i <= 65; i++) {
            error = Math.max(
              error,
              Math.abs(sample(closed, center + i, center + j) - 51)
            );
          }
        }
        expect(
          error,
          `width ${width}, smoothing ${strength}`
        ).toBeLessThanOrEqual(3);
      }
    }
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each(['image', 'reslice'])(
  'antialiases the end of a two-cell %s slot at the reconstructed contour',
  (mode) => {
    const gc = testUtils.createGarbageCollector();
    const { draw, setMask, property } = maskScene(gc, mode);
    setMask((x, y) => y >= 0 && !(x >= 0 && x <= 1 && y <= 2));
    property.setLabelOutlineThickness([mode === 'image' ? 30 : 3]);
    const rgba = draw(1);
    // At x = 0.55, the reconstructed tip is near y = 1.32. The inner
    // edge should cross the pixel centered at 4.35, three units later.
    const line = (j) => sample(rgba, center + 5, center + j);
    expect(line(42)).toBeGreaterThan(235);
    expect(line(43)).toBeGreaterThan(60);
    expect(line(43)).toBeLessThan(200);
    expect(line(44)).toBeLessThan(60);
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'keeps minified ImageMapper gaps aligned with the source cells',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { property, draw, setMask, renderer } = maskScene(gc, 'image');
    const camera = renderer.getActiveCamera();
    property.setLabelOutlineThickness([2]);
    for (const pitch of [2, 3]) {
      camera.setParallelScale(center * pitch);
      for (const width of [1, 2]) {
        const reference = new Map();
        for (let phase = 0; phase < pitch; ++phase) {
          const alongX = pitch === 2;
          setMask((x, y) => {
            const offset = (alongX ? x : y) - phase;
            return offset < 0 || offset >= width;
          });
          // Move the camera along with the gap. The far side of the
          // two-pixel rim has half contrast at this same subpixel position.
          for (const sign of [-1, 1]) {
            const edge = mid + phase - 0.5 + (sign > 0 ? width : 0);
            const point = edge + (sign * 2 - 0.5) * pitch;
            const x = alongX ? point : mid;
            const y = alongX ? mid : point;
            camera.setFocalPoint(x, y, 1);
            camera.setPosition(x, y, 101);
            renderer.resetCameraClippingRange();
            for (const strength of [0.4, 1]) {
              const rgba = draw(strength);
              const hit = sample(rgba, center, center);
              // A strong filter can move the edge of the wider gap.
              // Translating it by a whole voxel must never change that edge.
              if (phase === 0 && sign === -1) reference.set(strength, hit);
              const message = `pitch ${pitch}, width ${width}, phase ${phase}, direction ${sign}, strength ${strength}`;
              if (strength === 0.4 || width === 1) {
                expect(Math.abs(hit - halfway), message).toBeLessThan(5);
              }
              expect(
                Math.abs(hit - reference.get(strength)),
                message
              ).toBeLessThan(4);
            }
          }
        }
      }
    }
    gc.releaseResources();
  }
);

// At 10 pixels per voxel this puts integer voxel coordinates on pixel centers.
function alignPixelCenters(renderer) {
  const camera = renderer.getActiveCamera();
  camera.setFocalPoint(mid - 0.05, mid - 0.05, 1);
  camera.setPosition(mid - 0.05, mid - 0.05, 101);
  renderer.resetCameraClippingRange();
}

it.skipIf(__VTK_TEST_NO_WEBGL__).each(['image', 'reslice', 'overlay'])(
  'keeps all four inner corners of a square intact in %s rendering',
  (mode) => {
    const gc = testUtils.createGarbageCollector();
    const { setMask, draw, property, renderer } = maskScene(gc, mode);
    setMask((x, y) => Math.abs(x) <= 17 && Math.abs(y) <= 17);
    for (const [width, strength] of [
      [3, 0.2],
      [5, 0.8],
      [10, 1],
    ]) {
      property.setLabelOutlineThickness([
        mode === 'image' ? 10 * width : width,
      ]);
      const inner = (17.5 - width) * 10;
      const rgba = draw(strength);
      // Check the full bend for notches to either side of the diagonal.
      let errors = 0;
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          for (let x = inner - 20; x < inner + 20; ++x) {
            for (let y = inner - 20; y < inner + 20; ++y) {
              const col = center + (sx > 0 ? x : -x - 1);
              const row = center + (sy > 0 ? y : -y - 1);
              const stroke = sample(rgba, col, row) >= halfway;
              if (stroke !== (x >= inner || y >= inner)) ++errors;
            }
          }
        }
      }
      expect(errors, `width ${width}, smoothing ${strength}`).toBe(0);
    }

    // Move the inner edge onto the pixel centers and check its coverage.
    alignPixelCenters(renderer);
    const width = 10;
    property.setLabelOutlineThickness([mode === 'image' ? 10 * width : width]);
    const edge = center + (17.5 - width) * 10;
    const aligned = draw(1);
    for (let i = 0; i <= 25; ++i) {
      const a = sample(aligned, edge, edge - i);
      const b = sample(aligned, edge - i, edge);
      expect(Math.abs(a - halfway)).toBeLessThan(6);
      expect(Math.abs(b - halfway)).toBeLessThan(6);
    }
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each(['image', 'reslice', 'overlay'])(
  'antialiases the concave corner of an L at low smoothing in %s rendering',
  (mode) => {
    const gc = testUtils.createGarbageCollector();
    const { setMask, draw, property, renderer } = maskScene(gc, mode);
    alignPixelCenters(renderer);

    // The stroke follows the rounded corner between (1, 0.2) and (1, 0.4).
    setMask((x, y) => x >= 0 || y >= 0);
    property.setLabelOutlineThickness([mode === 'image' ? 20 : 2]);
    const corner = draw(0.2);
    const at = (x, y) => sample(corner, center + x, center + y);
    expect(at(10, 2)).toBeGreaterThan(240);
    expect(Math.abs(at(10, 3) - halfway)).toBeLessThan(16);
    expect(at(10, 4)).toBeLessThan(70);
    expect(at(4, 10)).toBeLessThan(70);
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each(['image', 'reslice', 'overlay'])(
  'keeps a round hole antialiased at low smoothing in %s rendering',
  (mode) => {
    const gc = testUtils.createGarbageCollector();
    const { setMask, draw, property, renderer } = maskScene(gc, mode);
    alignPixelCenters(renderer);
    setMask((x, y) => x * x + y * y > 64);
    property.setLabelOutlineThickness([mode === 'image' ? 10 : 1]);
    const ring = draw(0.2);
    // Check the transition near (6.7, 6.2) in each quadrant.
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const point = (x) => sample(ring, center + sx * x, center + sy * 62);
        expect(point(65)).toBeGreaterThan(240);
        expect(Math.abs(point(67) - halfway)).toBeLessThan(16);
        expect(point(68)).toBeLessThan(70);
      }
    }
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'keeps a single stroke over the rounded end of a one-voxel step',
  () => {
    const gc = testUtils.createGarbageCollector();
    const { setMask, draw, renderer } = maskScene(gc, 'reslice');
    setMask((x, y) => y <= 0 || (x === 0 && y <= 2));
    const zoom = 20;
    renderer.getActiveCamera().setParallelScale(side / (2 * zoom));
    for (const strength of [0.2, 0.4]) {
      const rgba = draw(strength);
      for (let x = center - zoom; x < center + zoom; ++x) {
        let runs = 0;
        let inside = false;
        for (let y = center - 2 * zoom; y < center + 4 * zoom; ++y) {
          const hit = sample(rgba, x, y) >= halfway;
          if (hit && !inside) ++runs;
          inside = hit;
        }
        expect(runs, `column ${x}, smoothing ${strength}`).toBe(1);
      }
    }
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each(['coronal', 'sagittal'])(
  'keeps the rim attached around a 2x2 opening on a thick-slice %s view',
  (view) => {
    const gc = testUtils.createGarbageCollector();
    const { setMask, labels, draw, plane, renderer, property } = maskScene(
      gc,
      'reslice',
      grid
    );
    const camera = renderer.getActiveCamera();
    const coronal = view === 'coronal';
    const normal = coronal ? [0, -1, 0] : [1, 0, 0];
    plane.setNormal(...normal);
    camera.setViewUp(0, 0, 1);
    camera.setParallelScale(grid / 4);
    setMask((x, y, z) => {
      const u = coronal ? x : y;
      return u < 0 || u > 1 || z < 0 || z > 1;
    });
    property.setLabelOutlineThickness([4]);
    for (const ratio of [2, 3, 10]) {
      labels.setSpacing(0.5, 0.5, 0.5 * ratio);
      const origin = labels.indexToWorld([
        mid + (coronal ? 0.5 : 0),
        mid + (coronal ? 0 : 0.5),
        mid + 0.5,
      ]);
      plane.setOrigin(...origin);
      camera.setFocalPoint(...origin);
      camera.setPosition(...origin.map((p, i) => p + 400 * normal[i]));
      renderer.resetCameraClippingRange();
      for (const strength of [0.4, 1]) {
        const rgba = draw(strength);
        const context = `spacing ratio ${ratio}, smoothing ${strength}`;
        expect(sample(rgba, center, center), context).toBe(0);
        // A ray across either side or end must go from the opening
        // to a single four-voxel stroke without a strip of fill.
        for (const sign of [-1, 1]) {
          for (const vertical of [false, true]) {
            let length = 0;
            let gap = 0;
            for (let i = 0; i < 160; ++i) {
              const t = center + (sign > 0 ? i : -i - 1);
              const v = vertical
                ? sample(rgba, center, t)
                : sample(rgba, t, center);
              if (v >= halfway) {
                expect(gap, context).toBeLessThanOrEqual(1);
                ++length;
              } else if (length || v > 24) {
                ++gap;
              }
            }
            expect(Math.abs(length - 40), context).toBeLessThanOrEqual(1);
          }
        }
        // The outer edge must round off towards both caps. A pinched
        // end gets wider again or separates into two bright runs.
        for (const sx of [-1, 1]) {
          for (const sy of [-1, 1]) {
            let last = 60;
            let errors = 0;
            for (let y = 0; y < 150; ++y) {
              let outer = -1;
              for (let x = 0; x < 60; ++x) {
                const px = center + (sx > 0 ? x : -x - 1);
                const py = center + (sy > 0 ? y : -y - 1);
                if (sample(rgba, px, py) >= halfway) {
                  if (outer !== -1 && x > outer + 1) ++errors;
                  outer = x;
                }
              }
              if (outer > last + 1) ++errors;
              last = outer;
            }
            expect(errors, context).toBe(0);
          }
        }
      }
    }
    gc.releaseResources();
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'keeps one-voxel gaps and the requested width under strong minification',
  () => {
    const gc = testUtils.createGarbageCollector();
    const n = 201;
    const buffer = 64;
    const { draw, values, labels, property, renderer } = scene(
      gc,
      'image',
      Uint8Array,
      3,
      n,
      buffer
    );
    const camera = renderer.getActiveCamera();
    opaqueOutline(property);
    property.setLabelOutlineThickness([10]);
    const axis = (n - 1) / 2;
    for (const vertical of [true, false]) {
      for (const pitch of [4, 8]) {
        camera.setParallelScale((buffer * pitch) / 2);
        for (let phase = 0; phase < pitch; ++phase) {
          const gap = axis + phase;
          for (let p = 0; p < values.length; ++p) {
            const k = vertical ? p % n : Math.floor(p / n) % n;
            values[p] = k === gap ? 0 : 1;
          }
          labels.getPointData().getScalars().dataChange();
          // Put one pixel center exactly ten screen pixels from a gap
          // between samples. Nearest-neighbor rendering misses this gap.
          const offset = gap + 0.5 - pitch / 2;
          const x = vertical ? offset : axis;
          const y = vertical ? axis : offset;
          camera.setFocalPoint(x, y, 1);
          camera.setPosition(x, y, 101);
          renderer.resetCameraClippingRange();
          const rgba = draw(0.4);
          const channel = (i) =>
            rgba[
              4 *
                (buffer / 2 +
                  (vertical ? i : 0) +
                  buffer * (buffer / 2 + (vertical ? 0 : i)))
            ];
          const context = `pitch ${pitch}, phase ${phase}, vertical ${vertical}`;
          expect(channel(5), context).toBeGreaterThan(240);
          expect(Math.abs(channel(10) - halfway), context).toBeLessThan(6);
          expect(channel(11), context).toBeLessThan(60);
        }
      }
    }
    gc.releaseResources();
  }
);

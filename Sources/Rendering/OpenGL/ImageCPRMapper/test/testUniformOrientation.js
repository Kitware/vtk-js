import { it, expect } from 'vitest';
import { mat3, mat4, quat } from 'gl-matrix';
import testUtils from 'vtk.js/Sources/Testing/testUtils';
import { createTrackedRenderView } from 'vtk.js/Sources/Testing/renderTestUtils';

import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkImageCPRMapper from 'vtk.js/Sources/Rendering/Core/ImageCPRMapper';
import vtkImageData from 'vtk.js/Sources/Common/DataModel/ImageData';
import vtkImageSlice from 'vtk.js/Sources/Rendering/Core/ImageSlice';
import vtkPolyData from 'vtk.js/Sources/Common/DataModel/PolyData';

const sideLen = 8;

// The same rotation of 90 degrees about z in each supported format. It turns
// the default tangent direction (x) into y.
const rotation = quat.setAxisAngle(quat.create(), [0, 0, 1], Math.PI / 2);
const orientations = [
  ['quat', Array.from(rotation)],
  ['mat4', Array.from(mat4.fromQuat(mat4.create(), rotation))],
  ['mat3', Array.from(mat3.fromQuat(mat3.create(), rotation))],
  ['vec3', [0, 1, 0]],
];

// Renders a CPR along z of an image whose value is y, and returns the red
// channel of a row of pixels across the CPR.
function renderRow(gc, orientation) {
  const { renderer, renderWindow, view } = createTrackedRenderView(gc);

  const values = new Float32Array(sideLen ** 3);
  for (let i = 0; i < values.length; i++) {
    values[i] = Math.floor(i / sideLen) % sideLen;
  }
  const imageData = vtkImageData.newInstance();
  imageData.setDimensions(sideLen, sideLen, sideLen);
  imageData
    .getPointData()
    .setScalars(vtkDataArray.newInstance({ name: 'scalars', values }));

  const centerline = vtkPolyData.newInstance();
  centerline
    .getPoints()
    .setData(Float32Array.from([3.5, 3.5, 0, 3.5, 3.5, sideLen - 1]), 3);
  centerline.getLines().setData(Uint16Array.from([2, 0, 1]));

  const mapper = gc.registerResource(vtkImageCPRMapper.newInstance());
  mapper.setUseUniformOrientation(true);
  mapper.setUniformOrientation(orientation);
  mapper.setImageData(imageData);
  mapper.setCenterlineData(centerline);
  mapper.setWidth(sideLen - 1);

  const actor = gc.registerResource(vtkImageSlice.newInstance());
  actor.setMapper(mapper);
  actor.getProperty().setColorWindow(sideLen - 1);
  actor.getProperty().setColorLevel((sideLen - 1) / 2);

  renderer.addActor(actor);
  renderer.resetCamera();
  renderWindow.render();

  const gl = view.getContext();
  const width = 200;
  const pixels = new Uint8Array(4 * width);
  gl.readPixels(0, 100, width, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  return Array.from(pixels.filter((_v, i) => i % 4 === 0));
}

it.each(orientations)('converts a %s uniform orientation', (_name, value) => {
  const mapper = vtkImageCPRMapper.newInstance();
  mapper.setUniformOrientation(value);
  const q = mapper.getUniformOrientationQuaternion();
  // q and -q are the same rotation
  expect(Math.abs(quat.dot(q, rotation))).toBeCloseTo(1, 5);
});

it.each([
  ...orientations,
  ['scaled quat', Array.from(quat.scale(quat.create(), rotation, 2))],
  ['scaled vec3', [0, 2, 0]],
])('gives the uniform direction of a %s', (_name, value) => {
  const mapper = vtkImageCPRMapper.newInstance();
  mapper.setUniformOrientation(value);
  expect(quat.length(mapper.getUniformOrientationQuaternion())).toBeCloseTo(
    1,
    5
  );
  const direction = mapper.getUniformDirection();
  [0, 1, 0].forEach((v, i) => expect(direction[i]).toBeCloseTo(v, 5));
});

it('normalizes a vec3 uniform orientation', () => {
  const mapper = vtkImageCPRMapper.newInstance();
  mapper.setUniformOrientation([1, 1, 0]);
  const direction = mapper.getUniformDirection();
  [Math.SQRT1_2, Math.SQRT1_2, 0].forEach((v, i) =>
    expect(direction[i]).toBeCloseTo(v, 5)
  );
});

it.skipIf(__VTK_TEST_NO_WEBGL__)(
  'renders the same image for each uniform orientation format',
  () => {
    const gc = testUtils.createGarbageCollector();
    const rows = orientations.map(([, value]) => renderRow(gc, value));
    // The quaternion samples along y, so the row shows the gradient
    expect(Math.max(...rows[0]) - Math.min(...rows[0])).toBeGreaterThan(100);
    rows.slice(1).forEach((row) => {
      const maxDiff = Math.max(...row.map((v, j) => Math.abs(v - rows[0][j])));
      expect(maxDiff).toBeLessThanOrEqual(2);
    });
    gc.releaseResources();
  }
);

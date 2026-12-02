import { it, expect } from 'vitest';
import { vec3 } from 'gl-matrix';
import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkImageData from 'vtk.js/Sources/Common/DataModel/ImageData';
import vtkImageMarchingCubes from 'vtk.js/Sources/Filters/General/ImageMarchingCubes';
import * as vtkMath from 'vtk.js/Sources/Common/Core/Math';

const DIMENSIONS = [5, 4, 3];

// The scalars are the i index of each point, so the contour at 1.5 is the
// plane i = 1.5.
function contourImage(direction, applyDirection = true) {
  const image = vtkImageData.newInstance({
    origin: [10, 20, 30],
    spacing: [1, 2, 3],
    direction,
  });
  image.setDimensions(DIMENSIONS);

  const size = DIMENSIONS[0] * DIMENSIONS[1] * DIMENSIONS[2];
  const scalars = new Float32Array(size);
  for (let idx = 0; idx < size; idx++) {
    scalars[idx] = idx % DIMENSIONS[0];
  }
  image
    .getPointData()
    .setScalars(vtkDataArray.newInstance({ name: 'scalars', values: scalars }));

  const marchingCubes = vtkImageMarchingCubes.newInstance({
    contourValue: 1.5,
    computeNormals: true,
    mergePoints: true,
    applyDirection,
  });
  marchingCubes.setInputData(image);
  return { image, output: marchingCubes.getOutputData() };
}

// Dot product of the normal of each triangle with the normal of its first point
function getTriangleSides(polyData) {
  const points = polyData.getPoints().getData();
  const normals = polyData.getPointData().getNormals().getData();
  const polys = polyData.getPolys().getData();
  const sides = [];
  for (let offset = 0; offset < polys.length; offset += 4) {
    const [p0, p1, p2] = [1, 2, 3].map((corner) => {
      const pointId = polys[offset + corner];
      return points.slice(3 * pointId, 3 * pointId + 3);
    });
    const triangleNormal = vtkMath.cross(
      vtkMath.subtract(p1, p0, []),
      vtkMath.subtract(p2, p0, []),
      []
    );
    const pointId = polys[offset + 1];
    sides.push(
      Math.sign(
        vtkMath.dot(triangleNormal, normals.slice(3 * pointId, 3 * pointId + 3))
      )
    );
  }
  return sides;
}

it('Test vtkImageMarchingCubes with the identity direction', () => {
  const { output } = contourImage([1, 0, 0, 0, 1, 0, 0, 0, 1]);

  expect(output.getNumberOfPolys()).toBe(12);
  expect(output.getBounds()).toEqual([11.5, 11.5, 20, 26, 30, 36]);
  const normals = output.getPointData().getNormals().getData();
  for (let idx = 0; idx < normals.length; idx += 3) {
    expect(Array.from(normals.slice(idx, idx + 3))).toEqual([-1, 0, 0]);
  }
});

it('Test vtkImageMarchingCubes leaves the direction out by default', () => {
  const rotation = [0, 1, 0, -1, 0, 0, 0, 0, 1];
  const { image, output } = contourImage(rotation, false);

  expect(vtkImageMarchingCubes.newInstance().getApplyDirection()).toBe(false);
  expect(output.getBounds()).toEqual([11.5, 11.5, 20, 26, 30, 36]);
  const normals = output.getPointData().getNormals().getData();
  for (let idx = 0; idx < normals.length; idx += 3) {
    expect(Array.from(normals.slice(idx, idx + 3))).toEqual([-1, 0, 0]);
  }

  // buildDirectionMatrix takes these points to the ones of applyDirection
  const matrix = vtkImageMarchingCubes.buildDirectionMatrix(image);
  const points = output.getPoints().getData();
  const rotatedPoints = contourImage(rotation).output.getPoints().getData();
  expect(points.length).toBe(rotatedPoints.length);
  for (let idx = 0; idx < points.length; idx += 3) {
    const point = vec3.transformMat4([], points.slice(idx, idx + 3), matrix);
    expect(
      vtkMath.areEquals(point, rotatedPoints.slice(idx, idx + 3))
    ).toBeTruthy();
  }
});

it('Test vtkImageMarchingCubes with a rotated direction', () => {
  // The i axis of the image is +y and its j axis is -x
  const { image, output } = contourImage([0, 1, 0, -1, 0, 0, 0, 0, 1]);

  expect(output.getNumberOfPolys()).toBe(12);
  expect(output.getBounds()).toEqual([4, 10, 21.5, 21.5, 30, 36]);

  const points = output.getPoints().getData();
  for (let idx = 0; idx < points.length; idx += 3) {
    const index = image.worldToIndex(points.slice(idx, idx + 3));
    expect(index[0]).toBeCloseTo(1.5);
  }

  const normals = output.getPointData().getNormals().getData();
  for (let idx = 0; idx < normals.length; idx += 3) {
    expect(
      vtkMath.areEquals(normals.slice(idx, idx + 3), [0, -1, 0])
    ).toBeTruthy();
  }
});

it('Test vtkImageMarchingCubes with a flipped direction', () => {
  const identity = contourImage([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  // The k axis of the image is -z, the determinant of the direction is -1
  const flipped = contourImage([1, 0, 0, 0, 1, 0, 0, 0, -1]);

  expect(flipped.output.getBounds()).toEqual([11.5, 11.5, 20, 26, 24, 30]);

  // The normals stay on the same side of the triangles
  expect(getTriangleSides(flipped.output)).toEqual(
    getTriangleSides(identity.output)
  );
});

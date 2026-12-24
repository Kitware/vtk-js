import { it, expect } from 'vitest';
import vtkPoints from 'vtk.js/Sources/Common/Core/Points';
import vtkPolyLine from 'vtk.js/Sources/Common/DataModel/PolyLine';

it('Test vtkPolyLine intersectWithLine gives the hit segment', () => {
  const points = vtkPoints.newInstance();
  points.setData(Float32Array.from([0, 0, 0, 1, 0, 0, 1, 1, 0, 2, 1, 0]));
  const polyLine = vtkPolyLine.newInstance();
  polyLine.initialize(points, [0, 1, 2, 3]);

  const intersect = (px, py) => {
    const x = [];
    const pcoords = [];
    const result = polyLine.intersectWithLine(
      0,
      1,
      [px, py, 1],
      [px, py, -1],
      0.01,
      x,
      pcoords
    );
    return { ...result, x, pcoords };
  };

  const first = intersect(0.25, 0);
  expect(first.intersect).toBe(1);
  expect(first.subId).toBe(0);
  expect(first.t).toBeCloseTo(0.5);
  expect(first.pcoords[0]).toBeCloseTo(0.25);
  expect(first.x[0]).toBeCloseTo(0.25);
  expect(first.x[1]).toBeCloseTo(0);

  const second = intersect(1, 0.75);
  expect(second.subId).toBe(1);
  expect(second.pcoords[0]).toBeCloseTo(0.75);
  expect(second.x[1]).toBeCloseTo(0.75);

  expect(intersect(0.5, 0.5).intersect).toBe(0);
});

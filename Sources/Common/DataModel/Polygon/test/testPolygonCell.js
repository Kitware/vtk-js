import { it, expect } from 'vitest';
import vtkPoints from 'vtk.js/Sources/Common/Core/Points';
import vtkPolygon from 'vtk.js/Sources/Common/DataModel/Polygon';

const TOLERANCE = 0.01;

// An L shape in the plane z = 0.1. The first point is not in the polygon.
function createPolygon() {
  const points = vtkPoints.newInstance();
  points.setData(
    Float32Array.from([
      9, 9, 9, 0, 0, 0.1, 2, 0, 0.1, 2, 1, 0.1, 1, 1, 0.1, 1, 2, 0.1, 0, 2, 0.1,
    ])
  );
  const polygon = vtkPolygon.newInstance();
  polygon.initialize(points, [1, 2, 3, 4, 5, 6]);
  return polygon;
}

function intersect(polygon, p1, p2) {
  const x = [];
  const pcoords = [];
  const result = polygon.intersectWithLine(p1, p2, TOLERANCE, x, pcoords);
  return { ...result, x, pcoords };
}

it('Test vtkPolygon intersectWithLine', () => {
  const polygon = createPolygon();
  expect(polygon.getCellDimension()).toBe(2);

  const hit = intersect(polygon, [1.5, 0.5, 1.1], [1.5, 0.5, -0.9]);
  expect(hit.intersect).toBe(1);
  expect(hit.betweenPoints).toBe(true);
  expect(hit.t).toBeCloseTo(0.5);
  expect(hit.x[0]).toBeCloseTo(1.5);
  expect(hit.x[1]).toBeCloseTo(0.5);
  expect(hit.x[2]).toBeCloseTo(0.1);
  expect(polygon.getParametricDistance(hit.pcoords)).toBe(0);

  const isHit = (x, y, z1, z2) =>
    intersect(polygon, [x, y, z1], [x, y, z2]).intersect;
  // In the bounds of the polygon, but not inside
  expect(isHit(1.5, 1.5, 1, -1)).toBe(0);
  // Near an edge: within the tolerance, then not
  expect(isHit(2.005, 0.5, 1, -1)).toBe(1);
  expect(isHit(1.5, 1.005, 1, -1)).toBe(1);
  expect(isHit(2.02, 0.5, 1, -1)).toBe(0);
  // The plane is not between the two points
  expect(isHit(0.5, 0.5, 3, 2)).toBe(0);
  // The line is parallel to the plane
  expect(intersect(polygon, [0, 0.5, 1], [2, 0.5, 1]).intersect).toBe(0);
});

it('Test vtkPolygon intersectWithLine on a degenerate polygon', () => {
  const points = vtkPoints.newInstance();
  points.setData(
    Float32Array.from([0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0, 4, 0, 0])
  );
  const polygon = vtkPolygon.newInstance();
  polygon.initialize(points, [0, 1, 2, 3, 4]);

  expect(intersect(polygon, [1, 0, 1], [1, 0, -1]).intersect).toBe(0);
  expect(polygon.evaluatePosition([1, 0, 0], [], [], []).evaluation).toBe(-1);
});

it('Test vtkPolygon intersectWithLine on a tilted polygon', () => {
  // A square of side 2 in the plane z = x
  const points = vtkPoints.newInstance();
  points.setData(Float32Array.from([0, 0, 0, 2, 0, 2, 2, 2, 2, 0, 2, 0]));
  const polygon = vtkPolygon.newInstance();
  polygon.initialize(points, [0, 1, 2, 3]);

  const hit = intersect(polygon, [0.5, 1.5, 3], [0.5, 1.5, -1]);
  expect(hit.intersect).toBe(1);
  expect(hit.x[2]).toBeCloseTo(0.5);
  expect(hit.pcoords[0]).toBeCloseTo(0.25);
  expect(hit.pcoords[1]).toBeCloseTo(0.75);

  // On an edge and on a vertex
  expect(intersect(polygon, [1, 0, 3], [1, 0, -1]).intersect).toBe(1);
  expect(intersect(polygon, [2, 2, 3], [2, 2, -1]).intersect).toBe(1);
  expect(intersect(polygon, [2.1, 1, 3], [2.1, 1, -1]).intersect).toBe(0);
});

it('Test vtkPolygon intersectWithLine on an almost flat polygon', () => {
  // The points are not exactly in a plane, because of rounding errors
  const points = vtkPoints.newInstance();
  points.setData(
    Float32Array.from([0, 0, 1, 2, 0, 1, 2, 2, 1, 0, 2, 1 + 1.2e-7])
  );
  const polygon = vtkPolygon.newInstance();
  polygon.initialize(points, [0, 1, 2, 3]);

  expect(intersect(polygon, [1.9, 0.1, 2], [1.9, 0.1, 0]).intersect).toBe(1);
  expect(intersect(polygon, [0.1, 1.9, 2], [0.1, 1.9, 0]).intersect).toBe(1);
  expect(intersect(polygon, [2.1, 0.1, 2], [2.1, 0.1, 0]).intersect).toBe(0);
});

it('Test vtkPolygon evaluatePosition', () => {
  const polygon = createPolygon();
  const closestPoint = [];
  const pcoords = [];
  const weights = [];
  const evaluate = (x) =>
    polygon.evaluatePosition(x, closestPoint, pcoords, weights);

  // Above the polygon
  let result = evaluate([0.5, 0.5, 0.6]);
  expect(result.evaluation).toBe(1);
  expect(result.dist2).toBeCloseTo(0.25);
  expect(closestPoint[0]).toBeCloseTo(0.5);
  expect(closestPoint[1]).toBeCloseTo(0.5);
  expect(closestPoint[2]).toBeCloseTo(0.1);
  expect(pcoords[0]).toBeCloseTo(0.25);
  expect(pcoords[1]).toBeCloseTo(0.25);
  expect(weights).toHaveLength(6);

  // In the notch of the L, nearest to the edge x = 1
  result = evaluate([1.2, 1.7, 0.1]);
  expect(result.evaluation).toBe(0);
  expect(result.dist2).toBeCloseTo(0.04);
  expect(closestPoint[0]).toBeCloseTo(1);
  expect(closestPoint[1]).toBeCloseTo(1.7);

  // Out of the bounds, nearest to a vertex
  result = evaluate([-3, -4, 0.1]);
  expect(result.evaluation).toBe(0);
  expect(result.dist2).toBeCloseTo(25);
  expect(closestPoint[0]).toBeCloseTo(0);
  expect(closestPoint[1]).toBeCloseTo(0);
});

it('Test vtkPolygon evaluateLocation', () => {
  const polygon = createPolygon();
  const { pcoords } = intersect(polygon, [1.5, 0.5, 1], [1.5, 0.5, -1]);

  const x = [];
  const weights = [];
  polygon.evaluateLocation(pcoords, x, weights);

  expect(x[0]).toBeCloseTo(1.5);
  expect(x[1]).toBeCloseTo(0.5);
  expect(x[2]).toBeCloseTo(0.1);
  expect(weights).toHaveLength(6);
  expect(weights.reduce((sum, weight) => sum + weight, 0)).toBeCloseTo(1);

  // At a point of the polygon, only this point counts
  const corner = intersect(polygon, [1, 1, 1], [1, 1, -1]);
  polygon.evaluateLocation(corner.pcoords, x, weights);
  weights.forEach((weight, i) => expect(weight).toBeCloseTo(i === 3 ? 1 : 0));
});

it('Test vtkPolygon triangulate still uses setPoints', () => {
  const polygon = vtkPolygon.newInstance();
  expect(polygon.triangulate()).toBe(null);
  polygon.setPoints([
    [0, 0, 0],
    [1, 0, 0],
    [1, 1, 0],
    [0, 1, 0],
  ]);
  expect(polygon.triangulate()).toBe(true);
  expect(polygon.getPointArray()).toHaveLength(18);
});

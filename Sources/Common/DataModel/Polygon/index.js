import macro from 'vtk.js/Sources/macros';
import * as vtkMath from 'vtk.js/Sources/Common/Core/Math';
import vtkCell from 'vtk.js/Sources/Common/DataModel/Cell';
import vtkLine from 'vtk.js/Sources/Common/DataModel/Line';
import vtkPlane from 'vtk.js/Sources/Common/DataModel/Plane';
import vtkPriorityQueue from 'vtk.js/Sources/Common/Core/PriorityQueue';
import vtkBoundingBox from 'vtk.js/Sources/Common/DataModel/BoundingBox';
import { CellType } from 'vtk.js/Sources/Common/DataModel/CellTypes/Constants';
import { IntersectionState } from 'vtk.js/Sources/Common/DataModel/Line/Constants';
import {
  PolygonWithPointIntersectionState,
  EPSILON,
  FLOAT_EPSILON,
  TOLERANCE,
} from './Constants';

// ----------------------------------------------------------------------------
// Global methods
// ----------------------------------------------------------------------------

// Given the line (p0,p1), determine if the given point is located to the left
// of, on, or to the right of a line (with the function returning >0, ==0, or
// <0 respectively). The points are assumed 3D points, but projected into
// one of x-y-z planes; hence the indices axis0 and axis1 specify which plane
// the computation is to be performed on.
function pointLocation(axis0, axis1, p0, p1, point) {
  return (
    (p1[axis0] - p0[axis0]) * (point[axis1] - p0[axis1]) -
    (point[axis0] - p0[axis0]) * (p1[axis1] - p0[axis1])
  );
}

//------------------------------------------------------------------------------

function pointInPolygon(point, vertices, bounds, normal) {
  // Do a quick bounds check to throw out trivial cases.
  // winding plane.
  if (
    point[0] < bounds[0] ||
    point[0] > bounds[1] ||
    point[1] < bounds[2] ||
    point[1] > bounds[3] ||
    point[2] < bounds[4] ||
    point[2] > bounds[5]
  ) {
    return PolygonWithPointIntersectionState.OUTSIDE;
  }

  //  Check that the normal is non-zero.
  if (vtkMath.normalize(normal) <= FLOAT_EPSILON) {
    return PolygonWithPointIntersectionState.FAILURE;
  }

  // Assess whether the point lies on the boundary of the polygon. Points on
  // the boundary are considered inside the polygon. Need to define a small
  // tolerance relative to the bounding box diagonal length of the polygon.
  let tol2 =
    TOLERANCE *
    ((bounds[1] - bounds[0]) * (bounds[1] - bounds[0]) +
      (bounds[3] - bounds[2]) * (bounds[3] - bounds[2]) +
      (bounds[5] - bounds[4]) * (bounds[5] - bounds[4]));
  tol2 *= tol2;
  tol2 = tol2 === 0.0 ? FLOAT_EPSILON : tol2;
  const p0 = [];
  const p1 = [];

  for (let i = 0; i < vertices.length;) {
    // Check coincidence to polygon vertices
    p0[0] = vertices[i++];
    p0[1] = vertices[i++];
    p0[2] = vertices[i++];
    if (vtkMath.distance2BetweenPoints(point, p0) <= tol2) {
      return PolygonWithPointIntersectionState.INSIDE;
    }

    // Check coincidence to polygon edges
    const { distance, t } = vtkLine.distanceToLine(point, p0, p1);
    if (distance <= tol2 && t > 0.0 && t < 1.0) {
      return PolygonWithPointIntersectionState.INSIDE;
    }
  }

  // If here, begin computation of the winding number. This method works for
  // points/polygons arbitrarily oriented in 3D space.  Hence a projection
  // onto one of the x-y-z coordinate planes using the maximum normal
  // component. The computation will be performed in the (axis0, axis1) plane.
  let axis0;
  let axis1;
  if (Math.abs(normal[0]) > Math.abs(normal[1])) {
    if (Math.abs(normal[0]) > Math.abs(normal[2])) {
      axis0 = 1;
      axis1 = 2;
    } else {
      axis0 = 0;
      axis1 = 1;
    }
  } else if (Math.abs(normal[1]) > Math.abs(normal[2])) {
    axis0 = 0;
    axis1 = 2;
  } else {
    axis0 = 0;
    axis1 = 1;
  }

  // Compute the winding number wn. If after processing all polygon edges
  // wn == 0, then the point is outside.  Otherwise, the point is inside the
  // polygon. Process all polygon edges determining if there are ascending or
  // descending crossings of the line axis1=constant.
  let wn = 0;
  for (let i = 0; i < vertices.length;) {
    p0[0] = vertices[i++];
    p0[1] = vertices[i++];
    p0[2] = vertices[i++];
    if (i < vertices.length) {
      p1[0] = vertices[i];
      p1[1] = vertices[i + 1];
      p1[2] = vertices[i + 2];
    } else {
      p1[0] = vertices[0];
      p1[1] = vertices[1];
      p1[2] = vertices[2];
    }

    if (p0[axis1] <= point[axis1]) {
      if (p1[axis1] > point[axis1]) {
        // if an upward crossing
        if (pointLocation(axis0, axis1, p0, p1, point) > 0) {
          // if x left of edge
          ++wn; // a valid up intersect, increment the winding number
        }
      }
    } else if (p1[axis1] <= point[axis1]) {
      // if a downward crossing
      if (pointLocation(axis0, axis1, p0, p1, point) < 0) {
        // if x right of edge
        --wn; // a valid down intersect, decrement the winding number
      }
    }
  } // Over all polygon edges

  // A winding number == 0 is outside the polygon
  return wn === 0
    ? PolygonWithPointIntersectionState.OUTSIDE
    : PolygonWithPointIntersectionState.INSIDE;
}

// ---------------------------------------------------
/**
 * Simple utility method for computing polygon bounds.
 * Returns the sum of the squares of the dimensions.
 * Requires a poly with at least one point.
 *
 * @param {Array<Number>|TypedArray<Number>} poly
 * @param {vtkPoints} points
 * @param {Bound} bounds
 */
export function getBounds(poly, points, bounds) {
  const n = poly.length;
  const p = [];

  points.getPoint(poly[0], p);
  bounds[0] = p[0];
  bounds[1] = p[0];
  bounds[2] = p[1];
  bounds[3] = p[1];
  bounds[4] = p[2];
  bounds[5] = p[2];

  for (let j = 1; j < n; j++) {
    points.getPoint(poly[j], p);
    vtkBoundingBox.addPoint(bounds, ...p);
  }
  const length = vtkBoundingBox.getLengths(bounds);
  return vtkMath.dot(length, length);
}

// ---------------------------------------------------
/**
 * Compute the normal of a polygon and return its norm.
 *
 * TBD: This does the same thing as vtkPolygon.computeNormal,
 * but in a more generic way. Maybe we can keep the public
 * static method somehow and have the private method use it instead.
 *
 * @param {Array<Number>|TypedArray<Number>} poly
 * @param {vtkPoints} points
 * @param {Vector3} normal
 * @returns {Number}
 */
export function getNormal(poly, points, normal) {
  normal.length = 3;
  normal[0] = 0.0;
  normal[1] = 0.0;
  normal[2] = 0.0;

  const p0 = [];
  let p1 = [];
  let p2 = [];
  const v1 = [];
  const v2 = [];

  points.getPoint(poly[0], p0);
  points.getPoint(poly[1], p1);

  for (let j = 2; j < poly.length; j++) {
    points.getPoint(poly[j], p2);
    vtkMath.subtract(p2, p1, v1);
    vtkMath.subtract(p0, p1, v2);

    const n = [0, 0, 0];
    vtkMath.cross(v1, v2, n);
    vtkMath.add(normal, n, normal);

    [p1, p2] = [p2, p1];
  }

  return vtkMath.normalize(normal);
}

/**
 * Compute the centroid of a polygon.
 * @param {Array<number>} poly - Array of point indices for the polygon
 * @param {vtkPoints} points - vtkPoints instance
 * @param {Vector3} [centroid] - Optional output array (length 3)
 * @returns {Vector3} The centroid as [x, y, z]
 */
export function computeCentroid(poly, points, centroid = [0, 0, 0]) {
  centroid[0] = 0;
  centroid[1] = 0;
  centroid[2] = 0;
  const n = poly.length;
  const p = [];
  for (let i = 0; i < n; i++) {
    points.getPoint(poly[i], p);
    centroid[0] += p[0];
    centroid[1] += p[1];
    centroid[2] += p[2];
  }
  centroid[0] /= n;
  centroid[1] /= n;
  centroid[2] /= n;
  return centroid;
}

// ----------------------------------------------------------------------------
// Static API
// ----------------------------------------------------------------------------

const STATIC = {
  PolygonWithPointIntersectionState,
  pointInPolygon,
  getBounds,
  getNormal,
  computeCentroid,
};

// ----------------------------------------------------------------------------
// vtkPolygon methods
// ----------------------------------------------------------------------------

function vtkPolygon(publicAPI, model) {
  // Set our classname
  model.classHierarchy.push('vtkPolygon');

  function computeNormal() {
    const v1 = [0, 0, 0];
    const v2 = [0, 0, 0];
    model.normal = [0, 0, 0];
    const anchor = [...model.firstPoint.point];

    let point = model.firstPoint;
    for (let i = 0; i < model.pointCount; i++) {
      vtkMath.subtract(point.point, anchor, v1);
      vtkMath.subtract(point.next.point, anchor, v2);

      const n = [0, 0, 0];
      vtkMath.cross(v1, v2, n);
      vtkMath.add(model.normal, n, model.normal);

      point = point.next;
    }

    return vtkMath.normalize(model.normal);
  }

  function computeMeasure(point) {
    const v1 = [0, 0, 0];
    const v2 = [0, 0, 0];
    const v3 = [0, 0, 0];
    const v4 = [0, 0, 0];

    vtkMath.subtract(point.point, point.previous.point, v1);
    vtkMath.subtract(point.next.point, point.point, v2);
    vtkMath.subtract(point.previous.point, point.next.point, v3);
    vtkMath.cross(v1, v2, v4);

    const area = vtkMath.dot(v4, model.normal);

    if (area <= 0) {
      return -1;
    }

    const perimeter = vtkMath.norm(v1) + vtkMath.norm(v2) + vtkMath.norm(v3);

    return (perimeter * perimeter) / area;
  }

  function canRemoveVertex(point) {
    if (model.pointCount <= 3) {
      return true;
    }

    const previous = point.previous;
    const next = point.next;

    const v = [0, 0, 0];
    vtkMath.subtract(next.point, previous.point, v);

    const sN = [0, 0, 0];
    vtkMath.cross(v, model.normal, sN);
    vtkMath.normalize(sN);
    if (vtkMath.norm(sN) === 0) {
      return false;
    }

    let val = vtkPlane.evaluate(sN, previous.point, next.next.point);
    // eslint-disable-next-line no-nested-ternary
    let currentSign = val > EPSILON ? 1 : val < -EPSILON ? -1 : 0;
    let oneNegative = currentSign < 0 ? 1 : 0;

    for (
      let vertex = next.next.next;
      vertex.id !== previous.id;
      vertex = vertex.next
    ) {
      const previousVertex = vertex.previous;
      val = vtkPlane.evaluate(sN, previous.point, vertex.point);
      // eslint-disable-next-line no-nested-ternary
      const sign = val > EPSILON ? 1 : val < -EPSILON ? -1 : 0;

      if (sign !== currentSign) {
        if (!oneNegative) {
          oneNegative = sign <= 0 ? 1 : 0;
        }

        if (
          vtkLine.intersection(
            previous.point,
            next.point,
            vertex.point,
            previousVertex.point,
            [0],
            [0]
          ) === IntersectionState.YES_INTERSECTION
        ) {
          return false;
        }
        currentSign = sign;
      }
    }

    return oneNegative === 1;
  }

  function removePoint(point, queue) {
    model.pointCount -= 1;

    const previous = point.previous;
    const next = point.next;

    model.tris = model.tris.concat(point.point);
    model.tris = model.tris.concat(next.point);
    model.tris = model.tris.concat(previous.point);

    previous.next = next;
    next.previous = previous;

    queue.deleteById(previous.id);
    queue.deleteById(next.id);

    const previousMeasure = computeMeasure(previous);
    if (previousMeasure > 0) {
      queue.push(previousMeasure, previous);
    }

    const nextMeasure = computeMeasure(next);
    if (nextMeasure > 0) {
      queue.push(nextMeasure, next);
    }

    if (point.id === model.firstPoint.id) {
      model.firstPoint = next;
    }
  }

  function earCutTriangulation() {
    computeNormal();

    const vertexQueue = vtkPriorityQueue.newInstance();
    let point = model.firstPoint;
    for (let i = 0; i < model.pointCount; i++) {
      const measure = computeMeasure(point);
      if (measure > 0) {
        vertexQueue.push(measure, point);
      }

      point = point.next;
    }

    while (model.pointCount > 2 && vertexQueue.length() > 0) {
      if (model.pointCount === vertexQueue.length()) {
        // convex
        const pointToRemove = vertexQueue.pop();
        removePoint(pointToRemove, vertexQueue);
      } else {
        // concave
        const pointToRemove = vertexQueue.pop();
        if (canRemoveVertex(pointToRemove)) {
          removePoint(pointToRemove, vertexQueue);
        }
      }
    }

    return model.pointCount <= 2;
  }

  publicAPI.triangulate = () => {
    if (!model.firstPoint) {
      return null;
    }

    return earCutTriangulation();
  };

  publicAPI.setPoints = (points) => {
    model.pointCount = points.length;

    model.firstPoint = {
      id: 0,
      point: points[0],
      next: null,
      previous: null,
    };

    let currentPoint = model.firstPoint;
    for (let i = 1; i < model.pointCount; i++) {
      currentPoint.next = {
        id: i,
        point: points[i],
        next: null,
        previous: currentPoint,
      };
      currentPoint = currentPoint.next;
    }

    model.firstPoint.previous = currentPoint;
    currentPoint.next = model.firstPoint;
  };

  publicAPI.getPointArray = () => model.tris;

  publicAPI.getCellType = () => CellType.VTK_POLYGON;

  publicAPI.getCellDimension = () => 2;

  // The normal of the points set with initialize
  function getCellNormal(n) {
    return getNormal(
      model.pointsIds.map((_, i) => i),
      model.points,
      n
    );
  }

  /**
   * Compute the parametric coordinate system of the polygon: `p0` is its
   * origin, `p10` and `p20` its axes, and `n` the normal of the polygon.
   * All the points of the polygon are in the range 0 <= s, t <= 1.
   * @returns {Boolean} false if the polygon is degenerate
   */
  function parameterizePolygon(p0, p10, p20, n) {
    const numPts = publicAPI.getNumberOfPoints();
    if (numPts < 3) {
      return false;
    }

    // This is a two pass process: first create a p' coordinate system
    // that is then adjusted to ensure that the polygon points are all in
    // the range 0<=s,t<=1. The p' system is defined by the polygon normal,
    // first vertex and the first edge.
    getCellNormal(n);
    const x1 = [];
    const x2 = [];
    model.points.getPoint(0, x1);
    model.points.getPoint(1, x2);
    for (let i = 0; i < 3; i++) {
      p0[i] = x1[i];
      p10[i] = x2[i] - x1[i];
    }
    vtkMath.cross(n, p10, p20);

    // Determine lengths of edges
    const l10 = vtkMath.dot(p10, p10);
    const l20 = vtkMath.dot(p20, p20);
    if (l10 === 0.0 || l20 === 0.0) {
      return false;
    }

    // Now evaluate all polygon points to determine min/max parametric
    // coordinate values. The first vertex has (s,t) = (0,0).
    const sbounds = [0.0, 0.0];
    const tbounds = [0.0, 0.0];
    const p = [];
    for (let i = 1; i < numPts; i++) {
      model.points.getPoint(i, x1);
      vtkMath.subtract(x1, p0, p);
      const s = vtkMath.dot(p, p10) / l10;
      const t = vtkMath.dot(p, p20) / l20;
      sbounds[0] = Math.min(s, sbounds[0]);
      sbounds[1] = Math.max(s, sbounds[1]);
      tbounds[0] = Math.min(t, tbounds[0]);
      tbounds[1] = Math.max(t, tbounds[1]);
    }

    // Re-evaluate coordinate system
    for (let i = 0; i < 3; i++) {
      const p1 = p0[i] + sbounds[1] * p10[i] + tbounds[0] * p20[i];
      const p2 = p0[i] + sbounds[0] * p10[i] + tbounds[1] * p20[i];
      p0[i] = p0[i] + sbounds[0] * p10[i] + tbounds[0] * p20[i];
      p10[i] = p1 - p0[i];
      p20[i] = p2 - p0[i];
    }
    return true;
  }

  // Compute interpolation weights using 1/r**2 normalized sum.
  function interpolateFunctions(x, weights) {
    const numPts = publicAPI.getNumberOfPoints();
    const pt = [];
    let sum = 0.0;
    for (let i = 0; i < numPts; i++) {
      model.points.getPoint(i, pt);
      weights[i] = vtkMath.distance2BetweenPoints(x, pt);
      if (weights[i] === 0.0) {
        // exact hit
        for (let j = 0; j < numPts; j++) {
          weights[j] = 0.0;
        }
        weights[i] = 1.0;
        return;
      }
      weights[i] = 1.0 / weights[i];
      sum += weights[i];
    }
    for (let i = 0; i < numPts; i++) {
      weights[i] /= sum;
    }
  }

  publicAPI.evaluatePosition = (x, closestPoint, pcoords, weights) => {
    const outObj = { subId: 0, dist2: 0, evaluation: -1 };
    pcoords[0] = 0.0;
    pcoords[1] = 0.0;
    pcoords[2] = 0.0;

    const p0 = [];
    const p10 = [];
    const p20 = [];
    const n = [];
    if (!parameterizePolygon(p0, p10, p20, n)) {
      return outObj;
    }
    interpolateFunctions(x, weights);
    const cp = [];
    vtkPlane.projectPoint(x, p0, n, cp);

    const ray = vtkMath.subtract(cp, p0, []);
    pcoords[0] = vtkMath.dot(ray, p10) / vtkMath.dot(p10, p10);
    pcoords[1] = vtkMath.dot(ray, p20) / vtkMath.dot(p20, p20);

    // Make sure that all bounding box sides have non-zero thickness. This
    // prevents tolerancing issues when the polygon lies on a coordinate plane.
    // The points are usually Float32, so the margin depends on the size of the
    // polygon, unlike in VTK C++.
    const bounds = vtkBoundingBox.inflate(
      publicAPI.getBounds(),
      EPSILON * Math.sqrt(publicAPI.getLength2())
    );

    if (
      pcoords[0] >= 0.0 &&
      pcoords[0] <= 1.0 &&
      pcoords[1] >= 0.0 &&
      pcoords[1] <= 1.0 &&
      pointInPolygon(cp, model.points.getData(), bounds, n) ===
        PolygonWithPointIntersectionState.INSIDE
    ) {
      if (closestPoint) {
        closestPoint[0] = cp[0];
        closestPoint[1] = cp[1];
        closestPoint[2] = cp[2];
        outObj.dist2 = vtkMath.distance2BetweenPoints(x, closestPoint);
      }
      outObj.evaluation = 1;
      return outObj;
    }

    // If here, point is outside of polygon, so need to find distance to boundary
    if (closestPoint) {
      const numPts = publicAPI.getNumberOfPoints();
      const pt1 = [];
      const pt2 = [];
      const closest = [];
      outObj.dist2 = Number.MAX_VALUE;
      for (let i = 0; i < numPts; i++) {
        model.points.getPoint(i, pt1);
        model.points.getPoint((i + 1) % numPts, pt2);
        const { distance } = vtkLine.distanceToLine(x, pt1, pt2, closest);
        if (distance < outObj.dist2) {
          closestPoint[0] = closest[0];
          closestPoint[1] = closest[1];
          closestPoint[2] = closest[2];
          outObj.dist2 = distance;
        }
      }
    }
    outObj.evaluation = 0;
    return outObj;
  };

  publicAPI.intersectWithLine = (p1, p2, tol, x, pcoords) => {
    const outObj = {
      subId: 0,
      t: Number.MAX_VALUE,
      intersect: 0,
      betweenPoints: false,
    };
    pcoords[0] = 0.0;
    pcoords[1] = 0.0;
    pcoords[2] = 0.0;

    // make sure there is something to pick
    if (publicAPI.getNumberOfPoints() < 3) {
      return outObj;
    }

    // Define a plane to intersect with
    const pt1 = [];
    const n = [];
    model.points.getPoint(1, pt1);
    getCellNormal(n);

    // Intersect plane of the polygon with line
    const plane = vtkPlane.intersectWithLine(p1, p2, pt1, n);
    outObj.betweenPoints = plane.betweenPoints;
    outObj.t = plane.t;
    x[0] = plane.x[0];
    x[1] = plane.x[1];
    x[2] = plane.x[2];
    if (!plane.intersection || !plane.betweenPoints) {
      return outObj;
    }

    // Evaluate position
    const { evaluation, dist2 } = publicAPI.evaluatePosition(
      x,
      [],
      pcoords,
      []
    );
    if (evaluation >= 0 && dist2 <= tol * tol) {
      outObj.intersect = 1;
    }
    return outObj;
  };

  publicAPI.evaluateLocation = (pcoords, x, weights) => {
    const p0 = [];
    const p10 = [];
    const p20 = [];
    parameterizePolygon(p0, p10, p20, []);
    for (let i = 0; i < 3; i++) {
      x[i] = p0[i] + pcoords[0] * p10[i] + pcoords[1] * p20[i];
    }

    interpolateFunctions(x, weights);
  };
}

// ----------------------------------------------------------------------------
// Object factory
// ----------------------------------------------------------------------------

const DEFAULT_VALUES = {
  firstPoint: null,
  pointCount: 0,
  tris: [],
};

// ----------------------------------------------------------------------------

export function extend(publicAPI, model, initialValues = {}) {
  Object.assign(model, DEFAULT_VALUES, initialValues);

  // Inheritance
  vtkCell.extend(publicAPI, model, initialValues);

  // Build VTK API
  vtkPolygon(publicAPI, model);
}

// ----------------------------------------------------------------------------

export const newInstance = macro.newInstance(extend, 'vtkPolygon');

// ----------------------------------------------------------------------------

export default { newInstance, extend, ...STATIC };

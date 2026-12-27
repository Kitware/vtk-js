import { it, expect } from 'vitest';
import vtkPolyData from 'vtk.js/Sources/Common/DataModel/PolyData';
import vtkThresholdPoints from 'vtk.js/Sources/Filters/Core/ThresholdPoints';

function thresholdAboveX(value, verts, lines = []) {
  // 4 points at x = 0, 1, 2, 3
  const polyData = vtkPolyData.newInstance();
  polyData
    .getPoints()
    .setData(Float32Array.from([0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0]), 3);
  polyData.getVerts().setData(Uint32Array.from(verts));
  polyData.getLines().setData(Uint32Array.from(lines));

  const filter = vtkThresholdPoints.newInstance();
  filter.setCriterias([
    { arrayName: 'x', fieldAssociation: 'Points', operation: 'Above', value },
  ]);
  filter.setInputData(polyData);
  return filter.getOutputData();
}

const verts = [1, 0, 1, 1, 1, 2, 1, 3];
const lines = [2, 0, 1, 2, 1, 2, 2, 2, 3];

it('vtkThresholdPoints keeps the vertex cells of the remaining points', () => {
  const output = thresholdAboveX(0.5, verts, lines);

  expect(output.getNumberOfPoints()).toBe(3);
  expect(Array.from(output.getVerts().getData())).toEqual([1, 0, 1, 1, 1, 2]);
  expect(Array.from(output.getLines().getData())).toEqual([2, 0, 1, 2, 1, 2]);
});

it('vtkThresholdPoints handles vertex cells when several points are removed', () => {
  const output = thresholdAboveX(1.5, verts, lines);

  expect(output.getNumberOfPoints()).toBe(2);
  expect(Array.from(output.getVerts().getData())).toEqual([1, 0, 1, 1]);
  expect(Array.from(output.getLines().getData())).toEqual([2, 0, 1]);
});

it('vtkThresholdPoints handles vertex cells with several points', () => {
  const output = thresholdAboveX(0.5, [2, 0, 1, 2, 2, 3]);

  expect(output.getNumberOfPoints()).toBe(3);
  expect(Array.from(output.getVerts().getData())).toEqual([2, 1, 2]);
});

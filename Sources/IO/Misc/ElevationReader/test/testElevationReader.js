import { it, expect } from 'vitest';
import vtkElevationReader from 'vtk.js/Sources/IO/Misc/ElevationReader';

function read(csv) {
  const reader = vtkElevationReader.newInstance();
  reader.parseAsText(csv);
  return reader.getOutputData();
}

it('Test vtkElevationReader ignores empty lines', () => {
  const expected = read('1,2,3\n4,5,6');
  expect(expected.getPoints().getNumberOfPoints()).toBe(6);
  expect(expected.getNumberOfCells()).toBe(2);

  ['1,2,3\n4,5,6\n', '1,2,3\r\n4,5,6\r\n', '1,2,3\n\n4,5,6\n \n'].forEach(
    (csv) => {
      const polydata = read(csv);
      expect(polydata.getPoints().getData()).toEqual(
        expected.getPoints().getData()
      );
      expect(polydata.getPolys().getData()).toEqual(
        expected.getPolys().getData()
      );
      expect(polydata.getPointData().getTCoords().getData()).toEqual(
        expected.getPointData().getTCoords().getData()
      );
    }
  );
});

it('Test vtkElevationReader reads an empty file as empty polydata', () => {
  ['', '\n'].forEach((csv) => {
    const polydata = read(csv);
    expect(polydata.getPoints().getNumberOfPoints()).toBe(0);
    expect(polydata.getNumberOfCells()).toBe(0);
  });
});

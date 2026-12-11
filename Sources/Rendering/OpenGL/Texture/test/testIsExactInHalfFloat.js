import { it, expect } from 'vitest';
import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import { isExactInHalfFloat } from 'vtk.js/Sources/Rendering/OpenGL/Texture';

const createArray = (values) =>
  vtkDataArray.newInstance({
    numberOfComponents: 2,
    values: Int16Array.from(values),
  });

it('checks every component against the exact half float range', () => {
  expect(isExactInHalfFloat(createArray([-2048, 0, 2048, 1]))).toBe(true);
  expect(isExactInHalfFloat(createArray([4097, 0, 4097, 1]))).toBe(false);
  expect(isExactInHalfFloat(createArray([0, -4097, 1, 0]))).toBe(false);
});

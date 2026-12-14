import { it, expect } from 'vitest';
import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import isExactInHalfFloat from 'vtk.js/Sources/Rendering/OpenGL/Texture/isExactInHalfFloat';

const createArray = (TypedArray, values) =>
  vtkDataArray.newInstance({
    numberOfComponents: 2,
    values: TypedArray.from(values),
  });

it('checks every component of integer data against the exact range', () => {
  // The magnitude of [2048, 2048] is beyond 2048, and is not a component
  expect(
    isExactInHalfFloat(createArray(Int16Array, [-2048, 0, 2048, 2048]))
  ).toBe(true);
  expect(isExactInHalfFloat(createArray(Int16Array, [4097, 0, 4097, 1]))).toBe(
    false
  );
  expect(isExactInHalfFloat(createArray(Int16Array, [0, -4097, 1, 0]))).toBe(
    false
  );
});

it('never counts float data as exact', () => {
  // 1 + 2 ** -11 rounds to 1 in half float
  expect(
    isExactInHalfFloat(createArray(Float32Array, [1, 0, 1 + 2 ** -11, 0]))
  ).toBe(false);
});

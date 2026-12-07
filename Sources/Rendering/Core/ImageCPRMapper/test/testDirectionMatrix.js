import { it, expect } from 'vitest';
import vtkImageCPRMapper from 'vtk.js/Sources/Rendering/Core/ImageCPRMapper';

it('Test vtkImageCPRMapper setDirectionMatrix reports only a change', () => {
  const mapper = vtkImageCPRMapper.newInstance();
  const mtime = mapper.getMTime();

  expect(mapper.setDirectionMatrix(mapper.getDirectionMatrix())).toBe(false);
  expect(mapper.getMTime()).toBe(mtime);

  const swapped = [0, 1, 0, 1, 0, 0, 0, 0, 1];
  expect(mapper.setDirectionMatrix(swapped)).toBe(true);
  expect(mapper.getMTime()).toBeGreaterThan(mtime);
  expect(Array.from(mapper.getDirectionMatrix())).toEqual(swapped);
  expect(mapper.setDirectionMatrix(swapped)).toBe(false);
});

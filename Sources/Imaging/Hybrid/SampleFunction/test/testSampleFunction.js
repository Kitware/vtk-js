import { it, expect, vi } from 'vitest';

import vtkPlane from 'vtk.js/Sources/Common/DataModel/Plane';
import vtkSampleFunction from 'vtk.js/Sources/Imaging/Hybrid/SampleFunction';

function sample(sampleDimensions) {
  const filter = vtkSampleFunction.newInstance({
    implicitFunction: vtkPlane.newInstance(),
    sampleDimensions,
  });
  filter.update();
  return filter.getOutputData();
}

it('Test SampleFunction accepts valid sample dimensions', () => {
  const volume = sample([2, 3, 4]);
  expect(volume.getDimensions()).toEqual([2, 3, 4]);
  expect(volume.getSpacing().every(Number.isFinite)).toBe(true);
});

it.each([[[1, 2, 2]], [[2, 1, 2]], [[2, 2, 1]]])(
  'Test SampleFunction rejects sample dimensions %j',
  (dims) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(sample(dims)).toBeFalsy();
    } finally {
      error.mockRestore();
    }
  }
);

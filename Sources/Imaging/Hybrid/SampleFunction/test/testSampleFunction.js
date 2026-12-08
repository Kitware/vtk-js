import { it, expect } from 'vitest';
import vtkSampleFunction from 'vtk.js/Sources/Imaging/Hybrid/SampleFunction';

const implicitFunction = {
  getMTime: () => 0,
  evaluateFunction: (xyz) => xyz[0] + xyz[1] + xyz[2],
};

function sample(sampleDimensions) {
  const filter = vtkSampleFunction.newInstance({
    implicitFunction,
    sampleDimensions,
  });
  filter.update();
  return filter.getOutputData();
}

it('vtkSampleFunction: samples a valid volume', () => {
  const volume = sample([3, 3, 3]);
  expect(volume.getDimensions()).toEqual([3, 3, 3]);
  expect(volume.getSpacing()).toEqual([1, 1, 1]);
});

it('vtkSampleFunction: rejects a single sample along x', () => {
  expect(sample([1, 3, 3])).toBeUndefined();
});

it('vtkSampleFunction: rejects a single sample along y', () => {
  expect(sample([3, 1, 3])).toBeUndefined();
});

it('vtkSampleFunction: rejects a single sample along z', () => {
  expect(sample([3, 3, 1])).toBeUndefined();
});

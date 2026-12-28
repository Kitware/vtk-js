import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import HalfFloat from 'vtk.js/Sources/Common/Core/HalfFloat';

const { VtkDataTypes } = vtkDataArray;
const { MAX_FINITE_HALF_FLOAT } = HalfFloat;

/**
 * Whether half float would clamp values of the array. Uint16 beyond 65504
 * clamps by less than the half float spacing there (32), so it counts as in
 * range.
 * @param {vtkDataArray} dataArray
 * @return {boolean}
 */
export default function overflowsHalfFloat(dataArray) {
  if (dataArray.getDataType() === VtkDataTypes.UNSIGNED_SHORT) {
    return false;
  }
  const numberOfComponents = dataArray.getNumberOfComponents();
  for (let c = 0; c < numberOfComponents; c++) {
    const [min, max] = dataArray.getRange(c);
    if (
      Math.abs(min) > MAX_FINITE_HALF_FLOAT ||
      Math.abs(max) > MAX_FINITE_HALF_FLOAT
    ) {
      return true;
    }
  }
  return false;
}

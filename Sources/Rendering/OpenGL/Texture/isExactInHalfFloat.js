import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';

const { VtkDataTypes } = vtkDataArray;

/**
 * Half float stores every integer in [-2048, 2048] exactly. Float data in that
 * range can still hold values half float rounds, such as 1 + 2 ** -11, so the
 * range only settles integer data.
 * @param {vtkDataArray} dataArray
 * @return {boolean}
 */
export default function isExactInHalfFloat(dataArray) {
  const dataType = dataArray.getDataType();
  if (dataType === VtkDataTypes.FLOAT || dataType === VtkDataTypes.DOUBLE) {
    return false;
  }
  // Drop the magnitude range getRanges appends for multi-component arrays
  return dataArray
    .getRanges()
    .slice(0, dataArray.getNumberOfComponents())
    .every(({ min, max }) => min >= -2048 && max <= 2048);
}

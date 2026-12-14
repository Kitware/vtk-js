import vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import vtkImageProperty from '@kitware/vtk.js/Rendering/Core/ImageProperty';
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction';
import { InterpolationType } from '@kitware/vtk.js/Rendering/Core/ImageProperty/Constants';
import { extractLungs } from './lungs';

export function createProperties() {
  const bgPpty = vtkImageProperty.newInstance();
  const labelPpty = vtkImageProperty.newInstance();
  // Background image color/opacity (grayscale CT)
  const bgRgb = vtkColorTransferFunction.newInstance();
  bgRgb.addRGBPoint(0, 0, 0, 0);
  bgRgb.addRGBPoint(3926, 1, 1, 1);
  bgPpty.setRGBTransferFunction(bgRgb);

  const bgOfun = vtkPiecewiseFunction.newInstance();
  bgOfun.addPoint(0, 1);
  bgOfun.addPoint(3926, 1);
  bgPpty.setPiecewiseFunction(bgOfun);

  bgPpty.setColorWindow(1400);
  bgPpty.setColorLevel(-500);
  bgPpty.setIndependentComponents(true);

  // Labelmap color/opacity - use actual scalar values (1, 2, 3), not normalized
  const labelRgb = vtkColorTransferFunction.newInstance();
  labelRgb.addRGBPoint(0, 0, 0, 0); // Background - transparent
  labelRgb.addRGBPoint(1, 1, 0.5, 0); // Segment 1 - orange
  labelRgb.addRGBPoint(2, 0, 0.8, 0.2); // Segment 2 - green
  labelRgb.addRGBPoint(3, 0.2, 0.5, 1); // Segment 3 - blue
  labelPpty.setRGBTransferFunction(labelRgb);

  const labelOfun = vtkPiecewiseFunction.newInstance();
  labelOfun.addPoint(0, 0); // Background transparent
  labelOfun.addPoint(1, 0.2); // Segment 1 fill opacity
  labelOfun.addPoint(2, 0.2); // Segment 2 fill opacity
  labelOfun.addPoint(3, 0.2); // Segment 3 fill opacity
  labelPpty.setPiecewiseFunction(labelOfun);

  // Enable label outline for the labelmap
  labelPpty.setUseLabelOutline(true);
  labelPpty.setLabelOutlineThickness([3, 3, 3, 3]);
  labelPpty.setLabelOutlineOpacity(1.0);
  labelPpty.setInterpolationType(InterpolationType.NEAREST);
  labelPpty.setIndependentComponents(true);
  labelPpty.setUseLookupTableScalarRange(true);

  return { bgPpty, labelPpty, bgRgb, bgOfun, labelRgb, labelOfun };
}
export function createLabelMapFromImage(
  srcImage,
  resolutionFactor = 1,
  sample = 'official'
) {
  const srcDims = srcImage.getDimensions();
  const srcSpacing = srcImage.getSpacing();
  const origin = srcImage.getOrigin();
  const direction = srcImage.getDirection();

  // Create labelmap with different resolution
  const dims = [
    Math.max(1, Math.floor(srcDims[0] / resolutionFactor)),
    Math.max(1, Math.floor(srcDims[1] / resolutionFactor)),
    Math.max(1, Math.floor(srcDims[2] / resolutionFactor)),
  ];
  const spacing = [
    srcSpacing[0] * resolutionFactor,
    srcSpacing[1] * resolutionFactor,
    srcSpacing[2] * resolutionFactor,
  ];

  const labelMap = vtkImageData.newInstance();
  labelMap.setDimensions(dims);
  labelMap.setSpacing(spacing);
  labelMap.setOrigin(origin);
  labelMap.setDirection(direction);

  const numVoxels = dims[0] * dims[1] * dims[2];
  const labelValues = new Uint8Array(numVoxels);

  if (sample === 'lungs') {
    if (resolutionFactor !== 1)
      throw Error('Use the CT grid for the lung mask.');
    extractLungs(
      srcImage.getPointData().getScalars().getData(),
      labelValues,
      dims
    );
  } else if (sample === 'official') {
    // Calculate center and size for geometric shapes
    const centerI = Math.floor(dims[0] / 2);
    const centerJ = Math.floor(dims[1] / 2);
    const centerK = Math.floor(dims[2] / 2);
    const minDim = Math.min(dims[0], dims[1], dims[2]);

    // Shape sizes relative to volume
    const sphereRadius = minDim * 0.35;
    const cubeHalfSize = minDim * 0.2;
    const cylinderRadius = minDim * 0.15;
    const cylinderHalfHeight = minDim * 0.3;

    // Offset shapes so they don't all overlap at center
    const sphereCenter = [centerI, centerJ, centerK];
    const cubeCenter = [
      centerI - minDim * 0.25,
      centerJ - minDim * 0.25,
      centerK,
    ];
    const cylinderCenter = [
      centerI + minDim * 0.25,
      centerJ + minDim * 0.25,
      centerK,
    ];

    for (let k = 0; k < dims[2]; k++) {
      for (let j = 0; j < dims[1]; j++) {
        for (let i = 0; i < dims[0]; i++) {
          const idx = i + j * dims[0] + k * dims[0] * dims[1];
          let label = 0;

          // Segment 1: Sphere
          const dx = i - sphereCenter[0];
          const dy = j - sphereCenter[1];
          const dz = k - sphereCenter[2];
          const distSq = dx * dx + dy * dy + dz * dz;
          if (distSq <= sphereRadius * sphereRadius) {
            label = 1;
          } else {
            // Segment 2: Cube (axis-aligned box)
            const cubeX = Math.abs(i - cubeCenter[0]);
            const cubeY = Math.abs(j - cubeCenter[1]);
            const cubeZ = Math.abs(k - cubeCenter[2]);
            if (
              cubeX <= cubeHalfSize &&
              cubeY <= cubeHalfSize &&
              cubeZ <= cubeHalfSize
            ) {
              label = 2;
            } else {
              // Segment 3: Cylinder (along Z axis)
              const cylX = i - cylinderCenter[0];
              const cylY = j - cylinderCenter[1];
              const cylZ = Math.abs(k - cylinderCenter[2]);
              const cylDistSq = cylX * cylX + cylY * cylY;
              if (
                cylDistSq <= cylinderRadius * cylinderRadius &&
                cylZ <= cylinderHalfHeight
              ) {
                label = 3;
              }
            }
          }

          labelValues[idx] = label;
        }
      }
    }
  }
  const dataArray = vtkDataArray.newInstance({
    numberOfComponents: 1,
    values: labelValues,
    name: 'LabelMap',
  });
  labelMap.getPointData().setScalars(dataArray);

  return labelMap;
}

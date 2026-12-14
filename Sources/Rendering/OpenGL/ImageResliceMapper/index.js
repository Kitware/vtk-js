import * as macro from 'vtk.js/Sources/macros';

import { mat4, vec3 } from 'gl-matrix';
import vtkCellArray from 'vtk.js/Sources/Common/Core/CellArray';

import vtkClosedPolyLineToSurfaceFilter from 'vtk.js/Sources/Filters/General/ClosedPolyLineToSurfaceFilter';
import vtkCutter from 'vtk.js/Sources/Filters/Core/Cutter';
import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import vtkHelper from 'vtk.js/Sources/Rendering/OpenGL/Helper';
import vtkImageDataOutlineFilter from 'vtk.js/Sources/Filters/General/ImageDataOutlineFilter';
import vtkOpenGLTexture from 'vtk.js/Sources/Rendering/OpenGL/Texture';
import supportsNorm16Linear from 'vtk.js/Sources/Rendering/OpenGL/Texture/supportsNorm16Linear';
import vtkPolyData from 'vtk.js/Sources/Common/DataModel/PolyData';
import vtkReplacementShaderMapper from 'vtk.js/Sources/Rendering/OpenGL/ReplacementShaderMapper';
import vtkShaderProgram from 'vtk.js/Sources/Rendering/OpenGL/ShaderProgram';
import vtkTransform from 'vtk.js/Sources/Common/Transform/Transform';
import vtkViewNode from 'vtk.js/Sources/Rendering/SceneGraph/ViewNode';
import {
  findLabelOutlineProperties,
  getLabelOutlineTextureParameters,
  fillLabelOutlineTextureTable,
} from 'vtk.js/Sources/Rendering/Core/ImageResliceMapper/LabelOutlineHelper';
import {
  computeColorShiftScale,
  computeOpacityShiftScale,
} from 'vtk.js/Sources/Rendering/Core/ImageResliceMapper/TransferFunctionHelper';
import {
  computeSliceTangents,
  computeInputOutlineBasis,
} from 'vtk.js/Sources/Rendering/Core/ImageResliceMapper/OutlineBasisHelper';
import {
  computeResliceGeometryState,
  isVectorAxisAligned,
  computeObliqueSliceGeometryData,
  computeOrthoSliceGeometryData,
} from 'vtk.js/Sources/Rendering/Core/ImageResliceMapper/ResliceGeometryHelper';

import {
  getTransferFunctionsHash,
  getImageDataHash,
} from 'vtk.js/Sources/Rendering/OpenGL/RenderWindow/resourceSharingHelper';

import vtkLabelBoundary from 'vtk.js/Sources/Rendering/OpenGL/glsl/vtkLabelBoundary.glsl';
import smoothLabelOutline from './smoothLabelOutline.glsl';
import vtkImageResliceMapperVS from 'vtk.js/Sources/Rendering/OpenGL/glsl/vtkImageResliceMapperVS.glsl';
import vtkImageResliceMapperFS from 'vtk.js/Sources/Rendering/OpenGL/glsl/vtkImageResliceMapperFS.glsl';

import { Filter } from 'vtk.js/Sources/Rendering/OpenGL/Texture/Constants';
import { InterpolationType } from 'vtk.js/Sources/Rendering/Core/ImageProperty/Constants';
import { Representation } from 'vtk.js/Sources/Rendering/Core/Property/Constants';
import { VtkDataTypes } from 'vtk.js/Sources/Common/Core/DataArray/Constants';
import { registerOverride } from 'vtk.js/Sources/Rendering/OpenGL/ViewNodeFactory';
import { Resolve } from 'vtk.js/Sources/Rendering/Core/Mapper/CoincidentTopologyHelper';

const { vtkErrorMacro } = macro;

// Two render windows can share a property but have separate GPU textures.
// An edit acknowledged by one window may be missing from the other one.
const lastUploadByProperty = new WeakMap();

// Brush bounds can extend outside the volume. Clip once so the range
// cache, the source buffer reads and texSubImage3D use the same voxels.
function clipUpdatedExtents(extents, [width, height, depth]) {
  if (!extents.length) return extents;
  const clipped = [];
  for (const [x0, x1, y0, y1, z0, z1] of extents) {
    const region = [
      Math.max(0, Math.ceil(x0)),
      Math.min(width - 1, Math.floor(x1)),
      Math.max(0, Math.ceil(y0)),
      Math.min(height - 1, Math.floor(y1)),
      Math.max(0, Math.ceil(z0)),
      Math.min(depth - 1, Math.floor(z1)),
    ];
    if (
      region[0] <= region[1] &&
      region[2] <= region[3] &&
      region[4] <= region[5]
    ) {
      clipped.push(region);
    }
  }
  return clipped;
}

// Cache only min/max pairs, never a reference to a mutable voxel buffer.
// A partial edit can remove an extremum as well as introduce one. Rescan
// each touched slice once and reduce its range with the unchanged slices.
const sliceRanges = new WeakMap();

function updateScalarRange(scalars, dims, extents, previousHash, hash) {
  if (scalars.getNumberOfComponents() !== 1 || scalars.getRanges(false)?.[0]) {
    return;
  }
  const [width, height, depth] = dims;
  const stride = width * height;
  const values = scalars.getData();
  if (
    typeof values?.subarray !== 'function' ||
    values.length !== stride * depth
  )
    return;

  const cached = sliceRanges.get(scalars);
  const canPatch =
    extents.length &&
    cached &&
    cached.hash === previousHash &&
    cached.stride === stride &&
    cached.ranges.length === depth;
  const ranges = canPatch ? cached.ranges : new Array(depth);
  if (canPatch) {
    for (const extent of extents) {
      ranges.fill(null, extent[4], extent[5] + 1);
    }
  }
  let min = Number.MAX_VALUE;
  let max = -Number.MAX_VALUE;
  for (let z = 0; z < depth; ++z) {
    ranges[z] ??= vtkDataArray.computeRange(
      values.subarray(z * stride, (z + 1) * stride)
    );
    min = Math.min(min, ranges[z].min);
    max = Math.max(max, ranges[z].max);
  }
  scalars.setRange({ min, max }, 0);
  sliceRanges.set(scalars, {
    ranges,
    stride,
    hash,
  });
}

const splitStringOnEnter = (str) =>
  str
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

// ----------------------------------------------------------------------------
// helper methods
// ----------------------------------------------------------------------------

function safeMatrixMultiply(matrixArray, matrixType, tmpMat) {
  matrixType.identity(tmpMat);
  return matrixArray.reduce((res, matrix, index) => {
    if (index === 0) {
      return matrix ? matrixType.copy(res, matrix) : matrixType.identity(res);
    }
    return matrix ? matrixType.multiply(res, res, matrix) : res;
  }, tmpMat);
}

// ----------------------------------------------------------------------------
// vtkOpenGLImageResliceMapper methods
// ----------------------------------------------------------------------------

function vtkOpenGLImageResliceMapper(publicAPI, model) {
  // Set our className
  model.classHierarchy.push('vtkOpenGLImageResliceMapper');

  // Associate a reference counter to each graphics resource
  const graphicsResourceReferenceCount = new Map();

  function decreaseGraphicsResourceCount(openGLRenderWindow, coreObject) {
    if (!coreObject) {
      return;
    }
    const oldCount = graphicsResourceReferenceCount.get(coreObject) ?? 0;
    const newCount = oldCount - 1;
    if (newCount <= 0) {
      openGLRenderWindow.unregisterGraphicsResourceUser(coreObject, publicAPI);
      graphicsResourceReferenceCount.delete(coreObject);
    } else {
      graphicsResourceReferenceCount.set(coreObject, newCount);
    }
  }

  function increaseGraphicsResourceCount(openGLRenderWindow, coreObject) {
    if (!coreObject) {
      return;
    }
    const oldCount = graphicsResourceReferenceCount.get(coreObject) ?? 0;
    const newCount = oldCount + 1;
    graphicsResourceReferenceCount.set(coreObject, newCount);
    if (oldCount <= 0) {
      openGLRenderWindow.registerGraphicsResourceUser(coreObject, publicAPI);
    }
  }

  function replaceGraphicsResource(
    openGLRenderWindow,
    oldResourceCoreObject,
    newResourceCoreObject
  ) {
    if (oldResourceCoreObject === newResourceCoreObject) {
      return;
    }
    decreaseGraphicsResourceCount(openGLRenderWindow, oldResourceCoreObject);
    increaseGraphicsResourceCount(openGLRenderWindow, newResourceCoreObject);
  }

  function unregisterGraphicsResources(renderWindow) {
    // The tris helper is not shared
    model.tris.releaseGraphicsResources(renderWindow);
    // Convert to an array using the spread operator as Firefox doesn't support Iterator.forEach()
    [...graphicsResourceReferenceCount.keys()].forEach((coreObject) =>
      renderWindow.unregisterGraphicsResourceUser(coreObject, publicAPI)
    );
    // The default lookup textures are not shared
    [model._defaultColorTexture, model._defaultPwfTexture].forEach((entry) =>
      entry?.oglObject.releaseGraphicsResources(renderWindow)
    );
    model._defaultColorTexture = null;
    model._defaultPwfTexture = null;
  }

  publicAPI.buildPass = (prepass) => {
    if (prepass) {
      model.currentRenderPass = null;
      model._openGLImageSlice = publicAPI.getFirstAncestorOfType(
        'vtkOpenGLImageSlice'
      );
      model._openGLRenderer =
        publicAPI.getFirstAncestorOfType('vtkOpenGLRenderer');
      const ren = model._openGLRenderer.getRenderable();
      model._openGLCamera = model._openGLRenderer.getViewNodeFor(
        ren.getActiveCamera(),
        model.openGLCamera
      );
      const oldOglRenderWindow = model._openGLRenderWindow;
      model._openGLRenderWindow = model._openGLRenderer.getLastAncestorOfType(
        'vtkOpenGLRenderWindow'
      );
      if (
        oldOglRenderWindow &&
        !oldOglRenderWindow.isDeleted() &&
        oldOglRenderWindow !== model._openGLRenderWindow
      ) {
        // Unregister the mapper when the render window changes
        unregisterGraphicsResources(oldOglRenderWindow);
      }
      model.context = model._openGLRenderWindow.getContext();
      model.tris.setOpenGLRenderWindow(model._openGLRenderWindow);
    }
  };

  publicAPI.translucentPass = (prepass, renderPass) => {
    if (prepass) {
      model.currentRenderPass = renderPass;
      publicAPI.render();
    }
  };

  publicAPI.zBufferPass = (prepass) => {
    if (prepass) {
      model.haveSeenDepthRequest = true;
      model.renderDepth = true;
      publicAPI.render();
      model.renderDepth = false;
    }
  };

  publicAPI.opaqueZBufferPass = (prepass) => publicAPI.zBufferPass(prepass);

  publicAPI.opaquePass = (prepass) => {
    if (prepass) {
      publicAPI.render();
    }
  };

  publicAPI.getCoincidentParameters = (ren, actor) => {
    if (
      // backwards compat with code that (errorneously) set this to boolean
      // eslint-disable-next-line eqeqeq
      model.renderable.getResolveCoincidentTopology() == Resolve.PolygonOffset
    ) {
      return model.renderable.getCoincidentTopologyPolygonOffsetParameters();
    }
    return null;
  };

  // Renders myself
  publicAPI.render = () => {
    const actor = model._openGLImageSlice.getRenderable();
    const ren = model._openGLRenderer.getRenderable();
    publicAPI.renderPiece(ren, actor);
  };

  publicAPI.renderPiece = (ren, actor) => {
    publicAPI.invokeEvent({ type: 'StartEvent' });
    model.renderable.update();
    const numberOfInputs = model.renderable.getNumberOfInputPorts();
    model.currentValidInputs = [];
    for (let inputIndex = 0; inputIndex < numberOfInputs; ++inputIndex) {
      const imageData = model.renderable.getInputData(inputIndex);
      if (imageData && !imageData.isDeleted()) {
        model.currentValidInputs.push({ imageData, inputIndex });
      }
    }

    const numberOfValidInputs = model.currentValidInputs.length;
    if (numberOfValidInputs <= 0) {
      vtkErrorMacro('No input!');
      return;
    }

    model.labelOutlineProperties = findLabelOutlineProperties(
      actor,
      model.currentValidInputs
    );

    // Number of components
    const firstImageData = model.currentValidInputs[0].imageData;
    const firstScalars = firstImageData.getPointData().getScalars();
    model.multiTexturePerVolumeEnabled = numberOfValidInputs > 1;
    model.numberOfComponents = model.multiTexturePerVolumeEnabled
      ? numberOfValidInputs
      : firstScalars.getNumberOfComponents();

    publicAPI.updateResliceGeometry();

    publicAPI.renderPieceStart(ren, actor);
    publicAPI.renderPieceDraw(ren, actor);
    publicAPI.renderPieceFinish(ren, actor);
    publicAPI.invokeEvent({ type: 'EndEvent' });
  };

  publicAPI.renderPieceStart = (ren, actor) => {
    // make sure the BOs are up to date
    publicAPI.updateBufferObjects(ren, actor);

    // Update filters for scalar textures
    const actorProperties = actor.getProperties();
    model.currentValidInputs.forEach(({ inputIndex }, component) => {
      const actorProperty = actorProperties[inputIndex];
      const scalarTexture = model.scalarTextures[component];
      if (!actorProperty || !scalarTexture) return;
      const interpolationType = actorProperty.getInterpolationType();
      if (interpolationType === InterpolationType.NEAREST) {
        scalarTexture.setMinificationFilter(Filter.NEAREST);
        scalarTexture.setMagnificationFilter(Filter.NEAREST);
      } else {
        scalarTexture.setMinificationFilter(Filter.LINEAR);
        scalarTexture.setMagnificationFilter(Filter.LINEAR);
      }
    });

    // Update color and opacity texture filters
    const firstValidInput = model.currentValidInputs[0];
    const firstProperty = actorProperties[firstValidInput.inputIndex];
    const iType = firstProperty?.getInterpolationType();
    if (iType === InterpolationType.NEAREST) {
      model.colorTexture.setMinificationFilter(Filter.NEAREST);
      model.colorTexture.setMagnificationFilter(Filter.NEAREST);
      model.pwfTexture.setMinificationFilter(Filter.NEAREST);
      model.pwfTexture.setMagnificationFilter(Filter.NEAREST);
    } else {
      model.colorTexture.setMinificationFilter(Filter.LINEAR);
      model.colorTexture.setMagnificationFilter(Filter.LINEAR);
      model.pwfTexture.setMinificationFilter(Filter.LINEAR);
      model.pwfTexture.setMagnificationFilter(Filter.LINEAR);
    }

    // No buffer objects bound.
    model.lastBoundBO = null;
  };

  publicAPI.renderPieceDraw = (ren, actor) => {
    const gl = model.context;

    const useLabelOutline = model.labelOutlineProperties.length > 0;

    // render the texture
    const allTextures = [
      ...model.scalarTextures,
      model.colorTexture,
      model.pwfTexture,
    ];
    if (useLabelOutline) {
      allTextures.push(model.labelOutlineThicknessTexture);
      allTextures.push(model.labelOutlineOpacityTexture);
    }
    allTextures.forEach((texture) => texture.activate());

    // update shaders if required
    publicAPI.updateShaders(model.tris, ren, actor);

    // Finally draw
    gl.drawArrays(gl.TRIANGLES, 0, model.tris.getCABO().getElementCount());
    model.tris.getVAO().release();

    allTextures.forEach((texture) => texture.deactivate());
  };

  publicAPI.renderPieceFinish = (ren, actor) => {};

  publicAPI.updateBufferObjects = (ren, actor) => {
    // Rebuild buffer objects if needed
    if (publicAPI.getNeedToRebuildBufferObjects(ren, actor)) {
      publicAPI.buildBufferObjects(ren, actor);
    }
  };

  publicAPI.getNeedToRebuildBufferObjects = (ren, actor) => {
    const firstActorProperty = actor.getProperty(
      model.currentValidInputs[0].inputIndex
    );
    const useLabelOutline = model.labelOutlineProperties.length > 0;
    return (
      model.VBOBuildTime.getMTime() < publicAPI.getMTime() ||
      model.VBOBuildTime.getMTime() < actor.getMTime() ||
      model.VBOBuildTime.getMTime() < model.renderable.getMTime() ||
      model.VBOBuildTime.getMTime() < firstActorProperty?.getMTime() ||
      model.currentValidInputs.some(
        ({ imageData }) => model.VBOBuildTime.getMTime() < imageData.getMTime()
      ) ||
      model.VBOBuildTime.getMTime() < model.resliceGeom.getMTime() ||
      model.scalarTextures.length !== model.currentValidInputs.length ||
      !model.scalarTextures.every((texture) => !!texture?.getHandle()) ||
      !model.colorTexture?.getHandle() ||
      !model.pwfTexture?.getHandle() ||
      (useLabelOutline &&
        (!model.labelOutlineThicknessTexture?.getHandle() ||
          !model.labelOutlineOpacityTexture?.getHandle()))
    );
  };

  publicAPI.buildBufferObjects = (ren, actor) => {
    const actorProperties = actor.getProperties();

    model.currentValidInputs.forEach(({ imageData, inputIndex }, component) => {
      // rebuild the scalarTexture if the data has changed
      const scalars = imageData.getPointData().getScalars();
      const tex =
        model._openGLRenderWindow.getGraphicsResourceForObject(scalars);
      const scalarsHash = getImageDataHash(imageData, scalars);
      const actorProperty = actorProperties[inputIndex];
      const pendingExtents = actorProperty?.getUpdatedExtents() ?? [];
      const dims = imageData.getDimensions();
      const updatedExtents = clipUpdatedExtents(pendingExtents, dims);
      const texture = tex?.oglObject;
      const info = texture?.getVolumeInfo();
      const canReuse =
        texture?.getHandle() &&
        info?.width === dims[0] &&
        info.height === dims[1] &&
        info.depth === dims[2] &&
        texture.getComponents() === scalars.getNumberOfComponents();

      // Pending extents cover changes since this property's last upload.
      // A window whose texture predates that upload needs a full refresh.
      const canPatch =
        updatedExtents.length &&
        lastUploadByProperty.get(actorProperty) === tex?.hash;
      // Compute the range while the array still matches this upload.
      // Other windows and projection mappers share the cached result.
      if (!canReuse || tex.hash !== scalarsHash || updatedExtents.length) {
        updateScalarRange(
          scalars,
          dims,
          canPatch ? updatedExtents : [],
          tex?.hash,
          scalarsHash
        );
      }
      let uploaded = true;
      if (!canReuse || (tex.hash !== scalarsHash && !canPatch)) {
        const newScalarTexture = vtkOpenGLTexture.newInstance();
        newScalarTexture.setOpenGLRenderWindow(model._openGLRenderWindow);
        // Build the textures
        // Use norm16 for scalar texture if the extension is available
        // and linear filtering works (filter is set at render time)
        newScalarTexture.setOglNorm16Ext(
          supportsNorm16Linear()
            ? model.context.getExtension('EXT_texture_norm16')
            : null
        );
        newScalarTexture.resetFormatAndType();
        uploaded = newScalarTexture.create3DFilterableFromDataArray({
          width: dims[0],
          height: dims[1],
          depth: dims[2],
          dataArray: scalars,
        });
        model._openGLRenderWindow.setGraphicsResourceForObject(
          scalars,
          newScalarTexture,
          scalarsHash
        );
        model.scalarTextures[component] = newScalarTexture;
      } else {
        model.scalarTextures[component] = texture;
        if (updatedExtents.length) {
          uploaded = texture.create3DFilterableFromDataArray({
            width: dims[0],
            height: dims[1],
            depth: dims[2],
            dataArray: scalars,
            updatedExtents,
          });
          if (uploaded) {
            // A later slice change can reuse the patched texture.
            tex.hash = scalarsHash;
          }
        }
      }

      if (uploaded && actorProperty) {
        lastUploadByProperty.set(actorProperty, scalarsHash);
        if (pendingExtents.length) {
          actorProperty.setUpdatedExtents([]);
        }
      }

      replaceGraphicsResource(
        model._openGLRenderWindow,
        model._scalarTexturesCore[component],
        scalars
      );
      model._scalarTexturesCore[component] = scalars;
    });

    const firstValidInput = model.currentValidInputs[0];
    const firstActorProperty = actorProperties[firstValidInput.inputIndex];
    if (!firstActorProperty) {
      vtkErrorMacro('Missing property for first input');
      return;
    }
    const iComps = firstActorProperty.getIndependentComponents();
    const numIComps = iComps ? model.numberOfComponents : 1;
    const textureHeight = iComps ? 2 * numIComps : 1;

    // Collect color transfer functions - in multi-texture mode, get from each input's property
    const colorTransferFunctions = [];
    for (let component = 0; component < numIComps; ++component) {
      if (model.multiTexturePerVolumeEnabled) {
        const validInput = model.currentValidInputs[component];
        const prop = validInput ? actorProperties[validInput.inputIndex] : null;
        colorTransferFunctions.push(prop?.getRGBTransferFunction() || null);
      } else {
        colorTransferFunctions.push(
          firstActorProperty.getRGBTransferFunction(component)
        );
      }
    }
    const colorFuncHash = getTransferFunctionsHash(
      colorTransferFunctions,
      iComps,
      numIComps
    );
    const firstColorTransferFunc = firstActorProperty.getRGBTransferFunction();
    let cWidth = model.renderable.getColorTextureWidth();
    if (cWidth <= 0) {
      cWidth = model.context.getParameter(model.context.MAX_TEXTURE_SIZE);
    }
    // Without a transfer function there is no core object to share the
    // texture under, so the mapper keeps its own default grayscale ramp.
    const cHash = firstColorTransferFunc ? colorFuncHash : `default-${cWidth}`;
    const cTex = firstColorTransferFunc
      ? model._openGLRenderWindow.getGraphicsResourceForObject(
          firstColorTransferFunc
        )
      : model._defaultColorTexture;
    const reBuildC = !cTex?.oglObject?.getHandle() || cTex?.hash !== cHash;
    if (reBuildC) {
      const cSize = cWidth * textureHeight * 3;
      const cTable = new Uint8ClampedArray(cSize);
      const newColorTexture = vtkOpenGLTexture.newInstance();
      newColorTexture.setOpenGLRenderWindow(model._openGLRenderWindow);
      if (firstColorTransferFunc) {
        const tmpTable = new Float32Array(cWidth * 3);

        for (let c = 0; c < numIComps; c++) {
          // Use pre-collected color transfer functions (handles both single and multi-texture modes)
          const cfun = colorTransferFunctions[c];
          if (cfun) {
            const cRange = cfun.getRange();
            cfun.getTable(cRange[0], cRange[1], cWidth, tmpTable, 1);
            if (iComps) {
              for (let i = 0; i < cWidth * 3; i++) {
                cTable[c * cWidth * 6 + i] = 255.0 * tmpTable[i];
                cTable[c * cWidth * 6 + i + cWidth * 3] = 255.0 * tmpTable[i];
              }
            } else {
              for (let i = 0; i < cWidth * 3; i++) {
                cTable[c * cWidth * 3 + i] = 255.0 * tmpTable[i];
              }
            }
          }
        }
        newColorTexture.resetFormatAndType();
        newColorTexture.create2DFromRaw({
          width: cWidth,
          height: textureHeight,
          numComps: 3,
          dataType: VtkDataTypes.UNSIGNED_CHAR,
          data: cTable,
        });
      } else {
        for (let column = 0; column < cWidth * 3; ++column) {
          const opacity = (255.0 * column) / ((cWidth - 1) * 3);
          for (let row = 0; row < textureHeight; ++row) {
            // R, G, B
            cTable[row * cWidth * 3 + column + 0] = opacity;
            cTable[row * cWidth * 3 + column + 1] = opacity;
            cTable[row * cWidth * 3 + column + 2] = opacity;
          }
        }
        newColorTexture.resetFormatAndType();
        newColorTexture.create2DFromRaw({
          width: cWidth,
          height: 1,
          numComps: 3,
          dataType: VtkDataTypes.UNSIGNED_CHAR,
          data: cTable,
        });
      }

      if (firstColorTransferFunc) {
        model._openGLRenderWindow.setGraphicsResourceForObject(
          firstColorTransferFunc,
          newColorTexture,
          colorFuncHash
        );
      } else {
        model._defaultColorTexture?.oglObject.releaseGraphicsResources(
          model._openGLRenderWindow
        );
        model._defaultColorTexture = {
          oglObject: newColorTexture,
          hash: cHash,
        };
      }
      model.colorTexture = newColorTexture;
    } else {
      model.colorTexture = cTex.oglObject;
    }
    replaceGraphicsResource(
      model._openGLRenderWindow,
      model._colorTextureCore,
      firstColorTransferFunc
    );
    model._colorTextureCore = firstColorTransferFunc;

    // Build piecewise function buffer.  This buffer is used either
    // for component weighting or opacity, depending on whether we're
    // rendering components independently or not.
    // In multi-texture mode, get from each input's property
    const opacityFunctions = [];
    for (let component = 0; component < numIComps; ++component) {
      if (model.multiTexturePerVolumeEnabled) {
        const validInput = model.currentValidInputs[component];
        const prop = validInput ? actorProperties[validInput.inputIndex] : null;
        opacityFunctions.push(prop?.getPiecewiseFunction() || null);
      } else {
        opacityFunctions.push(
          firstActorProperty.getPiecewiseFunction(component)
        );
      }
    }
    const opacityFuncHash = getTransferFunctionsHash(
      opacityFunctions,
      iComps,
      numIComps
    );
    const firstPwFunc = firstActorProperty.getPiecewiseFunction();
    let pwfWidth = model.renderable.getOpacityTextureWidth();
    if (pwfWidth <= 0) {
      pwfWidth = model.context.getParameter(model.context.MAX_TEXTURE_SIZE);
    }
    // Same as the color texture: without a piecewise function the mapper
    // keeps its own fully opaque default.
    const pwfHash = firstPwFunc
      ? opacityFuncHash
      : `default-${pwfWidth}-${textureHeight}`;
    const pwfTex = firstPwFunc
      ? model._openGLRenderWindow.getGraphicsResourceForObject(firstPwFunc)
      : model._defaultPwfTexture;
    const reBuildPwf =
      !pwfTex?.oglObject?.getHandle() || pwfTex?.hash !== pwfHash;
    if (reBuildPwf) {
      const pwfSize = pwfWidth * textureHeight;
      const pwfTable = new Uint8ClampedArray(pwfSize);
      const newOpacityTexture = vtkOpenGLTexture.newInstance();
      newOpacityTexture.setOpenGLRenderWindow(model._openGLRenderWindow);
      if (firstPwFunc) {
        const pwfFloatTable = new Float32Array(pwfSize);
        const tmpTable = new Float32Array(pwfWidth);

        for (let c = 0; c < numIComps; ++c) {
          // Use pre-collected opacity functions (handles both single and multi-texture modes)
          const pwfun = opacityFunctions[c];
          if (pwfun === null) {
            // Piecewise constant max if no function supplied for this component
            pwfFloatTable.fill(1.0);
          } else {
            const pwfRange = pwfun.getRange();
            pwfun.getTable(pwfRange[0], pwfRange[1], pwfWidth, tmpTable, 1);
            // adjust for sample distance etc
            if (iComps) {
              for (let i = 0; i < pwfWidth; i++) {
                pwfFloatTable[c * pwfWidth * 2 + i] = tmpTable[i];
                pwfFloatTable[c * pwfWidth * 2 + i + pwfWidth] = tmpTable[i];
              }
            } else {
              for (let i = 0; i < pwfWidth; i++) {
                pwfFloatTable[i] = tmpTable[i];
              }
            }
          }
        }
        newOpacityTexture.resetFormatAndType();
        newOpacityTexture.create2DFromRaw({
          width: pwfWidth,
          height: textureHeight,
          numComps: 1,
          dataType: VtkDataTypes.FLOAT,
          data: pwfFloatTable,
        });
      } else {
        // default is opaque
        pwfTable.fill(255.0);
        newOpacityTexture.resetFormatAndType();
        newOpacityTexture.create2DFromRaw({
          width: pwfWidth,
          height: textureHeight,
          numComps: 1,
          dataType: VtkDataTypes.UNSIGNED_CHAR,
          data: pwfTable,
        });
      }
      if (firstPwFunc) {
        model._openGLRenderWindow.setGraphicsResourceForObject(
          firstPwFunc,
          newOpacityTexture,
          opacityFuncHash
        );
      } else {
        model._defaultPwfTexture?.oglObject.releaseGraphicsResources(
          model._openGLRenderWindow
        );
        model._defaultPwfTexture = {
          oglObject: newOpacityTexture,
          hash: pwfHash,
        };
      }
      model.pwfTexture = newOpacityTexture;
    } else {
      model.pwfTexture = pwfTex.oglObject;
    }
    replaceGraphicsResource(
      model._openGLRenderWindow,
      model._pwfTextureCore,
      firstPwFunc
    );
    model._pwfTextureCore = firstPwFunc;

    // Build label outline textures if needed (2D textures for per-labelmap settings)
    if (model.labelOutlineProperties.length > 0) {
      publicAPI.updateLabelOutlineThicknessTexture(
        model.labelOutlineProperties
      );
      publicAPI.updateLabelOutlineOpacityTexture(model.labelOutlineProperties);
    }

    const vboString = `${model.resliceGeom.getMTime()}A${model.renderable.getSlabThickness()}`;
    if (
      !model.tris.getCABO().getElementCount() ||
      model.VBOBuildString !== vboString
    ) {
      const points = vtkDataArray.newInstance({
        numberOfComponents: 3,
        values: model.resliceGeom.getPoints().getData(),
      });
      points.setName('points');
      const cells = vtkCellArray.newInstance({
        values: model.resliceGeom.getPolys().getData(),
      });

      const options = {
        points,
        cellOffset: 0,
        // This mapper draws with gl.drawArrays, so it needs the flattened
        // (non indexed) vertex layout where elementCount matches the vertices.
        forceFlatten: true,
      };
      if (model.renderable.getSlabThickness() > 0.0) {
        const n = model.resliceGeom.getPointData().getNormals();
        if (!n) {
          vtkErrorMacro('Slab mode requested without normals');
        } else {
          options.normals = n;
        }
      }
      model.tris
        .getCABO()
        .createVBO(cells, 'polys', Representation.SURFACE, options);
    }

    model.VBOBuildString = vboString;
    model.VBOBuildTime.modified();
  };

  publicAPI.updateShaders = (cellBO, ren, actor) => {
    model.lastBoundBO = cellBO;

    // has something changed that would require us to recreate the shader?
    if (publicAPI.getNeedToRebuildShaders(cellBO, ren, actor)) {
      const shaders = { Vertex: null, Fragment: null, Geometry: null };
      publicAPI.buildShaders(shaders, ren, actor);

      // compile and bind the program if needed
      const newShader = model._openGLRenderWindow
        .getShaderCache()
        .readyShaderProgramArray(
          shaders.Vertex,
          shaders.Fragment,
          shaders.Geometry
        );

      // if the shader changed reinitialize the VAO
      if (newShader !== cellBO.getProgram()) {
        cellBO.setProgram(newShader);
        // reset the VAO as the shader has changed
        cellBO.getVAO().releaseGraphicsResources();
      }

      cellBO.getShaderSourceTime().modified();
    } else {
      model._openGLRenderWindow
        .getShaderCache()
        .readyShaderProgram(cellBO.getProgram());
    }

    cellBO.getVAO().bind();
    publicAPI.setMapperShaderParameters(cellBO, ren, actor);
    publicAPI.setCameraShaderParameters(cellBO, ren, actor);
    publicAPI.setPropertyShaderParameters(cellBO, ren, actor);
  };

  publicAPI.setMapperShaderParameters = (cellBO, ren, actor) => {
    const program = cellBO.getProgram();
    const firstImageData = model.currentValidInputs[0].imageData;

    if (
      cellBO.getCABO().getElementCount() &&
      (model.VBOBuildTime.getMTime() >
        cellBO.getAttributeUpdateTime().getMTime() ||
        cellBO.getShaderSourceTime().getMTime() >
          cellBO.getAttributeUpdateTime().getMTime())
    ) {
      // Set the 3D texture
      model.scalarTextures.forEach((scalarTexture, component) => {
        program.setUniformi(
          `volumeTexture[${component}]`,
          scalarTexture.getTextureUnit()
        );
      });

      // Set the plane vertex attributes
      if (program.isAttributeUsed('vertexWC')) {
        if (
          !cellBO
            .getVAO()
            .addAttributeArray(
              program,
              cellBO.getCABO(),
              'vertexWC',
              cellBO.getCABO().getVertexOffset(),
              cellBO.getCABO().getStride(),
              model.context.FLOAT,
              3,
              model.context.FALSE
            )
        ) {
          vtkErrorMacro('Error setting vertexWC in shader VAO.');
        }
      }

      // If we are doing slab mode, we need normals
      if (program.isAttributeUsed('normalWC')) {
        if (
          !cellBO
            .getVAO()
            .addAttributeArray(
              program,
              cellBO.getCABO(),
              'normalWC',
              cellBO.getCABO().getNormalOffset(),
              cellBO.getCABO().getStride(),
              model.context.FLOAT,
              3,
              model.context.FALSE
            )
        ) {
          vtkErrorMacro('Error setting normalWC in shader VAO.');
        }
      }
      if (program.isUniformUsed('slabThickness')) {
        program.setUniformf(
          'slabThickness',
          model.renderable.getSlabThickness()
        );
      }
      if (program.isUniformUsed('spacing')) {
        program.setUniform3fv('spacing', firstImageData.getSpacing());
      }
      if (program.isUniformUsed('slabType')) {
        program.setUniformi('slabType', model.renderable.getSlabType());
      }
      if (program.isUniformUsed('slabTrapezoid')) {
        program.setUniformi(
          'slabTrapezoid',
          model.renderable.getSlabTrapezoidIntegration()
        );
      }

      const shiftScaleEnabled = cellBO.getCABO().getCoordShiftAndScaleEnabled();
      const inverseShiftScaleMatrix = shiftScaleEnabled
        ? cellBO.getCABO().getInverseShiftAndScaleMatrix()
        : null;

      // Set per-input world->texture matrices
      for (let i = 0; i < model.currentValidInputs.length; i++) {
        const uniformName = `WCTCMatrix${i}`;
        if (program.isUniformUsed(uniformName)) {
          const imageData = model.currentValidInputs[i].imageData;
          const dim = imageData.getDimensions();
          mat4.copy(model.tmpMat4, imageData.getIndexToWorld());
          mat4.translate(model.tmpMat4, model.tmpMat4, [-0.5, -0.5, -0.5]);
          mat4.scale(model.tmpMat4, model.tmpMat4, dim);
          mat4.invert(model.tmpMat4, model.tmpMat4);
          if (inverseShiftScaleMatrix) {
            mat4.multiply(
              model.tmpMat4,
              model.tmpMat4,
              inverseShiftScaleMatrix
            );
          }
          program.setUniformMatrix(uniformName, model.tmpMat4);
        }
      }

      if (program.isUniformUsed('vboScaling')) {
        program.setUniform3fv(
          'vboScaling',
          cellBO.getCABO().getCoordScale() ?? [1, 1, 1]
        );
      }

      cellBO.getAttributeUpdateTime().modified();
    }

    // Depth request
    if (model.haveSeenDepthRequest) {
      cellBO
        .getProgram()
        .setUniformi('depthRequest', model.renderDepth ? 1 : 0);
    }

    // handle coincident
    if (cellBO.getProgram().isUniformUsed('coffset')) {
      const cp = publicAPI.getCoincidentParameters(ren, actor);
      cellBO.getProgram().setUniformf('coffset', cp.offset);
      // cfactor isn't always used when coffset is.
      if (cellBO.getProgram().isUniformUsed('cfactor')) {
        cellBO.getProgram().setUniformf('cfactor', cp.factor);
      }
    }
  };

  publicAPI.setCameraShaderParameters = (cellBO, ren, actor) => {
    // [WMVP]C == {world, model, view, projection} coordinates
    // e.g. WCPC == world to projection coordinate transformation
    const keyMats = model._openGLCamera.getKeyMatrices(ren);
    const actMats = model._openGLImageSlice.getKeyMatrices();

    const shiftScaleEnabled = cellBO.getCABO().getCoordShiftAndScaleEnabled();
    const inverseShiftScaleMatrix = shiftScaleEnabled
      ? cellBO.getCABO().getInverseShiftAndScaleMatrix()
      : null;

    const program = cellBO.getProgram();
    if (program.isUniformUsed('MCPCMatrix')) {
      mat4.identity(model.tmpMat4);
      program.setUniformMatrix(
        'MCPCMatrix',
        safeMatrixMultiply(
          [keyMats.wcpc, actMats.mcwc, inverseShiftScaleMatrix],
          mat4,
          model.tmpMat4
        )
      );
    }
    if (program.isUniformUsed('MCVCMatrix')) {
      mat4.identity(model.tmpMat4);
      program.setUniformMatrix(
        'MCVCMatrix',
        safeMatrixMultiply(
          [keyMats.wcvc, actMats.mcwc, inverseShiftScaleMatrix],
          mat4,
          model.tmpMat4
        )
      );
    }
  };

  publicAPI.setPropertyShaderParameters = (cellBO, ren, actor) => {
    const program = cellBO.getProgram();

    const firstPpty = actor.getProperty(model.currentValidInputs[0].inputIndex);

    // In multi-texture mode, use 1.0 for global opacity since each input's
    // piecewise function controls its own opacity through component weights.
    // This prevents a labelmap's opacity setting from affecting all inputs.
    const opacity = model.multiTexturePerVolumeEnabled
      ? 1.0
      : firstPpty.getOpacity();
    program.setUniformf('opacity', opacity);

    // Component mix
    // Independent components: Mixed according to component weights
    // Dependent components: Mixed using the following logic:
    //    - 2 comps => LA
    //    - 3 comps => RGB + opacity from pwf
    //    - 4 comps => RGBA
    const numComp = model.numberOfComponents;
    const iComps = firstPpty.getIndependentComponents();
    const useMultiTexture = model.multiTexturePerVolumeEnabled;
    const actorProperties = actor.getProperties();
    if (iComps) {
      for (let i = 0; i < numComp; ++i) {
        const property = useMultiTexture
          ? actorProperties[model.currentValidInputs[i].inputIndex]
          : firstPpty;
        program.setUniformf(`mix${i}`, property.getComponentWeight(0));
      }
    }

    // three levels of shift scale combined into one
    // for performance in the fragment shader
    for (let component = 0; component < numComp; component++) {
      const textureIndex = useMultiTexture ? component : 0;
      const volInfoIndex = useMultiTexture ? 0 : component;
      const scalarTexture = model.scalarTextures[textureIndex];
      const volInfo = scalarTexture.getVolumeInfo();
      const volScale = volInfo.scale[volInfoIndex];
      const volOffset = volInfo.offset[volInfoIndex];
      const target = iComps ? component : 0;

      const property = useMultiTexture
        ? actorProperties[model.currentValidInputs[component].inputIndex]
        : firstPpty;

      // color shift/scale
      const cw = property.getColorWindow();
      const cl = property.getColorLevel();
      const cfun = property.getRGBTransferFunction(
        useMultiTexture ? 0 : target
      );
      const { colorScale, colorShift } = computeColorShiftScale({
        colorWindow: cw,
        colorLevel: cl,
        useLookupTableScalarRange: property.getUseLookupTableScalarRange(),
        colorRange: cfun?.getRange?.(),
        volumeScale: volScale,
        volumeOffset: volOffset,
      });
      program.setUniformf(`cshift${component}`, colorShift);
      program.setUniformf(`cscale${component}`, colorScale);

      // pwf shift/scale
      const pwfun = property.getPiecewiseFunction(useMultiTexture ? 0 : target);
      const { opacityScale: pwfScale, opacityShift: pwfShift } =
        computeOpacityShiftScale({
          pwfRange: pwfun?.getRange?.(),
          volumeScale: volScale,
          volumeOffset: volOffset,
        });
      program.setUniformf(`pwfshift${component}`, pwfShift);
      program.setUniformf(`pwfscale${component}`, pwfScale);
    }
    const texColorUnit = model.colorTexture.getTextureUnit();
    program.setUniformi('colorTexture1', texColorUnit);

    const texOpacityUnit = model.pwfTexture.getTextureUnit();
    program.setUniformi('pwfTexture1', texOpacityUnit);

    // Background color
    program.setUniform4fv(
      'backgroundColor',
      model.renderable.getBackgroundColor()
    );

    // Label outline uniforms
    if (model.labelOutlineProperties.length > 0) {
      const outlineThicknessUnit =
        model.labelOutlineThicknessTexture.getTextureUnit();
      program.setUniformi('labelOutlineThicknessTexture', outlineThicknessUnit);

      const outlineOpacityUnit =
        model.labelOutlineOpacityTexture.getTextureUnit();
      program.setUniformi('labelOutlineOpacityTexture', outlineOpacityUnit);

      let textureWidth = model.renderable.getLabelOutlineTextureWidth();
      if (textureWidth <= 0) {
        textureWidth = model.context.getParameter(
          model.context.MAX_TEXTURE_SIZE
        );
      }
      program.setUniformf('labelOutlineTextureWidth', textureWidth);
      program.setUniformf('numLabelmaps', model.labelOutlineProperties.length);

      for (const { property, arrayIndex } of model.labelOutlineProperties) {
        const name = `labelOutlineSmoothing${arrayIndex}`;
        if (program.isUniformUsed(name)) {
          program.setUniformf(name, property.getLabelOutlineSmoothing());
        }
      }
      // Labels are read back at their value, whatever the texture's storage
      for (let i = 0; i < model.scalarTextures.length; i++) {
        const volInfo = model.scalarTextures[i].getVolumeInfo();
        program.setUniformf(`labelScale${i}`, volInfo.scale[0]);
        program.setUniformf(`labelOffset${i}`, volInfo.offset[0]);
      }

      // Calculate tangent vectors for the slice plane in each input's texture space
      const slicePlane = model.renderable.getSlicePlane();

      const { tangent1, tangent2 } = computeSliceTangents(slicePlane);

      // Set per-input tangent vectors (transformed to each input's texture space)
      for (let i = 0; i < model.currentValidInputs.length; i++) {
        const imageData = model.currentValidInputs[i].imageData;
        const {
          tangent1: inputT1,
          tangent2: inputT2,
          texelSize,
        } = computeInputOutlineBasis(
          imageData,
          tangent1,
          tangent2,
          model._tmpTexelSize
        );

        const t1Name = `outlineTangent1_${i}`;
        const t2Name = `outlineTangent2_${i}`;
        if (program.isUniformUsed(t1Name)) {
          program.setUniform3fv(t1Name, inputT1);
        }
        if (program.isUniformUsed(t2Name)) {
          program.setUniform3fv(t2Name, inputT2);
        }

        if (program.isUniformUsed(`texelSize${i}`)) {
          program.setUniform3fv(`texelSize${i}`, texelSize);
        }
        // Decide once per input. At high zoom, derivatives of large world
        // positions can disagree about the slice axis between fragments.
        const axisName = `labelSliceAxis${i}`;
        if (program.isUniformUsed(axisName)) {
          const [aligned, axis] = isVectorAxisAligned(
            vec3.cross([], inputT1, inputT2)
          );
          program.setUniformi(axisName, aligned ? axis : -1);
        }
      }
    }
  };

  // Specialize only when a label input switches paths. Moving the
  // smoothing slider within the positive range only updates its uniform.
  function getSmoothLabelInputMask() {
    if (
      model.renderable.getSlabThickness() > 0 ||
      model.renderable.getSlicePolyData()
    ) {
      return 0;
    }
    let mask = 0;
    for (const { property, arrayIndex } of model.labelOutlineProperties) {
      if (
        property.getLabelOutlineSmoothing() > 0 &&
        model.scalarTextures[arrayIndex].getComponents() === 1 &&
        property.getInterpolationType() === InterpolationType.NEAREST
      ) {
        mask |= 1 << arrayIndex;
      }
    }
    return mask;
  }

  publicAPI.getNeedToRebuildShaders = (cellBO, ren, actor) => {
    // has something changed that would require us to recreate the shader?
    // candidates are
    // property modified (representation interpolation and lighting)
    // input modified
    // light complexity changed
    // render pass shader replacement changed
    const firstActorProperty = actor.getProperty(
      model.currentValidInputs[0].inputIndex
    );
    const iComp = firstActorProperty.getIndependentComponents();
    const useLabelOutline = model.labelOutlineProperties.length > 0;
    const smoothInputs = getSmoothLabelInputMask();
    const slabTh = model.renderable.getSlabThickness();
    const slabType = model.renderable.getSlabType();
    const slabTrap = model.renderable.getSlabTrapezoidIntegration();

    // has the render pass shader replacement changed? Two options
    let needRebuild = false;
    if (
      (!model.currentRenderPass && model.lastRenderPassShaderReplacement) ||
      (model.currentRenderPass &&
        model.currentRenderPass.getShaderReplacement() !==
          model.lastRenderPassShaderReplacement)
    ) {
      needRebuild = true;
    }

    const numValidInputs = model.currentValidInputs?.length ?? 0;

    if (
      needRebuild ||
      model.lastHaveSeenDepthRequest !== model.haveSeenDepthRequest ||
      model.lastNumberOfComponents !== model.numberOfComponents ||
      model.lastMultiTexturePerVolumeEnabled !==
        model.multiTexturePerVolumeEnabled ||
      cellBO.getProgram()?.getHandle() === 0 ||
      model.lastIndependentComponents !== iComp ||
      model.lastUseLabelOutline !== useLabelOutline ||
      model.lastSmoothInputs !== smoothInputs ||
      model.lastNumValidInputs !== numValidInputs ||
      model.lastSlabThickness !== slabTh ||
      model.lastSlabType !== slabType ||
      model.lastSlabTrapezoidIntegration !== slabTrap
    ) {
      model.lastHaveSeenDepthRequest = model.haveSeenDepthRequest;
      model.lastNumberOfComponents = model.numberOfComponents;
      model.lastMultiTexturePerVolumeEnabled =
        model.multiTexturePerVolumeEnabled;
      model.lastIndependentComponents = iComp;
      model.lastUseLabelOutline = useLabelOutline;
      model.lastSmoothInputs = smoothInputs;
      model.lastNumValidInputs = numValidInputs;
      model.lastSlabThickness = slabTh;
      model.lastSlabType = slabType;
      model.lastSlabTrapezoidIntegration = slabTrap;
      return true;
    }

    return false;
  };

  publicAPI.getShaderTemplate = (shaders, ren, actor) => {
    shaders.Vertex = vtkImageResliceMapperVS;
    shaders.Fragment = vtkImageResliceMapperFS;
    shaders.Geometry = '';
  };

  publicAPI.replaceShaderValues = (shaders, ren, actor) => {
    publicAPI.replaceShaderTCoord(shaders, ren, actor);
    publicAPI.replaceShaderPositionVC(shaders, ren, actor);

    if (model.haveSeenDepthRequest) {
      let FSSource = shaders.Fragment;
      FSSource = vtkShaderProgram.substitute(
        FSSource,
        '//VTK::ZBuffer::Dec',
        'uniform int depthRequest;'
      ).result;
      FSSource = vtkShaderProgram.substitute(FSSource, '//VTK::ZBuffer::Impl', [
        'if (depthRequest == 1) {',
        'float iz = floor(gl_FragCoord.z*65535.0 + 0.1);',
        'float rf = floor(iz/256.0)/255.0;',
        'float gf = mod(iz,256.0)/255.0;',
        'gl_FragData[0] = vec4(rf, gf, 0.0, 1.0); }',
      ]).result;
      shaders.Fragment = FSSource;
    }
    publicAPI.replaceShaderCoincidentOffset(shaders, ren, actor);
  };

  // A standalone slice needs straight alpha. Multi-input blending uses
  // premultiplied color so the shader can cover the background directly.
  function smoothLabelCall(i, row, independent) {
    const tc = independent ? `labelTexCoord${i}` : 'fragTexCoord';
    const weighting = independent ? `height${i}, mix${i}` : '0.5, 1.0';
    const target = independent ? 'convergentColor' : 'ink';
    return `compositeSmoothLabel(volumeTexture[${i}], ${tc},
          labelDx${i}, labelDy${i}, texelSize${i}, labelSliceAxis${i}, labelOutlineSmoothing${i},
          (float(${row}) + 0.5) / numLabelmaps,
          vec4(labelScale${i}, labelOffset${i}, ${weighting}),
          vec4(cscale${i}, cshift${i}, pwfscale${i}, pwfshift${i}), ${target})`;
  }

  // Helper to generate shader code for compositing multiple inputs
  // Some inputs may be labelmaps (with outline), others may be background images
  // labelmapInputs: array of input indices that are labelmaps (e.g., [0, 2])
  // totalInputs: total number of inputs (1-4)
  function generateMultiInputCompositeShader(
    labelmapInputs,
    totalInputs,
    smoothInputs
  ) {
    const rgba = ['r', 'g', 'b', 'a'];
    const allInputs = Array.from({ length: totalInputs }, (_, i) => i);
    const backgroundInputs = allInputs.filter(
      (i) => !labelmapInputs.includes(i)
    );

    // Generate texture coordinate lines for labelmap inputs
    const texCoordLines = labelmapInputs
      .map(
        (i) =>
          `vec3 labelTexCoord${i} = (WCTCMatrix${i} * vec4(fragWorldPos, 1.0)).xyz;`
      )
      .join('\n                ');

    // Build texture sampling conditional for neighbor checking
    const textureSampling = (() => {
      if (labelmapInputs.length === 0) return '';

      const conditions = labelmapInputs.map((inputIdx, arrayIdx) => {
        if (arrayIdx === 0) {
          return `(labelInputIdx == ${arrayIdx}) ? texture(volumeTexture[${inputIdx}], neighborTexCoord).r`;
        }
        return ` : (labelInputIdx == ${arrayIdx}) ? texture(volumeTexture[${inputIdx}], neighborTexCoord).r`;
      });
      return `float neighborLabel = ${conditions.join('')} : 0.0;`;
    })();

    // Process backgrounds first, then labelmaps on top
    const orderedInputs = [...backgroundInputs, ...labelmapInputs];
    const processInputs = orderedInputs
      .map((inputIdx) => {
        const isLabelmap = labelmapInputs.includes(inputIdx);
        const labelArrayIdx = labelmapInputs.indexOf(inputIdx);

        if (isLabelmap) {
          // The native branch also handles neighborhoods with too many labels.
          const useNative =
            smoothInputs & (1 << inputIdx)
              ? `!${smoothLabelCall(inputIdx, labelArrayIdx, true)} &&`
              : '';
          return `
        // Process input ${inputIdx} as labelmap
        {
          float labelValue = tvalue.${rgba[inputIdx]};
          int segmentIndex = int(round(labelValue * labelScale${inputIdx} + labelOffset${inputIdx}));

          if (${useNative} segmentIndex > 0) {
            float textureCoordinate = float(segmentIndex - 1) / labelOutlineTextureWidth;
            float labelmapRow = (float(${labelArrayIdx}) + 0.5) / numLabelmaps;
            float thicknessValue = texture2D(labelOutlineThicknessTexture, vec2(textureCoordinate, labelmapRow)).r;
            float labelOutlineOpacityValue = texture2D(labelOutlineOpacityTexture, vec2(textureCoordinate, labelmapRow)).r;
            int actualThickness = int(thicknessValue * 255.0);

            vec3 currentLabelTC = labelTexCoord${inputIdx};
            vec3 currentTexelSize = texelSize${inputIdx};
            vec3 currentTangent1 = outlineTangent1_${inputIdx};
            vec3 currentTangent2 = outlineTangent2_${inputIdx};

            bool pixelOnBorder = false;
            int labelInputIdx = ${labelArrayIdx};
            for (int i = -actualThickness; i <= actualThickness; i++) {
              for (int j = -actualThickness; j <= actualThickness; j++) {
                if (i == 0 && j == 0) continue;
                vec3 neighborTexCoord = currentLabelTC + float(i) * currentTangent1 * currentTexelSize + float(j) * currentTangent2 * currentTexelSize;
                if (any(greaterThan(neighborTexCoord, vec3(1.0))) || any(lessThan(neighborTexCoord, vec3(0.0)))) {
                  pixelOnBorder = true;
                  break;
                }
                ${textureSampling}
                if (neighborLabel != labelValue) {
                  pixelOnBorder = true;
                  break;
                }
              }
              if (pixelOnBorder) break;
            }

            if (pixelOnBorder) {
              convergentColor.rgb = mix(convergentColor.rgb, tcolor${inputIdx}.rgb, labelOutlineOpacityValue);
              convergentColor.a = max(convergentColor.a, labelOutlineOpacityValue);
            } else if (compWeight${inputIdx} > 0.0) {
              float fillAlpha = compWeight${inputIdx} * opacity;
              convergentColor.rgb = mix(convergentColor.rgb, tcolor${inputIdx}.rgb, fillAlpha);
              convergentColor.a = max(convergentColor.a, fillAlpha);
            }
          }
        }`;
        }
        return `
        // Process input ${inputIdx} as background image
        {
          float bgAlpha = compWeight${inputIdx} * opacity;
          convergentColor.rgb = mix(convergentColor.rgb, tcolor${inputIdx}.rgb, bgAlpha);
          convergentColor.a = max(convergentColor.a, bgAlpha);
        }`;
      })
      .join('\n        ');

    const labelDesc =
      labelmapInputs.length > 0
        ? `labelmaps at input${
            labelmapInputs.length > 1 ? 's' : ''
          } ${labelmapInputs.join(', ')}`
        : 'no labelmaps';
    const bgDesc =
      backgroundInputs.length > 0
        ? `background at input${
            backgroundInputs.length > 1 ? 's' : ''
          } ${backgroundInputs.join(', ')}`
        : 'no background';

    return splitStringOnEnter(`
      // Multi-texture mode: ${labelDesc}, ${bgDesc}
      vec4 convergentColor = vec4(0.0, 0.0, 0.0, 0.0);

      // Compute labelmap texture coordinates
      ${texCoordLines}

      // Process each input in order
      ${processInputs}

      gl_FragData[0] = convergentColor;
    `);
  }

  function getSlabCompositeDecLines() {
    return [
      'vec4 compositeValue(vec4 currVal, vec4 valToComp, int trapezoid)',
      '{',
      '  vec4 retVal = vec4(1.0);',
      '  if (slabType == 0) // min',
      '  {',
      '    retVal = min(currVal, valToComp);',
      '  }',
      '  else if (slabType == 1) // max',
      '  {',
      '    retVal = max(currVal, valToComp);',
      '  }',
      '  else if (slabType == 3) // sum',
      '  {',
      '    retVal = currVal + (trapezoid > 0 ? 0.5 * valToComp : valToComp); ',
      '  }',
      '  else // mean',
      '  {',
      '    retVal = currVal + (trapezoid > 0 ? 0.5 * valToComp : valToComp); ',
      '  }',
      '  return retVal;',
      '}',
    ];
  }

  function getSlabSampleLoopLines() {
    return [
      '// Get the first and last samples',
      'int numSlices = 1;',
      'float scaling = min(min(spacing.x, spacing.y), spacing.z) * 0.5;',
      'vec3 slabNormal = normalize(normalWCVSOutput);',
      'vec3 normalxspacing = scaling * slabNormal;',
      'float distTraveled = length(normalxspacing);',
      'int trapezoid = 0;',
      '// Each march direction leaves the volume for good once it exits the',
      '// unit cube (the sample positions are monotonic along a line and the',
      '// cube is convex), so the loop can stop as soon as both directions',
      '// have exited. Slab thicknesses larger than the volume then only cost',
      '// the in-volume portion of the march.',
      'bool negExited = false;',
      'bool posExited = false;',
      'while (distTraveled < slabThickness * 0.5)',
      '{',
      '  distTraveled += length(normalxspacing);',
      '  float fnumSlices = float(numSlices);',
      '  bool atSlabBoundary = false;',
      '  if (distTraveled > slabThickness * 0.5)',
      '  {',
      '    // Before stepping outside the slab, sample at the boundaries',
      '    normalxspacing = slabNormal * slabThickness * 0.5 / fnumSlices;',
      '    trapezoid = slabTrapezoid;',
      '    atSlabBoundary = true;',
      '  }',
      '  vec3 worldPosNeg = vertexWCVSOutput.xyz - fnumSlices * normalxspacing * vboScaling;',
      '  vec3 fragTCoordNeg = (WCTCMatrix0 * vec4(worldPosNeg, 1.0)).xyz;',
      '  if (!any(greaterThan(fragTCoordNeg, vec3(1.0))) && !any(lessThan(fragTCoordNeg, vec3(0.0))))',
      '  {',
      '    vec4 newVal = rawSampleTexture(worldPosNeg);',
      '    tvalue = compositeValue(tvalue, newVal, trapezoid);',
      '    numSlices += 1;',
      '  }',
      '  else if (!atSlabBoundary)',
      '  {',
      '    negExited = true;',
      '  }',
      '  vec3 worldPosPos = vertexWCVSOutput.xyz + fnumSlices * normalxspacing * vboScaling;',
      '  vec3 fragTCoordPos = (WCTCMatrix0 * vec4(worldPosPos, 1.0)).xyz;',
      '  if (!any(greaterThan(fragTCoordPos, vec3(1.0))) && !any(lessThan(fragTCoordPos, vec3(0.0))))',
      '  {',
      '    vec4 newVal = rawSampleTexture(worldPosPos);',
      '    tvalue = compositeValue(tvalue, newVal, trapezoid);',
      '    numSlices += 1;',
      '  }',
      '  else if (!atSlabBoundary)',
      '  {',
      '    posExited = true;',
      '  }',
      '  if (negExited && posExited) { break; }',
      '}',
      '// Finally, if slab type is *mean*, divide the sum by the numSlices',
      'if (slabType == 2)',
      '{',
      '  tvalue = tvalue / float(numSlices);',
      '}',
    ];
  }

  function getSlabLabelMaskDecLines() {
    return [
      '// Returns a bitmask of the labels (1..31) present along the slab',
      '// centered at startTC. Marches in texture space and exits as soon as',
      '// the ray leaves the unit cube, so only the in-volume portion of the',
      '// slab is sampled regardless of how large the slab thickness is.',
      'int labelSlabMask(vec3 startTC, vec3 stepTC, float halfSlab, float stepLen)',
      '{',
      '  int mask = 0;',
      '  vec3 tc = startTC;',
      '  float dist = 0.0;',
      '  for (int i = 0; i < 4096; ++i)',
      '  {',
      '    if (dist > halfSlab) { break; }',
      '    if (any(greaterThan(tc, vec3(1.0))) || any(lessThan(tc, vec3(0.0)))) { break; }',
      '    int label = int(round(texture(volumeTexture[0], tc).r * labelScale0 + labelOffset0));',
      '    if (label > 0 && label < 32) { mask |= (1 << label); }',
      '    tc += stepTC;',
      '    dist += stepLen;',
      '  }',
      '  tc = startTC - stepTC;',
      '  dist = stepLen;',
      '  for (int i = 0; i < 4096; ++i)',
      '  {',
      '    if (dist > halfSlab) { break; }',
      '    if (any(greaterThan(tc, vec3(1.0))) || any(lessThan(tc, vec3(0.0)))) { break; }',
      '    int label = int(round(texture(volumeTexture[0], tc).r * labelScale0 + labelOffset0));',
      '    if (label > 0 && label < 32) { mask |= (1 << label); }',
      '    tc -= stepTC;',
      '    dist += stepLen;',
      '  }',
      '  return mask;',
      '}',
      '',
      '// Number of stepTC-sized steps from p that stay inside the unit cube',
      'float labelSlabBoxSteps(vec3 p, vec3 stepTC)',
      '{',
      '  vec3 limit = vec3(65536.0);',
      '  if (stepTC.x > 1e-8) { limit.x = (1.0 - p.x) / stepTC.x; }',
      '  else if (stepTC.x < -1e-8) { limit.x = -p.x / stepTC.x; }',
      '  if (stepTC.y > 1e-8) { limit.y = (1.0 - p.y) / stepTC.y; }',
      '  else if (stepTC.y < -1e-8) { limit.y = -p.y / stepTC.y; }',
      '  if (stepTC.z > 1e-8) { limit.z = (1.0 - p.z) / stepTC.z; }',
      '  else if (stepTC.z < -1e-8) { limit.z = -p.z / stepTC.z; }',
      '  return min(limit.x, min(limit.y, limit.z));',
      '}',
      '',
      '// First label of labelMask found when marching the slab from its',
      '// viewer-side end toward the back, so overlapping labels resolve in',
      '// depth order; returns 0 when none of the mask labels is found',
      'int labelSlabFrontLabel(vec3 startTC, vec3 towardCameraTC, float halfSlab, float stepLen, int labelMask)',
      '{',
      '  float slabSteps = halfSlab / stepLen;',
      '  float nFront = min(slabSteps, labelSlabBoxSteps(startTC, towardCameraTC));',
      '  float nBack = min(slabSteps, labelSlabBoxSteps(startTC, -towardCameraTC));',
      '  vec3 tc = startTC + towardCameraTC * nFront;',
      '  int totalSteps = int(nFront + nBack) + 1;',
      '  for (int i = 0; i < 8192; ++i)',
      '  {',
      '    if (i >= totalSteps) { break; }',
      '    int label = int(round(texture(volumeTexture[0], tc).r * labelScale0 + labelOffset0));',
      '    if (label > 0 && label < 32 && (labelMask & (1 << label)) != 0) { return label; }',
      '    tc -= towardCameraTC;',
      '  }',
      '  return 0;',
      '}',
    ];
  }

  // Slab-projected label outline for a single-component labelmap: labels are
  // projected across the slab and the outline is drawn where a label's
  // projected footprint ends. The single-slice border detection cannot be
  // used here since comparing the slab-composited center value against
  // single-slice neighbors classifies the entire projected footprint as
  // border. Expects the locals declared by getSlabSampleLoopLines()
  // (scaling, slabNormal) and the helpers from getSlabLabelMaskDecLines().
  //
  // The block assigns gl_FragData[0] exactly once and never returns early:
  // render passes append code after the mapper's fragment block (e.g. the
  // order-independent translucency pass premultiplies gl_FragData[0] by a
  // depth weight and writes that weight to a second render target), so an
  // early return would leave those outputs unwritten and corrupt the pass's
  // resolve step. Transparent fragments fall through with alpha 0 instead.
  function getSlabLabelOutlineImplLines() {
    return splitStringOnEnter(`
      // Slab-projected label outline for single component
      vec4 slabOutlineResult = vec4(0.0, 0.0, 0.0, 0.0);
      // For MAX slabs, a composited value of 0 means no label anywhere
      // along the slab, so the expensive mask marches can be skipped.
      if (slabType != 1 || tvalue.r * labelScale0 + labelOffset0 >= 0.5) {
        vec3 outlineStepTC = (WCTCMatrix0 * vec4(scaling * slabNormal * vboScaling, 0.0)).xyz;
        float halfSlab = slabThickness * 0.5;
        int centerMask = labelSlabMask(fragTexCoord, outlineStepTC, halfSlab, scaling);

        if (centerMask != 0) {
          // A label is on its projected edge when present here but missing in
          // some neighbor probed at that label's own outline thickness. Labels
          // sharing a thickness reuse the same neighbor masks, so the common
          // case still costs four neighbor marches.
          float labelmapRow = 0.5 / numLabelmaps;
          int edgeLabels = 0;
          int prevThickness = -1;
          int neighborMask = 0;
          for (int s = 1; s < 32; ++s) {
            if ((centerMask & (1 << s)) == 0) { continue; }
            float thicknessCoordinate = (float(s) - 1.0) / labelOutlineTextureWidth;
            int segmentThickness = max(1, int(texture2D(labelOutlineThicknessTexture, vec2(thicknessCoordinate, labelmapRow)).r * 255.0));
            if (segmentThickness != prevThickness) {
              vec3 outlineOffset1 = outlineTangent1_0 * texelSize0 * float(segmentThickness);
              vec3 outlineOffset2 = outlineTangent2_0 * texelSize0 * float(segmentThickness);
              neighborMask =
                labelSlabMask(fragTexCoord + outlineOffset1, outlineStepTC, halfSlab, scaling) &
                labelSlabMask(fragTexCoord - outlineOffset1, outlineStepTC, halfSlab, scaling) &
                labelSlabMask(fragTexCoord + outlineOffset2, outlineStepTC, halfSlab, scaling) &
                labelSlabMask(fragTexCoord - outlineOffset2, outlineStepTC, halfSlab, scaling);
              prevThickness = segmentThickness;
            }
            if ((neighborMask & (1 << s)) == 0) { edgeLabels |= (1 << s); }
          }

          // When several edge labels compete for this fragment, the one nearest
          // the viewer along the slab wins. The camera looks down -z in view
          // coordinates, so the slab normal points toward the viewer when its
          // view-space z component is positive.
          float slabNormalTowardCamera = (MCVCMatrix * vec4(slabNormal, 0.0)).z;
          vec3 towardCameraTC = slabNormalTowardCamera > 0.0 ? outlineStepTC : -outlineStepTC;

          if (edgeLabels != 0) {
            int edgeLabel = labelSlabFrontLabel(fragTexCoord, towardCameraTC, halfSlab, scaling, edgeLabels);
            if (edgeLabel == 0) {
              // numeric fallback: smallest edge label
              for (int s = 1; s < 32; ++s) {
                if ((edgeLabels & (1 << s)) != 0) { edgeLabel = s; break; }
              }
            }
            float labelValue = (float(edgeLabel) - labelOffset0) / labelScale0;
            vec3 edgeColor = texture2D(colorTexture1, vec2(labelValue * cscale0 + cshift0, 0.5)).rgb;
            float opacityCoordinate = (float(edgeLabel) - 1.0) / labelOutlineTextureWidth;
            float edgeOpacity = texture2D(labelOutlineOpacityTexture, vec2(opacityCoordinate, labelmapRow)).r;
            slabOutlineResult = vec4(edgeColor, edgeOpacity);
          } else {
            // Interior of the projected labels: regular fill through the
            // transfer functions using the label nearest the viewer
            int fillLabel = labelSlabFrontLabel(fragTexCoord, towardCameraTC, halfSlab, scaling, centerMask);
            float fillValue = fillLabel != 0 ? (float(fillLabel) - labelOffset0) / labelScale0 : tvalue.r;
            vec3 fillColor = texture2D(colorTexture1, vec2(fillValue * cscale0 + cshift0, 0.5)).rgb;
            float fillOpacity = texture2D(pwfTexture1, vec2(fillValue * pwfscale0 + pwfshift0, 0.5)).r;
            slabOutlineResult = vec4(fillColor, fillOpacity * opacity);
          }
        }
      }
      gl_FragData[0] = slabOutlineResult;
    `);
  }

  function collectLabelmapInputIndices(numberOfComponents, isLabelmap) {
    const labelmapInputs = [];
    for (let i = 0; i < numberOfComponents; i++) {
      if (isLabelmap(i)) {
        labelmapInputs.push(i);
      }
    }
    return labelmapInputs;
  }

  publicAPI.replaceShaderTCoord = (shaders, ren, actor) => {
    let VSSource = shaders.Vertex;
    const GSSource = shaders.Geometry;
    let FSSource = shaders.Fragment;

    const useLabelOutline = model.labelOutlineProperties.length > 0;

    const slabThickness = model.renderable.getSlabThickness();
    VSSource = vtkShaderProgram.substitute(
      VSSource,
      '//VTK::TCoord::Dec',
      []
    ).result;
    VSSource = vtkShaderProgram.substitute(
      VSSource,
      '//VTK::TCoord::Impl',
      []
    ).result;

    const tNumComp = model.numberOfComponents;
    const firstActorPropertyForIComps = actor.getProperty(
      model.currentValidInputs[0].inputIndex
    );
    const iComps = firstActorPropertyForIComps.getIndependentComponents();

    const numInputs = model.scalarTextures.length;
    let tcoordFSDec = [
      `uniform highp sampler3D volumeTexture[${numInputs}];`,
      // color shift and scale
      'uniform float cshift0;',
      'uniform float cscale0;',
      // pwf shift and scale
      'uniform float pwfshift0;',
      'uniform float pwfscale0;',
      // color and pwf textures
      'uniform sampler2D colorTexture1;',
      'uniform sampler2D pwfTexture1;',
      // opacity
      'uniform float opacity;',
      // background color
      'uniform vec4 backgroundColor;',
    ];

    // Add per-input WCTCMatrix uniforms
    for (let i = 0; i < numInputs; i++) {
      tcoordFSDec.push(`uniform mat4 WCTCMatrix${i};`);
    }

    // Add label outline uniforms if enabled
    if (useLabelOutline) {
      tcoordFSDec = tcoordFSDec.concat([
        'uniform sampler2D labelOutlineThicknessTexture;',
        'uniform sampler2D labelOutlineOpacityTexture;',
        'uniform float labelOutlineTextureWidth;',
        'uniform float numLabelmaps;',
      ]);
      // Add per-input tangent vectors and texelSize
      for (let i = 0; i < numInputs; i++) {
        tcoordFSDec.push(`uniform vec3 outlineTangent1_${i};`);
        tcoordFSDec.push(`uniform vec3 outlineTangent2_${i};`);
        tcoordFSDec.push(`uniform vec3 texelSize${i};`);
        // scale and offset from a texture sample back to the label
        tcoordFSDec.push(`uniform float labelScale${i};`);
        tcoordFSDec.push(`uniform float labelOffset${i};`);
      }
    }

    // Function to sample texture - takes world position, computes per-input texture coords
    tcoordFSDec.push('vec4 rawSampleTexture(vec3 worldPos) {');
    if (!model.multiTexturePerVolumeEnabled) {
      tcoordFSDec.push(
        'vec3 tc0 = (WCTCMatrix0 * vec4(worldPos, 1.0)).xyz;',
        'return texture(volumeTexture[0], tc0);',
        '}'
      );
    } else {
      tcoordFSDec.push('vec4 rawSample;');
      for (let component = 0; component < numInputs; ++component) {
        tcoordFSDec.push(
          `vec3 tc${component} = (WCTCMatrix${component} * vec4(worldPos, 1.0)).xyz;`,
          `rawSample[${component}] = texture(volumeTexture[${component}], tc${component})[0];`
        );
      }
      tcoordFSDec.push('return rawSample;', '}');
    }

    if (iComps) {
      for (let comp = 1; comp < tNumComp; comp++) {
        tcoordFSDec = tcoordFSDec.concat([
          // color shift and scale
          `uniform float cshift${comp};`,
          `uniform float cscale${comp};`,
          // weighting shift and scale
          `uniform float pwfshift${comp};`,
          `uniform float pwfscale${comp};`,
        ]);
      }
      // the heights defined below are the locations
      // for the up to four components of the tfuns
      // the tfuns have a height of 2XnumComps pixels so the
      // values are computed to hit the middle of the two rows
      // for that component
      switch (tNumComp) {
        case 1:
          tcoordFSDec = tcoordFSDec.concat([
            'uniform float mix0;',
            '#define height0 0.5',
          ]);
          break;
        case 2:
          tcoordFSDec = tcoordFSDec.concat([
            'uniform float mix0;',
            'uniform float mix1;',
            '#define height0 0.25',
            '#define height1 0.75',
          ]);
          break;
        case 3:
          tcoordFSDec = tcoordFSDec.concat([
            'uniform float mix0;',
            'uniform float mix1;',
            'uniform float mix2;',
            '#define height0 0.17',
            '#define height1 0.5',
            '#define height2 0.83',
          ]);
          break;
        case 4:
          tcoordFSDec = tcoordFSDec.concat([
            'uniform float mix0;',
            'uniform float mix1;',
            'uniform float mix2;',
            'uniform float mix3;',
            '#define height0 0.125',
            '#define height1 0.375',
            '#define height2 0.625',
            '#define height3 0.875',
          ]);
          break;
        default:
          vtkErrorMacro('Unsupported number of independent coordinates.');
      }
    }
    const smoothInputs = getSmoothLabelInputMask();
    if (smoothInputs) {
      const derivatives = [];
      for (let i = 0; i < numInputs; ++i) {
        if (smoothInputs & (1 << i)) {
          tcoordFSDec.push(
            `uniform float labelOutlineSmoothing${i};`,
            `uniform int labelSliceAxis${i};`
          );
          // Derivatives must be taken in uniform flow, before any early exits.
          derivatives.push(
            `vec3 labelDx${i} = mat3(WCTCMatrix${i}) * dFdx(vertexWCVSOutput.xyz);`,
            `vec3 labelDy${i} = mat3(WCTCMatrix${i}) * dFdy(vertexWCVSOutput.xyz);`
          );
        }
      }
      tcoordFSDec.push(vtkLabelBoundary, smoothLabelOutline);
      FSSource = vtkShaderProgram.substitute(
        FSSource,
        '//VTK::UniformFlow::Impl',
        [...derivatives, '//VTK::UniformFlow::Impl']
      ).result;
    }
    if (slabThickness > 0.0) {
      tcoordFSDec = tcoordFSDec.concat([
        'uniform vec3 spacing;',
        'uniform float slabThickness;',
        'uniform int slabType;',
        'uniform int slabTrapezoid;',
        'uniform vec3 vboScaling;',
      ]);
      tcoordFSDec = tcoordFSDec.concat(getSlabCompositeDecLines());
      if (useLabelOutline && !iComps && tNumComp === 1) {
        // view matrix used to resolve which slab end faces the camera
        tcoordFSDec = tcoordFSDec.concat(['uniform mat4 MCVCMatrix;']);
        tcoordFSDec = tcoordFSDec.concat(getSlabLabelMaskDecLines());
      }
    }
    FSSource = vtkShaderProgram.substitute(
      FSSource,
      '//VTK::TCoord::Dec',
      tcoordFSDec
    ).result;

    let tcoordFSImpl = [
      'vec3 fragWorldPos = vertexWCVSOutput.xyz;',
      'vec3 fragTexCoord = (WCTCMatrix0 * vec4(fragWorldPos, 1.0)).xyz;',
      'if (any(greaterThan(fragTexCoord, vec3(1.0))) || any(lessThan(fragTexCoord, vec3(0.0))))',
      '{',
      '  // set the background color and exit',
      '  gl_FragData[0] = backgroundColor;',
      '  return;',
      '}',
      'vec4 tvalue = rawSampleTexture(fragWorldPos);',
    ];
    if (slabThickness > 0.0) {
      tcoordFSImpl = tcoordFSImpl.concat(getSlabSampleLoopLines());
    }
    if (iComps) {
      const rgba = ['r', 'g', 'b', 'a'];
      for (let comp = 0; comp < tNumComp; ++comp) {
        tcoordFSImpl = tcoordFSImpl.concat([
          `vec3 tcolor${comp} = texture2D(colorTexture1, vec2(tvalue.${rgba[comp]} * cscale${comp} + cshift${comp}, height${comp})).rgb;`,
          `float compWeight${comp} = mix${comp} * texture2D(pwfTexture1, vec2(tvalue.${rgba[comp]} * pwfscale${comp} + pwfshift${comp}, height${comp})).r;`,
        ]);
      }

      // Determine which inputs are labelmaps
      const labelmapInputs = useLabelOutline
        ? collectLabelmapInputIndices(tNumComp, (i) =>
            actor
              .getProperty(model.currentValidInputs[i].inputIndex)
              ?.getUseLabelOutline()
          )
        : [];

      // Generate weighted sum shader for non-labelmap cases
      const generateWeightedSumShader = (inputCount) => {
        if (inputCount === 1) {
          return ['gl_FragData[0] = vec4(tcolor0.rgb, compWeight0 * opacity);'];
        }
        const inputs = Array.from({ length: inputCount }, (_, i) => i);
        const weightSum = inputs.map((i) => `compWeight${i}`).join(' + ');
        const colorSum = inputs
          .map((i) => `(tcolor${i}.rgb * (compWeight${i} / weightSum))`)
          .join(' + ');
        return [
          `float weightSum = ${weightSum};`,
          `gl_FragData[0] = vec4(vec3(${colorSum}), opacity);`,
        ];
      };

      if (labelmapInputs.length > 0) {
        tcoordFSImpl = tcoordFSImpl.concat(
          generateMultiInputCompositeShader(
            labelmapInputs,
            tNumComp,
            smoothInputs
          )
        );
      } else {
        tcoordFSImpl = tcoordFSImpl.concat(generateWeightedSumShader(tNumComp));
      }
    } else {
      // dependent components
      switch (tNumComp) {
        case 1:
          if (useLabelOutline && slabThickness > 0.0) {
            tcoordFSImpl = tcoordFSImpl.concat(getSlabLabelOutlineImplLines());
          } else if (useLabelOutline) {
            tcoordFSImpl = tcoordFSImpl.concat([
              ...(smoothInputs
                ? [
                    'vec4 ink = vec4(0.0);',
                    `if (${smoothLabelCall(0, 0, false)}) {`,
                    '  gl_FragData[0] = vec4(ink.rgb / max(ink.a, 1e-6), ink.a);',
                    '} else {',
                  ]
                : []),
              ...splitStringOnEnter(`
                // Label outline mode for single component
                float centerValue = tvalue.r;
                int segmentIndex = int(round(centerValue * labelScale0 + labelOffset0));

                // Skip background (segment 0)
                if (segmentIndex == 0) {
                  gl_FragData[0] = vec4(0.0, 0.0, 0.0, 0.0);
                  return;
                }

                // Get outline parameters for this segment (row 0 for single labelmap)
                float textureCoordinate = float(segmentIndex - 1) / labelOutlineTextureWidth;
                float labelmapRow = 0.5 / numLabelmaps;
                float thicknessValue = texture2D(labelOutlineThicknessTexture, vec2(textureCoordinate, labelmapRow)).r;
                float outlineOpacity = texture2D(labelOutlineOpacityTexture, vec2(textureCoordinate, labelmapRow)).r;
                int actualThickness = int(thicknessValue * 255.0);

                // Get color for this segment
                vec3 tColor = texture2D(colorTexture1, vec2(centerValue * cscale0 + cshift0, 0.5)).rgb;
                float scalarOpacity = texture2D(pwfTexture1, vec2(centerValue * pwfscale0 + pwfshift0, 0.5)).r;
                float opacityToUse = scalarOpacity * opacity;

                // Check neighbors for border detection
                bool pixelOnBorder = false;
                for (int i = -actualThickness; i <= actualThickness; i++) {
                  for (int j = -actualThickness; j <= actualThickness; j++) {
                    if (i == 0 && j == 0) {
                      continue;
                    }
                    // Sample neighbor using tangent vectors in texture space
                    vec3 neighborTexCoord = fragTexCoord + float(i) * outlineTangent1_0 * texelSize0 + float(j) * outlineTangent2_0 * texelSize0;

                    // Skip if outside texture bounds
                    if (any(greaterThan(neighborTexCoord, vec3(1.0))) || any(lessThan(neighborTexCoord, vec3(0.0)))) {
                      pixelOnBorder = true;
                      break;
                    }

                    float neighborValue = texture(volumeTexture[0], neighborTexCoord).r;
                    if (neighborValue != centerValue) {
                      pixelOnBorder = true;
                      break;
                    }
                  }
                  if (pixelOnBorder) {
                    break;
                  }
                }

                if (pixelOnBorder) {
                  gl_FragData[0] = vec4(tColor, outlineOpacity);
                } else {
                  gl_FragData[0] = vec4(tColor, opacityToUse);
                }
              `),
              ...(smoothInputs ? ['}'] : []),
            ]);
          } else {
            tcoordFSImpl = tcoordFSImpl.concat([
              '// Dependent components',
              'float intensity = tvalue.r;',
              'vec3 tcolor = texture2D(colorTexture1, vec2(intensity * cscale0 + cshift0, 0.5)).rgb;',
              'float scalarOpacity = texture2D(pwfTexture1, vec2(intensity * pwfscale0 + pwfshift0, 0.5)).r;',
              'gl_FragData[0] = vec4(tcolor, scalarOpacity * opacity);',
            ]);
          }
          break;
        case 2:
          tcoordFSImpl = tcoordFSImpl.concat([
            'float intensity = tvalue.r*cscale0 + cshift0;',
            'gl_FragData[0] = vec4(texture2D(colorTexture1, vec2(intensity, 0.5)).rgb, pwfscale0*tvalue.g + pwfshift0);',
          ]);
          break;
        case 3:
          tcoordFSImpl = tcoordFSImpl.concat([
            'vec4 tcolor = cscale0*tvalue + cshift0;',
            'gl_FragData[0] = vec4(texture2D(colorTexture1, vec2(tcolor.r,0.5)).r,',
            '  texture2D(colorTexture1, vec2(tcolor.g,0.5)).r,',
            '  texture2D(colorTexture1, vec2(tcolor.b,0.5)).r, opacity);',
          ]);
          break;
        default:
          tcoordFSImpl = tcoordFSImpl.concat([
            'vec4 tcolor = cscale0*tvalue + cshift0;',
            'gl_FragData[0] = vec4(texture2D(colorTexture1, vec2(tcolor.r,0.5)).r,',
            '  texture2D(colorTexture1, vec2(tcolor.g,0.5)).r,',
            '  texture2D(colorTexture1, vec2(tcolor.b,0.5)).r, tcolor.a);',
          ]);
      }
    }
    FSSource = vtkShaderProgram.substitute(
      FSSource,
      '//VTK::TCoord::Impl',
      tcoordFSImpl
    ).result;

    shaders.Vertex = VSSource;
    shaders.Fragment = FSSource;
    shaders.Geometry = GSSource;
  };

  publicAPI.replaceShaderPositionVC = (shaders, ren, actor) => {
    let VSSource = shaders.Vertex;
    const GSSource = shaders.Geometry;
    let FSSource = shaders.Fragment;

    const slabThickness = model.renderable.getSlabThickness();
    let posVCVSDec = [
      'attribute vec4 vertexWC;',
      'varying vec4 vertexWCVSOutput;',
    ];
    // Add a unique hash to the shader to ensure that the shader program is unique to this mapper.
    posVCVSDec = posVCVSDec.concat([
      `//${publicAPI.getMTime()}${model.resliceGeomUpdateString}`,
    ]);
    if (slabThickness > 0.0) {
      posVCVSDec = posVCVSDec.concat([
        'attribute vec3 normalWC;',
        'varying vec3 normalWCVSOutput;',
      ]);
    }
    VSSource = vtkShaderProgram.substitute(
      VSSource,
      '//VTK::PositionVC::Dec',
      posVCVSDec
    ).result;
    let posVCVSImpl = [
      'gl_Position = MCPCMatrix * vertexWC;',
      'vertexWCVSOutput = vertexWC;',
    ];
    if (slabThickness > 0.0) {
      posVCVSImpl = posVCVSImpl.concat(['normalWCVSOutput = normalWC;']);
    }
    VSSource = vtkShaderProgram.substitute(
      VSSource,
      '//VTK::PositionVC::Impl',
      posVCVSImpl
    ).result;
    VSSource = vtkShaderProgram.substitute(VSSource, '//VTK::Camera::Dec', [
      'uniform mat4 MCPCMatrix;',
      'uniform mat4 MCVCMatrix;',
    ]).result;
    let posVCFSDec = ['varying vec4 vertexWCVSOutput;'];
    if (slabThickness > 0.0) {
      posVCFSDec = posVCFSDec.concat(['varying vec3 normalWCVSOutput;']);
    }
    FSSource = vtkShaderProgram.substitute(
      FSSource,
      '//VTK::PositionVC::Dec',
      posVCFSDec
    ).result;
    shaders.Vertex = VSSource;
    shaders.Geometry = GSSource;
    shaders.Fragment = FSSource;
  };

  publicAPI.updateResliceGeometry = () => {
    const firstImageData = model.currentValidInputs[0].imageData;
    const { resGeomString, slicePD, slicePlane, orthoSlicing, orthoAxis } =
      computeResliceGeometryState(model.renderable, firstImageData);

    if (!model.resliceGeom || model.resliceGeomUpdateString !== resGeomString) {
      if (slicePD) {
        if (!model.resliceGeom) {
          model.resliceGeom = vtkPolyData.newInstance();
        }
        model.resliceGeom.getPoints().setData(slicePD.getPoints().getData(), 3);
        model.resliceGeom.getPolys().setData(slicePD.getPolys().getData(), 1);
        model.resliceGeom
          .getPointData()
          .setNormals(slicePD.getPointData().getNormals());
      } else if (slicePlane) {
        if (!model.resliceGeom) {
          model.resliceGeom = vtkPolyData.newInstance();
        }
        if (!orthoSlicing) {
          const { points, polys, normalsData } =
            computeObliqueSliceGeometryData(
              firstImageData,
              slicePlane,
              model.outlineFilter,
              model.cutter,
              model.lineToSurfaceFilter
            );
          model.resliceGeom.getPoints().setData(points, 3);
          model.resliceGeom.getPolys().setData(polys, 1);
          const normals = vtkDataArray.newInstance({
            numberOfComponents: 3,
            values: normalsData,
            name: 'Normals',
          });
          model.resliceGeom.getPointData().setNormals(normals);
        } else {
          const { points, polys, normalsData } = computeOrthoSliceGeometryData(
            firstImageData,
            slicePlane,
            orthoAxis,
            model.transform
          );
          model.resliceGeom.getPoints().setData(points, 3);
          model.resliceGeom.getPolys().setData(polys, 1);
          const normals = vtkDataArray.newInstance({
            numberOfComponents: 3,
            values: normalsData,
            name: 'Normals',
          });
          model.resliceGeom.getPointData().setNormals(normals);
        }
      } else {
        vtkErrorMacro(
          'Something went wrong.',
          'A default slice plane should have been created in the beginning of',
          'updateResliceGeometry.'
        );
      }
      model.resliceGeomUpdateString = resGeomString;
      model.resliceGeom?.modified();
    }
  };

  function buildLabelOutline2DTexture(dataArrays, ArrayType, vtkDataType) {
    const { width: maxDataWidth, height } = getLabelOutlineTextureParameters(
      dataArrays.map((dataArray) => ({ property: dataArray })),
      (property) => property
    );
    let width = model.renderable.getLabelOutlineTextureWidth();
    if (width <= 0) {
      width = Math.max(
        maxDataWidth,
        model.context.getParameter(model.context.MAX_TEXTURE_SIZE)
      );
    }
    const table = new ArrayType(width * height);
    fillLabelOutlineTextureTable(table, dataArrays, width);

    const newTexture = vtkOpenGLTexture.newInstance({ resizable: false });
    newTexture.setOpenGLRenderWindow(model._openGLRenderWindow);
    newTexture.resetFormatAndType();
    newTexture.setMinificationFilter(Filter.NEAREST);
    newTexture.setMagnificationFilter(Filter.NEAREST);
    newTexture.create2DFromRaw({
      width,
      height,
      numComps: 1,
      dataType: vtkDataType,
      data: table,
    });
    return newTexture;
  }

  function updateLabelOutlineTexture(
    dataArrays,
    ArrayType,
    vtkDataType,
    hashKey,
    textureKey
  ) {
    const { hash } = getLabelOutlineTextureParameters(
      dataArrays.map((dataArray) => ({ property: dataArray })),
      (property) => property
    );
    if (hash === model[hashKey]) {
      return;
    }
    model[hashKey] = hash;

    if (model[textureKey]) {
      model[textureKey].releaseGraphicsResources();
    }
    model[textureKey] = buildLabelOutline2DTexture(
      dataArrays,
      ArrayType,
      vtkDataType
    );
  }

  publicAPI.updateLabelOutlineThicknessTexture = (labelOutlineProperties) => {
    const dataArrays = labelOutlineProperties.map(({ property }) =>
      property.getLabelOutlineThicknessByReference()
    );
    updateLabelOutlineTexture(
      dataArrays,
      Uint8Array,
      VtkDataTypes.UNSIGNED_CHAR,
      '_labelOutlineThicknessHash',
      'labelOutlineThicknessTexture'
    );
  };

  publicAPI.updateLabelOutlineOpacityTexture = (labelOutlineProperties) => {
    const dataArrays = labelOutlineProperties.map(({ property }) => {
      let dataArray = property.getLabelOutlineOpacity();
      if (typeof dataArray === 'number') {
        dataArray = [dataArray];
      }
      return dataArray;
    });
    updateLabelOutlineTexture(
      dataArrays,
      Float32Array,
      VtkDataTypes.FLOAT,
      '_labelOutlineOpacityHash',
      'labelOutlineOpacityTexture'
    );
  };

  publicAPI.setScalarTextures = (scalarTextures) => {
    model.scalarTextures = [...scalarTextures];
    model._externalOpenGLTexture = true;
  };

  publicAPI.delete = macro.chain(() => {
    if (model._openGLRenderWindow) {
      unregisterGraphicsResources(model._openGLRenderWindow);
    }
    if (model.labelOutlineThicknessTexture) {
      model.labelOutlineThicknessTexture.releaseGraphicsResources();
      model.labelOutlineThicknessTexture = null;
    }
    if (model.labelOutlineOpacityTexture) {
      model.labelOutlineOpacityTexture.releaseGraphicsResources();
      model.labelOutlineOpacityTexture = null;
    }
  }, publicAPI.delete);
}

// ----------------------------------------------------------------------------
// Object factory
// ----------------------------------------------------------------------------

const DEFAULT_VALUES = {
  VBOBuildTime: {},
  VBOBuildString: null,
  haveSeenDepthRequest: false,
  lastHaveSeenDepthRequest: false,
  lastIndependentComponents: false,
  lastUseLabelOutline: false,
  lastSmoothInputs: 0,
  lastNumValidInputs: 0,
  lastNumberOfComponents: 0,
  lastMultiTexturePerVolumeEnabled: false,
  lastSlabThickness: 0,
  lastSlabTrapezoidIntegration: 0,
  lastSlabType: -1,
  scalarTextures: [],
  _scalarTexturesCore: [],
  colorTexture: null,
  _colorTextureCore: null,
  pwfTexture: null,
  _pwfTextureCore: null,
  _defaultColorTexture: null,
  _defaultPwfTexture: null,
  labelOutlineProperties: [],
  labelOutlineThicknessTexture: null,
  _labelOutlineThicknessHash: null,
  labelOutlineOpacityTexture: null,
  _labelOutlineOpacityHash: null,
  _externalOpenGLTexture: false,
  resliceGeom: null,
  resliceGeomUpdateString: null,
  tris: null,
};

// ----------------------------------------------------------------------------

export function extend(publicAPI, model, initialValues = {}) {
  Object.assign(model, DEFAULT_VALUES, initialValues);

  // Inheritance
  vtkViewNode.extend(publicAPI, model, initialValues);
  vtkReplacementShaderMapper.implementReplaceShaderCoincidentOffset(
    publicAPI,
    model,
    initialValues
  );
  vtkReplacementShaderMapper.implementBuildShadersWithReplacements(
    publicAPI,
    model,
    initialValues
  );

  model.tris = vtkHelper.newInstance();
  model.scalarTextures = [];
  model.colorTexture = null;
  model.pwfTexture = null;
  model.VBOBuildTime = {};
  macro.obj(model.VBOBuildTime);

  model.tmpMat4 = mat4.identity(new Float64Array(16));
  model._tmpTexelSize = [0, 0, 0];

  // Implicit plane to polydata related cache:
  model.outlineFilter = vtkImageDataOutlineFilter.newInstance();
  model.outlineFilter.setGenerateFaces(true);
  model.outlineFilter.setGenerateLines(false);
  model.cubePolyData = vtkPolyData.newInstance();
  model.cutter = vtkCutter.newInstance();
  model.lineToSurfaceFilter = vtkClosedPolyLineToSurfaceFilter.newInstance();
  model.transform = vtkTransform.newInstance();

  macro.get(publicAPI, model, ['scalarTextures']);

  // Object methods
  vtkOpenGLImageResliceMapper(publicAPI, model);
}

// ----------------------------------------------------------------------------

export const newInstance = macro.newInstance(
  extend,
  'vtkOpenGLImageResliceMapper'
);

// ----------------------------------------------------------------------------

export default { newInstance, extend };

// Register ourself to OpenGL backend if imported
registerOverride('vtkImageResliceMapper', newInstance);

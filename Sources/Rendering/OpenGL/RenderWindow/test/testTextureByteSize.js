import { afterEach, describe, expect, it, vi } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';
import { createTrackedRenderView } from 'vtk.js/Sources/Testing/renderTestUtils';

import vtkDataArray from 'vtk.js/Sources/Common/Core/DataArray';
import { VtkDataTypes } from 'vtk.js/Sources/Common/Core/DataArray/Constants';
import vtkOpenGLRenderWindow from 'vtk.js/Sources/Rendering/OpenGL/RenderWindow';
import vtkOpenGLTexture from 'vtk.js/Sources/Rendering/OpenGL/Texture';

// For browsers without EXT_texture_norm16
const fakeNorm16Ext = {
  R16_EXT: 0x822a,
  RG16_EXT: 0x822c,
  RGB16_EXT: 0x8054,
  RGBA16_EXT: 0x805b,
  R16_SNORM_EXT: 0x8f98,
  RG16_SNORM_EXT: 0x8f99,
  RGB16_SNORM_EXT: 0x8f9a,
  RGBA16_SNORM_EXT: 0x8f9b,
};

const sideLen = 4;
const voxelCount = sideLen ** 3;

let gc = null;

afterEach(() => {
  gc?.releaseResources();
  gc = null;
  vi.restoreAllMocks();
});

function createTexture({ norm16Ext, hiddenExtensions = [] } = {}) {
  gc = testUtils.createGarbageCollector();
  const { view } = createTrackedRenderView(gc);
  const gl = view.getContext();

  if (hiddenExtensions.length > 0) {
    const getExtension = gl.getExtension.bind(gl);
    vi.spyOn(gl, 'getExtension').mockImplementation((name) =>
      hiddenExtensions.includes(name) ? null : getExtension(name)
    );
  }

  const texture = gc.registerResource(vtkOpenGLTexture.newInstance());
  texture.setOpenGLRenderWindow(view);
  texture.setOglNorm16Ext(
    norm16Ext === undefined
      ? (gl.getExtension('EXT_texture_norm16') ?? fakeNorm16Ext)
      : norm16Ext
  );
  texture.resetFormatAndType();
  return { gl, texture };
}

// Outside [-2048, 2048], where half float stops being exact for integers
function createNonExactInt16Array() {
  return vtkDataArray.newInstance({
    numberOfComponents: 1,
    values: Int16Array.from({ length: voxelCount }, (_, i) => 10000 + i),
  });
}

describe('getDefaultTextureByteSize', () => {
  const combinations = [
    { norm16: null, halfFloat: false },
    { norm16: fakeNorm16Ext, halfFloat: false },
    { norm16: null, halfFloat: true },
    { norm16: fakeNorm16Ext, halfFloat: true },
  ];

  it('matches storage format byte size across data types and flags', () => {
    const glWindow = vtkOpenGLRenderWindow.newInstance();
    try {
      const byteTypes = [
        VtkDataTypes.CHAR,
        VtkDataTypes.SIGNED_CHAR,
        VtkDataTypes.UNSIGNED_CHAR,
      ];
      byteTypes.forEach((vtkType) => {
        combinations.forEach(({ norm16, halfFloat }) => {
          expect(
            glWindow.getDefaultTextureByteSize(vtkType, norm16, halfFloat)
          ).toBe(1);
        });
      });

      combinations.forEach(({ norm16, halfFloat }) => {
        expect(
          glWindow.getDefaultTextureByteSize(
            VtkDataTypes.VOID,
            norm16,
            halfFloat
          )
        ).toBe(2);
      });

      const shortTypes = [VtkDataTypes.SHORT, VtkDataTypes.UNSIGNED_SHORT];
      shortTypes.forEach((vtkType) => {
        expect(glWindow.getDefaultTextureByteSize(vtkType, null, false)).toBe(
          4
        );
        expect(
          glWindow.getDefaultTextureByteSize(vtkType, fakeNorm16Ext, false)
        ).toBe(2);
        expect(glWindow.getDefaultTextureByteSize(vtkType, null, true)).toBe(2);
        expect(
          glWindow.getDefaultTextureByteSize(vtkType, fakeNorm16Ext, true)
        ).toBe(2);
      });

      const floatBackedTypes = [
        VtkDataTypes.FLOAT,
        VtkDataTypes.DOUBLE,
        VtkDataTypes.INT,
      ];
      floatBackedTypes.forEach((vtkType) => {
        expect(glWindow.getDefaultTextureByteSize(vtkType, null, false)).toBe(
          4
        );
        expect(
          glWindow.getDefaultTextureByteSize(vtkType, fakeNorm16Ext, false)
        ).toBe(4);
        expect(glWindow.getDefaultTextureByteSize(vtkType, null, true)).toBe(2);
        expect(
          glWindow.getDefaultTextureByteSize(vtkType, fakeNorm16Ext, true)
        ).toBe(2);
      });
    } finally {
      glWindow.delete();
    }
  });
});

describe('vtkOpenGLTexture.getAllocatedGPUMemoryInBytes', () => {
  it.skipIf(__VTK_TEST_NO_WEBGL__)(
    'reports 4 bytes per voxel for Int16 stored as R32F without norm16 or preferSizeOverAccuracy',
    (ctx) => {
      const { gl, texture } = createTexture({ norm16Ext: null });
      if (!gl.getExtension('OES_texture_float_linear')) {
        ctx.skip();
      }
      texture.create3DFilterableFromDataArray({
        width: sideLen,
        height: sideLen,
        depth: sideLen,
        dataArray: createNonExactInt16Array(),
        preferSizeOverAccuracy: false,
      });
      expect(texture.getInternalFormat(VtkDataTypes.SHORT, 1)).toBe(gl.R32F);
      expect(texture.getOpenGLDataType()).toBe(gl.FLOAT);
      expect(texture.getAllocatedGPUMemoryInBytes()).toBe(voxelCount * 4);
    }
  );

  it.skipIf(__VTK_TEST_NO_WEBGL__)(
    'reports 2 bytes per voxel for Int16 stored as R16F with preferSizeOverAccuracy',
    () => {
      const { gl, texture } = createTexture({ norm16Ext: null });
      texture.create3DFilterableFromDataArray({
        width: sideLen,
        height: sideLen,
        depth: sideLen,
        dataArray: createNonExactInt16Array(),
        preferSizeOverAccuracy: true,
      });
      expect(texture.getInternalFormat(VtkDataTypes.SHORT, 1)).toBe(gl.R16F);
      expect(texture.getOpenGLDataType()).toBe(gl.HALF_FLOAT);
      expect(texture.getAllocatedGPUMemoryInBytes()).toBe(voxelCount * 2);
    }
  );

  it.skipIf(__VTK_TEST_NO_WEBGL__)(
    'reports 2 bytes per voxel for Int16 stored as norm16',
    () => {
      const { gl, texture } = createTexture();
      texture.create3DFilterableFromDataArray({
        width: sideLen,
        height: sideLen,
        depth: sideLen,
        dataArray: createNonExactInt16Array(),
        preferSizeOverAccuracy: false,
      });
      expect(texture.getOpenGLDataType()).toBe(gl.SHORT);
      expect(texture.getAllocatedGPUMemoryInBytes()).toBe(voxelCount * 2);
    }
  );

  it.skipIf(__VTK_TEST_NO_WEBGL__)(
    'reports 2 bytes per voxel for Float32 stored as R16F without OES_texture_float_linear',
    () => {
      const { gl, texture } = createTexture({
        norm16Ext: null,
        hiddenExtensions: ['OES_texture_float_linear'],
      });
      const values = Float32Array.from({ length: voxelCount }, (_, i) => {
        if (i === 0) return 0;
        if (i === voxelCount - 1) return 100;
        return i;
      });
      texture.create3DFilterableFromDataArray({
        width: sideLen,
        height: sideLen,
        depth: sideLen,
        dataArray: vtkDataArray.newInstance({ numberOfComponents: 1, values }),
      });
      expect(texture.useHalfFloat()).toBe(true);
      expect(texture.getInternalFormat(VtkDataTypes.FLOAT, 1)).toBe(gl.R16F);
      expect(texture.getOpenGLDataType()).toBe(gl.FLOAT);
      expect(texture.getAllocatedGPUMemoryInBytes()).toBe(voxelCount * 2);
    }
  );
});

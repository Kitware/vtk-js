import { afterEach, expect, it, vi } from 'vitest';
import testUtils from 'vtk.js/Sources/Testing/testUtils';
import { createTrackedRenderView } from 'vtk.js/Sources/Testing/renderTestUtils';

import { VtkDataTypes } from 'vtk.js/Sources/Common/Core/DataArray/Constants';
import Constants from 'vtk.js/Sources/Rendering/OpenGL/Texture/Constants';
import vtkOpenGLTexture from 'vtk.js/Sources/Rendering/OpenGL/Texture';

const { Filter } = Constants;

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

let gc = null;

// Runs even if the test fails or is skipped
afterEach(() => {
  vi.restoreAllMocks();
  gc?.releaseResources();
  gc = null;
});

function createTestData(dataType) {
  const length = 2 * 2 * 2;
  switch (dataType) {
    case VtkDataTypes.SHORT:
      return new Int16Array(length);
    case VtkDataTypes.UNSIGNED_SHORT:
      return new Uint16Array(length);
    case VtkDataTypes.UNSIGNED_CHAR:
      return new Uint8Array(length);
    default:
      throw new Error(`Unsupported test dataType: ${dataType}`);
  }
}

function setupTextureTest({
  platform,
  renderer,
  unmaskedRenderer,
  dataType,
  withNorm16 = true,
}) {
  gc = testUtils.createGarbageCollector();
  const { view } = createTrackedRenderView(gc);
  const gl = view.getContext();

  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);

  const unmaskedRendererGetter = vi.fn(() => unmaskedRenderer);
  const glInfo = {
    RENDERER: { label: 'Renderer', value: renderer },
    UNMASKED_RENDERER: { label: 'Unmasked Renderer' },
  };
  Object.defineProperty(glInfo.UNMASKED_RENDERER, 'value', {
    get: unmaskedRendererGetter,
    enumerable: true,
    configurable: true,
  });
  // vtk.js seals/freezes publicAPI, so wrap view to override getGLInformations
  const viewWithMockedInfo = Object.create(view, {
    getGLInformations: {
      value: () => glInfo,
    },
  });

  const realNorm16Ext = gl.getExtension('EXT_texture_norm16');
  const norm16Ext = withNorm16 ? (realNorm16Ext ?? fakeNorm16Ext) : null;
  const usingFakeNorm16 = withNorm16 && !realNorm16Ext;

  const texStorage3D = vi.spyOn(gl, 'texStorage3D');
  const texImage3D = vi.spyOn(gl, 'texImage3D');
  if (usingFakeNorm16) {
    texStorage3D.mockImplementation(() => {});
    texImage3D.mockImplementation(() => {});
    vi.spyOn(gl, 'texSubImage3D').mockImplementation(() => {});
  }

  const texture = gc.registerResource(vtkOpenGLTexture.newInstance());
  texture.setOpenGLRenderWindow(viewWithMockedInfo);
  // Nearest filtering avoids supportsNorm16Linear() turning off norm16Ext
  texture.setMinificationFilter(Filter.NEAREST);
  texture.setMagnificationFilter(Filter.NEAREST);
  texture.setOglNorm16Ext(norm16Ext);
  texture.resetFormatAndType();

  const ok = texture.create3DFromRaw({
    width: 2,
    height: 2,
    depth: 2,
    numComps: 1,
    dataType,
    data: createTestData(dataType),
  });

  return {
    gl,
    ok,
    realNorm16Ext,
    texStorage3D,
    texImage3D,
    unmaskedRendererGetter,
  };
}

it.skipIf(__VTK_TEST_NO_WEBGL__).each([
  ['SHORT', VtkDataTypes.SHORT],
  ['UNSIGNED_SHORT', VtkDataTypes.UNSIGNED_SHORT],
])(
  'uses texStorage3D for %s norm16 textures on macOS Chromium ANGLE',
  (_, dataType) => {
    const {
      gl,
      ok,
      realNorm16Ext,
      texStorage3D,
      texImage3D,
      unmaskedRendererGetter,
    } = setupTextureTest({
      platform: 'MacIntel',
      renderer: 'WebKit WebGL',
      unmaskedRenderer:
        'ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro, Unspecified Version)',
      dataType,
    });

    expect(ok).toBe(true);
    expect(texStorage3D).toHaveBeenCalledTimes(1);
    expect(texImage3D).not.toHaveBeenCalled();
    expect(unmaskedRendererGetter).toHaveBeenCalledTimes(1);
    if (realNorm16Ext) {
      expect(gl.getError()).toBe(gl.NO_ERROR);
    }
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each([
  ['SHORT', VtkDataTypes.SHORT],
  ['UNSIGNED_SHORT', VtkDataTypes.UNSIGNED_SHORT],
])(
  'falls back to texImage3D for %s norm16 textures on macOS Safari',
  (_, dataType) => {
    const { ok, texStorage3D, texImage3D, unmaskedRendererGetter } =
      setupTextureTest({
        platform: 'MacIntel',
        renderer: 'WebKit WebGL',
        unmaskedRenderer: 'Apple GPU',
        dataType,
      });

    expect(ok).toBe(true);
    expect(texImage3D).toHaveBeenCalledTimes(1);
    expect(texStorage3D).not.toHaveBeenCalled();
    expect(unmaskedRendererGetter).toHaveBeenCalledTimes(1);
  }
);

it.skipIf(__VTK_TEST_NO_WEBGL__).each([
  [
    'non-WebKit renderer (Firefox)',
    {
      platform: 'MacIntel',
      renderer: 'Apple M1',
      dataType: VtkDataTypes.UNSIGNED_SHORT,
    },
  ],
  [
    'non-Mac platform (Win32)',
    {
      platform: 'Win32',
      renderer: 'WebKit WebGL',
      dataType: VtkDataTypes.UNSIGNED_SHORT,
    },
  ],
  [
    'non-norm16 context',
    {
      platform: 'MacIntel',
      renderer: 'WebKit WebGL',
      dataType: VtkDataTypes.UNSIGNED_SHORT,
      withNorm16: false,
    },
  ],
  [
    'UNSIGNED_CHAR on macOS WebKit',
    {
      platform: 'MacIntel',
      renderer: 'WebKit WebGL',
      dataType: VtkDataTypes.UNSIGNED_CHAR,
    },
  ],
])(
  'uses texStorage3D without evaluating UNMASKED_RENDERER for %s',
  (_, options) => {
    const { ok, texStorage3D, texImage3D, unmaskedRendererGetter } =
      setupTextureTest({
        ...options,
        unmaskedRenderer: 'Apple GPU',
      });

    expect(ok).toBe(true);
    expect(texStorage3D).toHaveBeenCalledTimes(1);
    expect(texImage3D).not.toHaveBeenCalled();
    expect(unmaskedRendererGetter).not.toHaveBeenCalled();
  }
);

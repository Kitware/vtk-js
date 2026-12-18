import { it, expect, vi } from 'vitest';

import vtkOpenGLRenderWindow from 'vtk.js/Sources/Rendering/OpenGL/RenderWindow';

it('throws a clear error when no WebGL2 context can be created', () => {
  const canvas = document.createElement('canvas');
  vi.spyOn(canvas, 'getContext').mockReturnValue(null);
  const glWindow = vtkOpenGLRenderWindow.newInstance({ canvas });

  expect(() => glWindow.get3DContext()).toThrow('no WebGL2 context');
  expect(() => glWindow.initialize()).toThrow('no WebGL2 context');
});

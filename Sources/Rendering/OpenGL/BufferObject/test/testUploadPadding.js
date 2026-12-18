import { it, expect, vi } from 'vitest';

import vtkOpenGLBufferObject from 'vtk.js/Sources/Rendering/OpenGL/BufferObject';

const { ObjectType } = vtkOpenGLBufferObject;

function createContext() {
  return {
    ARRAY_BUFFER: 'ARRAY_BUFFER',
    ELEMENT_ARRAY_BUFFER: 'ELEMENT_ARRAY_BUFFER',
    STATIC_DRAW: 'STATIC_DRAW',
    createBuffer: () => ({}),
    bindBuffer() {},
    bufferData: vi.fn(),
    bufferSubData: vi.fn(),
  };
}

it('allocates a vertex buffer more than one whole vertex larger than its data', () => {
  const gl = createContext();
  const buffer = vtkOpenGLBufferObject.newInstance({ context: gl });
  // a quad as the image mapper draws it: 6 vertices of a position and a
  // texture coordinate, 20 bytes each, with the coordinate at byte 12
  const quad = new Float32Array(6 * 5);

  expect(buffer.upload(quad, ObjectType.ARRAY_BUFFER)).toBe(true);

  expect(gl.bufferData).toHaveBeenCalledTimes(1);
  expect(gl.bufferData).toHaveBeenCalledWith(
    'ARRAY_BUFFER',
    120 + 256,
    'STATIC_DRAW'
  );
  expect(gl.bufferSubData).toHaveBeenCalledWith('ARRAY_BUFFER', 0, quad);
  expect(buffer.getAllocatedGPUMemoryInBytes()).toBe(120 + 256);

  // a driver that fetches only the whole strides after the offset of the
  // coordinate still reaches the 6th vertex
  const size = gl.bufferData.mock.calls[0][1];
  expect(Math.floor((size - 12) / 20)).toBeGreaterThanOrEqual(6);
});

it('uploads an index buffer as it is', () => {
  const gl = createContext();
  const buffer = vtkOpenGLBufferObject.newInstance({ context: gl });
  const indices = new Uint16Array([0, 1, 3, 0, 3, 2]);

  expect(buffer.upload(indices, ObjectType.ELEMENT_ARRAY_BUFFER)).toBe(true);

  expect(gl.bufferData).toHaveBeenCalledWith(
    'ELEMENT_ARRAY_BUFFER',
    indices,
    'STATIC_DRAW'
  );
  expect(gl.bufferSubData).not.toHaveBeenCalled();
  expect(buffer.getAllocatedGPUMemoryInBytes()).toBe(12);
});

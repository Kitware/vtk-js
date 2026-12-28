import { expect, it } from 'vitest';
import vtkSynchronizableRenderWindow from 'vtk.js/Sources/Rendering/Misc/SynchronizableRenderWindow';

it('skips a deleted window when synchronization finishes', async () => {
  const name = 'pending-window-deletion';
  const context = vtkSynchronizableRenderWindow.getSynchronizerContext(name);
  const createWindow = () =>
    vtkSynchronizableRenderWindow.newInstance({ synchronizerContext: context });
  const view = createWindow();
  const replacement = createWindow();
  const state = { id: 'view', mtime: 1, properties: {} };

  try {
    const { promise, resolve } = Promise.withResolvers();
    context.setFetchArrayFunction(() => promise);
    const pending = view.synchronize({
      ...state,
      dependencies: [
        {
          id: 'mesh',
          type: 'vtkPolyData',
          properties: {},
          arrays: {
            points: {
              hash: 'delayed-points',
              dataType: 'Float32Array',
              numberOfComponents: 3,
              registration: 'setPoints',
              vtkClass: 'vtkPoints',
            },
          },
        },
      ],
    });
    view.delete();
    const current = replacement.synchronize(state);
    resolve(new Float32Array([1, 2, 3]).buffer);

    expect(await pending).toBe(false);
    expect(await current).toBe(true);
    expect(context.getInstance('mesh').getNumberOfPoints()).toBe(1);
    expect(await replacement.synchronize(state)).toBe(false);
    expect(await replacement.synchronize({ ...state, mtime: 2 })).toBe(true);
  } finally {
    replacement.delete();
    vtkSynchronizableRenderWindow.clearSynchronizerContext(name);
  }
});

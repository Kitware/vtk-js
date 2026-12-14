// Time actual rendering with hardware queries. Never substitute JS frame time.
export async function measure(views, unchanged) {
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const timers = views.map(({ view, renderWindow }) => {
    const gl = view.getCanvas().getContext('webgl2');
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    if (!ext)
      throw Error(
        'GPU timing is unavailable in this browser. Try Chrome with hardware acceleration.'
      );
    gl.getParameter(ext.GPU_DISJOINT_EXT);
    return { gl, ext, renderWindow, samples: [] };
  });
  document.querySelector('#timing').textContent = 'Measuring GPU draws…';
  for (let i = 0; i < 25; i++) {
    await frame();
    if (!unchanged()) throw Error('View changed. Run the test again.');
    for (const { gl, ext, renderWindow, samples } of timers) {
      const query = gl.createQuery();
      try {
        gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
        renderWindow.render();
        gl.endQuery(ext.TIME_ELAPSED_EXT);
        const limit = performance.now() + 1800;
        while (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
          await frame();
          if (performance.now() > limit)
            throw Error('GPU timing unavailable. Try again.');
        }
        if (gl.getParameter(ext.GPU_DISJOINT_EXT))
          throw Error('GPU timing interrupted. Try again.');
        if (i >= 4)
          samples.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
      } finally {
        gl.deleteQuery(query);
      }
    }
  }
  if (!unchanged()) throw Error('View changed. Run the test again.');
  return timers.map(({ samples }) => samples.sort((a, b) => a - b)[10]);
}

import { colors } from './ui';

function stamp(mask, view, a, b, diameter, value, changes) {
  const { pixels, labels } = mask;
  const { axis, u, v } = view;
  const dims = labels.getDimensions(),
    spacing = labels.getSpacing();
  const strides = [1, dims[0], dims[0] * dims[1]];
  const radius = diameter / 2;
  const x = (b[u] - a[u]) * spacing[u],
    y = (b[v] - a[v]) * spacing[v];
  const den = x * x + y * y;
  const lo = a.map((p, i) =>
    Math.max(0, Math.ceil(Math.min(p, b[i]) - radius / spacing[i]))
  );
  const hi = a.map((p, i) =>
    Math.min(dims[i] - 1, Math.floor(Math.max(p, b[i]) + radius / spacing[i]))
  );
  lo[axis] = hi[axis] = a[axis];
  let dirty = false;
  for (let j = lo[v]; j <= hi[v]; j++) {
    for (let i = lo[u]; i <= hi[u]; i++) {
      const dx = (i - a[u]) * spacing[u],
        dy = (j - a[v]) * spacing[v];
      const t = den ? Math.max(0, Math.min(1, (dx * x + dy * y) / den)) : 0;
      if ((dx - t * x) ** 2 + (dy - t * y) ** 2 > radius * radius) continue;
      const k = i * strides[u] + j * strides[v] + a[axis] * strides[axis];
      if (pixels[k] === value) continue;
      if (!changes.has(k)) changes.set(k, pixels[k]);
      pixels[k] = value;
      dirty = true;
    }
  }
  return dirty ? [lo[0], hi[0], lo[1], hi[1], lo[2], hi[2]] : null;
}

export function edit(state, ui, views, render, zoomTo) {
  let tool = 'brush',
    label = 3,
    action;
  const history = () => {
    ui.undo.disabled = !state.mask.undo.length;
    ui.redo.disabled = !state.mask.redo.length;
  };
  function hide() {
    views.forEach((v) => v.showCursor(null));
  }
  function choose(name) {
    tool = name;
    for (const b of [ui.brush, ui.erase, ui.pan])
      b.setAttribute('aria-pressed', String(b.id === name));
    ui.grid.classList.toggle('pan', name === 'pan');
    hide();
  }
  const buttons = [...ui.grid.ownerDocument.querySelectorAll('.labels button')];
  for (const b of buttons)
    b.onclick = () => {
      label = +b.value;
      buttons.forEach((el) =>
        el.setAttribute('aria-pressed', String(b === el))
      );
      choose('brush');
    };
  buttons[2].click();
  for (const b of [ui.brush, ui.erase, ui.pan]) b.onclick = () => choose(b.id);
  function publish(extent) {
    state.mask.labels.getPointData().getScalars().dataChange();
    state.mask.labels.modified();
    render(extent);
  }
  function push(item) {
    state.mask.undo.push(item);
    if (state.mask.undo.length > 50) state.mask.undo.shift();
    state.mask.redo.length = 0;
    history();
  }
  // Swap the saved values with the current ones. A normal stroke stores
  // only touched voxels, so undo spans every orientation of this 3D mask.
  function swap(item) {
    const { pixels } = state.mask;
    if (item.snapshot) {
      const current = pixels.slice();
      pixels.set(item.snapshot);
      item.snapshot = current;
    } else {
      for (const [k, v] of item.changes) {
        item.changes.set(k, pixels[k]);
        pixels[k] = v;
      }
    }
    state.mask.cross = item.cross.slice();
    publish(item.extent);
  }
  function end(cancel = false) {
    if (!action) return;
    const { changes, extent } = action;
    action = null;
    if (!changes.size) return;
    const item = { changes, extent, cross: state.mask.cross.slice() };
    if (cancel) swap(item);
    else push(item);
  }
  function replay(from, to) {
    end();
    const item = state.mask[from].pop();
    if (!item) return;
    state.mask[to].push(item);
    swap(item);
    history();
  }
  ui.undo.onclick = () => replay('undo', 'redo');
  ui.redo.onclick = () => replay('redo', 'undo');
  ui.reset.onclick = () => {
    end();
    const m = state.mask;
    if (m.pixels.every((v, i) => v === m.initial[i])) return;
    push({ snapshot: m.pixels.slice(), cross: m.cross.slice() });
    m.pixels.set(m.initial);
    publish();
  };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      end(true);
      hide();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) ui.redo.click();
      else ui.undo.click();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey || e.target.matches('input,select'))
      return;
    if ('123'.includes(e.key)) buttons[+e.key - 1]?.click();
    if (e.key === 'b') choose('brush');
    if (e.key === 'p') choose('pan');
    if (e.key === 'e') choose('erase');
  });
  function bind(view) {
    const el = view.container;
    const move = (e) => {
      if (action && (action.id !== e.pointerId || action.view !== view)) return;
      if (action?.pan) {
        state.pan[view.axis] = [e.clientX - action.x, e.clientY - action.y];
        render();
        hide();
        return;
      }
      const pos = view.point(e);
      const { labels, cross } = state.mask;
      const inside = pos.every(
        (n, i) => n >= 0 && n < labels.getDimensions()[i]
      );
      if (action) {
        const extent = stamp(
          state.mask,
          view,
          action.last,
          pos,
          action.size,
          action.value,
          action.changes
        );
        action.last = pos;
        const moved =
          inside &&
          (cross[view.u] !== pos[view.u] || cross[view.v] !== pos[view.v]);
        if (moved) {
          cross[view.u] = pos[view.u];
          cross[view.v] = pos[view.v];
        }
        if (extent) {
          // Store the union for undo and redo. The live stroke only uploads
          // the voxels in the most recent stamp.
          action.extent = action.extent
            ? extent.map((n, i) =>
                i % 2
                  ? Math.max(n, action.extent[i])
                  : Math.min(n, action.extent[i])
              )
            : extent;
          publish(extent);
        } else if (moved) render();
      }
      if (!inside || tool === 'pan') {
        hide();
        return;
      }
      for (const v of views)
        v.showCursor(
          pos,
          view.axis,
          colors[action?.value ?? (tool === 'erase' ? 0 : label)]
        );
    };
    el.onpointerdown = (e) => {
      if (action || !e.isPrimary) return;
      e.preventDefault();
      const [dx, dy] = state.pan[view.axis];
      const pan = tool === 'pan' || e.shiftKey || e.button === 1;
      view.measure();
      el.setPointerCapture(e.pointerId);
      action = {
        id: e.pointerId,
        view,
        pan,
        x: e.clientX - dx,
        y: e.clientY - dy,
        last: view.point(e),
        size: +ui.diameter.value,
        value: tool === 'erase' || e.button === 2 ? 0 : label,
        changes: new Map(),
      };
      move(e);
    };
    el.onpointermove = move;
    el.onpointerup = (e) => {
      if (action?.id === e.pointerId) {
        move(e);
        end();
      }
      if (e.pointerType === 'touch') hide();
    };
    el.onpointerleave = hide;
    el.onpointercancel = (e) => {
      if (e.pointerId === action?.id) end(true);
      hide();
    };
    el.onlostpointercapture = (e) => {
      if (e.pointerId === action?.id) end();
    };
    el.oncontextmenu = (e) => e.preventDefault();
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (action) return;
        const b = el.getBoundingClientRect();
        zoomTo(
          state.zoom * 100 * Math.exp(-e.deltaY * 0.0025),
          view.axis,
          e.clientX - b.left - b.width / 2,
          e.clientY - b.top - b.height / 2
        );
        hide();
      },
      { passive: false }
    );
    view.slider.oninput = () => {
      end();
      state.mask.cross[view.axis] = +view.slider.value - 1;
      render();
      hide();
    };
  }
  return { history, bind, end, hide };
}

import { it, expect } from 'vitest';
import vtkPriorityQueue from 'vtk.js/Sources/Common/Core/PriorityQueue';

it('pops the smallest priority first when larger values arrive later', () => {
  const queue = vtkPriorityQueue.newInstance();
  queue.push(1, 'first');
  queue.push(3, 'third');
  queue.push(2, 'second');

  expect(queue.pop()).toBe('first');
  expect(queue.pop()).toBe('second');
  expect(queue.pop()).toBe('third');
  expect(queue.pop()).toBeNull();
});

it('keeps equal priorities in insertion order at the end of the queue', () => {
  const queue = vtkPriorityQueue.newInstance();
  queue.push(2, 'a');
  queue.push(1, 'b');
  queue.push(2, 'c');

  expect(queue.pop()).toBe('b');
  expect(queue.pop()).toBe('a');
  expect(queue.pop()).toBe('c');
});

import { expect, it } from 'bun:test';
import { UndoRedoStack } from '../undoRedoStack';

it('keeps batch order when callers change the input, undo and redo arrays', () => {
  const batch = [{ from: 0, to: 1 }, { from: 1, to: 2 }];
  const stack = new UndoRedoStack<typeof batch[number]>();
  stack.push(batch);
  batch.length = 0;
  let value = 2;
  for (const edit of stack.undo()!.reverse()) value = edit.from;
  expect(value).toBe(0);
  const redo = stack.redo()!;
  for (const edit of redo) value = edit.to;
  expect(value).toBe(2);
  redo.reverse();
  expect(stack.undo()?.map(edit => edit.to)).toEqual([1, 2]);
});

import assert from "node:assert/strict";
import { test } from "vitest";
import { addDragSample, dragVelocity, isFlick, type DragSample } from "@/shared/touch/flick";

function drag(...points: [position: number, time: number][]): DragSample[] {
  return points.reduce<DragSample[]>(
    (samples, [position, time]) => addDragSample(samples, position, time),
    [],
  );
}

test("velocity carries the direction of the drag", () => {
  assert.equal(dragVelocity(drag([0, 0], [20, 20], [40, 40])), 1);
  assert.equal(dragVelocity(drag([40, 0], [0, 40])), -1);
  assert.equal(dragVelocity([]), 0);
});

test("only the last stretch before release counts", () => {
  assert.equal(dragVelocity(drag([0, 0], [10, 500], [60, 550])), 1);
});

test("a finger that rests before lifting is not a flick", () => {
  const velocity = dragVelocity(drag([0, 0], [60, 60], [60, 300]));
  assert.equal(velocity, 0);
  assert.equal(isFlick(60, velocity), false);
});

test("a flick needs both travel and speed", () => {
  assert.equal(isFlick(40, 0.8), true);
  assert.equal(isFlick(10, 0.8), false);
  assert.equal(isFlick(40, 0.2), false);
});

import { expect, test } from "bun:test";
import { taskText } from "./tasks";

test("empty or whitespace-only input is no task", () => {
  expect(taskText("")).toBeNull();
  expect(taskText("   ")).toBeNull();
  expect(taskText("\t\n ")).toBeNull();
});

test("a task is saved with its text trimmed", () => {
  expect(taskText("  buy milk ")).toBe("buy milk");
});

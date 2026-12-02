import { expect, test } from "bun:test";
import { addRequest } from "./Tasks";

test("an empty or whitespace-only task sends no request", () => {
  for (const text of ["", "   ", "  \t"]) expect(addRequest(text)).toBeNull();
});

test("a task is added with a POST of its text", () => {
  const init = addRequest("x");
  expect(init?.method).toBe("POST");
  expect(JSON.parse(String(init?.body))).toEqual({ text: "x" });
});

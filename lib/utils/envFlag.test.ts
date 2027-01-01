import { expect, it } from "vitest";
import { isFlagOn } from "./envFlag";

it("is on only for 1 / true", () => {
  for (const on of ["1", "true", " TRUE "]) expect(isFlagOn(on)).toBe(true);
  for (const off of [undefined, "", "0", "false", "yes"]) expect(isFlagOn(off)).toBe(false);
});

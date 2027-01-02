// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { makeLabel } from "@/lib/test/factories";
import QuickAddTitleField from "@/features/quick-add/components/QuickAddTitleField";

const LABELS = [makeLabel({ id: "l-home", name: "home" })];

function Field() {
  const [value, setValue] = useState("");
  return (
    <QuickAddTitleField value={value} onChange={setValue} labels={LABELS} onApply={() => {}} />
  );
}

afterEach(cleanup);

it("keeps the cursor and the tag list where text was pasted (#665)", async () => {
  render(<Field />);
  const input = screen.getByRole("combobox") as HTMLInputElement;
  await userEvent.type(input, "Buy  now");
  input.setSelectionRange(4, 4);
  await userEvent.paste("\u0001#h\u0002o");
  expect(input.value).toBe("Buy #ho now");
  expect(input.selectionStart).toBe(7);
  expect(screen.getByRole("option", { name: /home/ })).toBeTruthy();
});

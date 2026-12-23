import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { Dialog } from "./dialog";

function Harness({ nested = false }: { nested?: boolean }) {
  const [open, setOpen] = React.useState(false);
  const [inner, setInner] = React.useState(nested);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      <Dialog open={open} onOpenChange={setOpen} title="Rename" description="Changes the list only.">
        <input aria-label="Company" />
        <button>Save</button>
        <Dialog open={inner} onOpenChange={setInner} title="Inner">
          <input aria-label="Inner field" />
        </Dialog>
      </Dialog>
    </>
  );
}

describe("Dialog", () => {
  afterEach(cleanup);

  it("moves focus to the first field and links its description", () => {
    render(<Harness />);
    fireEvent.click(screen.getByText("Open"));
    expect(document.activeElement).toBe(screen.getByLabelText("Company"));
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("aria-describedby")).toBe(
      screen.getByText("Changes the list only.").id,
    );
  });

  it("keeps Tab inside and gives focus back when closed", () => {
    render(<Harness />);
    const opener = screen.getByText("Open");
    opener.focus();
    fireEvent.click(opener);
    // Tab from the last control wraps to the first (the header's close button).
    screen.getByText("Save").focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByLabelText("Close"));
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(screen.getByText("Save"));
    act(() => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("closes only the top dialog on Escape", () => {
    render(<Harness nested />);
    fireEvent.click(screen.getByText("Open"));
    expect(screen.getAllByRole("dialog")).toHaveLength(2);
    act(() => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.getByText("Rename")).toBeTruthy();
  });
});

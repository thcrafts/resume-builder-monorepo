import { describe, expect, it } from "vitest";
import { errorMessage } from "./apiError";

describe("errorMessage", () => {
  const axiosError = (data: unknown, message = "Request failed with status code 400") => ({
    isAxiosError: true,
    message,
    response: { data },
  });

  it("prefers the server's reason, including validation details", () => {
    expect(errorMessage(axiosError({ message: "Resume not found" }), "x")).toBe("Resume not found");
    expect(
      errorMessage(axiosError({ fieldErrors: { name: ["Too long"] }, formErrors: [] }), "x"),
    ).toBe("name: Too long");
  });

  it("uses a useful error message, never axios's generic one", () => {
    expect(errorMessage(axiosError(undefined, "Network Error"), "Failed")).toBe("Network Error");
    expect(errorMessage(axiosError(undefined), "Failed to save")).toBe("Failed to save");
    expect(errorMessage(new Error("Download failed (500)"), "x")).toBe("Download failed (500)");
    expect(errorMessage(undefined, "Fallback")).toBe("Fallback");
  });
});

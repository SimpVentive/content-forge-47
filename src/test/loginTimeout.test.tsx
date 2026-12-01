import { describe, expect, it, vi, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TimeoutError, SIGN_IN_TIMEOUT_MESSAGE, SIGN_IN_TIMEOUT_MS, withTimeout } from "@/lib/withTimeout";

vi.mock("@/lib/supabase", () => ({ supabase: { auth: {} } }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ signIn: () => new Promise(() => {}), isAuthenticated: false, isLoading: false }),
}));

import Login from "@/pages/Login";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("withTimeout", () => {
  it("returns the value when the request answers in time", async () => {
    await expect(withTimeout(Promise.resolve("ok"), 1000, "late")).resolves.toBe("ok");
  });

  it("rejects with the message when the request never answers", async () => {
    vi.useFakeTimers();
    const pending = withTimeout(new Promise(() => {}), 1000, "took too long");
    const check = expect(pending).rejects.toBeInstanceOf(TimeoutError);
    await vi.advanceTimersByTimeAsync(1000);
    await check;
  });
});

describe("sign-in never leaves the user stuck", () => {
  it("shows the timeout message and re-enables the button when sign-in never answers", async () => {
    vi.useFakeTimers();
    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>,
    );
    const form = document.querySelector("form") as HTMLFormElement;
    fireEvent.change(document.querySelector("input[type=email]") as HTMLInputElement, { target: { value: "a@b.test" } });
    fireEvent.change(document.querySelector("input[type=password]") as HTMLInputElement, { target: { value: "secret-pass" } });
    fireEvent.submit(form);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SIGN_IN_TIMEOUT_MS + 10);
    });
    expect(screen.getByText(SIGN_IN_TIMEOUT_MESSAGE)).toBeTruthy();
    expect((screen.getByRole("button", { name: /sign in/i }) as HTMLButtonElement).disabled).toBe(false);
  });
});

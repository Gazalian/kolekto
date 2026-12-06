import { describe, expect, it } from "vitest";
import { isTransientAuthFailure } from "./auth-check.ts";
import { classifySaveFailure, isSessionEndedMessage, SESSION_ENDED_MESSAGE } from "./save-result.ts";
import { describeThrownSave, UNEXPECTED_RESPONSE } from "../app/c/[slug]/collections/new/save-messages.ts";

function databaseError(code: string, message: string, sqlState?: string): Error {
  const error = new Error(message) as Error & { code: string; sqlState?: string };
  error.name = "DatabaseError";
  error.code = code;
  if (sqlState) error.sqlState = sqlState;
  return error;
}

describe("classifySaveFailure", () => {
  it("names each kind of failure", () => {
    expect(classifySaveFailure(databaseError("FORBIDDEN", "missing permission x"), "f").code).toBe("FORBIDDEN");
    expect(classifySaveFailure(databaseError("NOT_FOUND", "collection x does not exist", "P0002"), "f").code).toBe("NOT_FOUND");
    expect(classifySaveFailure(databaseError("UNAUTHENTICATED", "sign in", "28000"), "f").code).toBe("UNAUTHENTICATED");
  });

  it("passes a rule the database states in words straight to the organiser", () => {
    expect(
      classifySaveFailure(databaseError("FUNDRAISER_FEES_FIXED", "on a fundraiser the donor always pays the fees"), "f"),
    ).toEqual({ error: "on a fundraiser the donor always pays the fees", code: "VALIDATION" });
  });

  it("never shows a raw driver message, and never reports a failure as anything but a failure", () => {
    expect(classifySaveFailure(databaseError("UNKNOWN", "connect ECONNREFUSED 127.0.0.1:5432"), "Could not save")).toEqual({
      error: "Could not save",
      code: "DATABASE",
    });
    expect(classifySaveFailure(new TypeError("x is undefined"), "Could not save")).toEqual({
      error: "Could not save",
      code: "UNEXPECTED",
    });
  });
});

describe("isTransientAuthFailure", () => {
  it("treats an unreachable or failing auth server as transient", () => {
    expect(isTransientAuthFailure({ name: "AuthRetryableFetchError", status: 0 })).toBe(true);
    expect(isTransientAuthFailure({ name: "AuthApiError", status: 503 })).toBe(true);
  });

  it("treats a missing, expired or invalid session as a real sign-out", () => {
    expect(isTransientAuthFailure(null)).toBe(false);
    expect(isTransientAuthFailure({ name: "AuthSessionMissingError", status: 400 })).toBe(false);
    expect(isTransientAuthFailure({ name: "AuthApiError", status: 401 })).toBe(false);
    expect(isTransientAuthFailure({ name: "AuthApiError", status: 403 })).toBe(false);
  });
});

describe("describeThrownSave", () => {
  it("recognises the middleware's session-ended answer", () => {
    const [message, code] = describeThrownSave(new Error(SESSION_ENDED_MESSAGE));
    expect(code).toBe("UNAUTHENTICATED");
    expect(isSessionEndedMessage(message)).toBe(true);
  });

  it("explains an unreadable server answer without claiming nothing is lost", () => {
    const [message] = describeThrownSave(new Error(UNEXPECTED_RESPONSE));
    expect(message).toMatch(/could not be read/);
    expect(message).not.toMatch(/nothing .* lost/i);
    expect(message).toMatch(/still on this page/);
  });

  it("calls a dropped connection a connection problem", () => {
    expect(describeThrownSave(new TypeError("Failed to fetch"))[0]).toMatch(/could not be reached/);
    expect(describeThrownSave(new Error("x"), false)[0]).toMatch(/could not be reached/);
  });
});

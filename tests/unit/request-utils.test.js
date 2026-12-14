import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchJson, fetchJsonWithRetry } from "../../src/js/utils/request-utils.js";

describe("fetchJsonWithRetry", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("does not retry a successful request", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ready: true }) });

    await expect(fetchJsonWithRetry("success")).resolves.toEqual({ ready: true });
    await vi.advanceTimersByTimeAsync(10000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("aborts a slow attempt and retries once after five seconds", async () => {
    fetchMock.mockImplementationOnce(() => new Promise(() => {}));
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ retried: true }) });
    const request = fetchJsonWithRetry("slow");

    await vi.advanceTimersByTimeAsync(4999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    await expect(request).resolves.toEqual({ retried: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe("slow");
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    expect(fetchMock.mock.calls[1][1].signal.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["headers", "body"])("times out after ten seconds with stalled %s", async (phase) => {
    fetchMock.mockImplementation(() => phase === "headers"
      ? new Promise(() => {})
      : Promise.resolve({ ok: true, json: () => new Promise(() => {}) }));
    const result = expect(fetchJsonWithRetry("stalled")).rejects.toThrow("Request timed out");

    await vi.advanceTimersByTimeAsync(9999);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await result;

    expect(fetchMock.mock.calls.every(([, options]) => options.signal.aborted)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("retries an HTTP failure", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 503 });
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ ready: true }) });

    await expect(fetchJsonWithRetry("http-error")).resolves.toEqual({ ready: true });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("propagates failure after the single retry", async () => {
    fetchMock.mockRejectedValue(new TypeError("Network unavailable"));

    await expect(fetchJsonWithRetry("offline")).rejects.toThrow("Network unavailable");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not start an already cancelled request", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(fetchJsonWithRetry("cancelled", controller.signal)).rejects.toThrow();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([500, 5500])("cancels the active attempt at %i ms without retrying", async (delay) => {
    const controller = new AbortController();
    fetchMock.mockImplementation(() => new Promise(() => {}));
    const result = expect(fetchJsonWithRetry("cancelled", controller.signal)).rejects.toThrow();

    await vi.advanceTimersByTimeAsync(delay);
    controller.abort();
    await result;
    await vi.advanceTimersByTimeAsync(10000);

    expect(fetchMock).toHaveBeenCalledTimes(delay < 5000 ? 1 : 2);
    expect(fetchMock.mock.calls.every(([, options]) => options.signal.aborted)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("fetchJson", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("returns parsed JSON and clears the deadline without aborting", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ready: true }) });

    await expect(fetchJson("success")).resolves.toEqual({ ready: true });

    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects HTTP errors before parsing the body", async () => {
    const json = vi.fn();
    fetchMock.mockResolvedValue({ ok: false, status: 503, json });

    await expect(fetchJson("http-error")).rejects.toThrow("HTTP 503");

    expect(json).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("propagates connection errors and clears the deadline", async () => {
    fetchMock.mockRejectedValue(new TypeError("Network unavailable"));

    await expect(fetchJson("offline")).rejects.toThrow("Network unavailable");

    expect(vi.getTimerCount()).toBe(0);
  });

  it("propagates invalid JSON errors and clears the deadline", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => { throw new SyntaxError("Invalid JSON"); },
    });

    await expect(fetchJson("invalid-json")).rejects.toThrow("Invalid JSON");

    expect(vi.getTimerCount()).toBe(0);
  });

  it("times out after three seconds even when fetch does not settle on abort", async () => {
    fetchMock.mockImplementation(() => new Promise(() => {}));
    const result = expect(fetchJson("stalled-headers", 3000)).rejects.toThrow("Request timed out");

    await vi.advanceTimersByTimeAsync(2999);
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await result;

    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps a custom deadline active while the response body stalls", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: () => new Promise(() => {}) });
    const result = expect(fetchJson("stalled-body", 50)).rejects.toThrow("Request timed out");

    await vi.advanceTimersByTimeAsync(50);
    await result;

    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

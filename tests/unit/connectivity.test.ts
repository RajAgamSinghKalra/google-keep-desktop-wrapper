import { describe, expect, it } from "vitest";

import { classifyConnectionFailure } from "../../src/main/connectivity.js";

describe("connectivity classification", () => {
  it("classifies offline and proxy failures", () => {
    expect(classifyConnectionFailure(false, -106, "https://keep.google.com/", "Offline").state).toBe("offline");
    expect(classifyConnectionFailure(true, -111, "https://keep.google.com/", "Proxy").state).toBe("proxy-error");
  });

  it("falls back to reconnecting for generic network errors", () => {
    const failure = classifyConnectionFailure(true, -118, "https://keep.google.com/", "Timed out");
    expect(failure.state).toBe("reconnecting");
    expect(failure.reason.title).toContain("lost connection");
  });
});

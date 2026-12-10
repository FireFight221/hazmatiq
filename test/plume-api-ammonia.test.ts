import { describe, expect, it } from "vitest";
import app from "../server/src/app.js";

describe("ammonia plume API regression", () => {
  it("returns calculated AEGL geometry instead of substituting the ERG rectangle", async () => {
    const response = await app.request("/api/plume/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chemicalId: "10",
        releaseKind: "plume",
        releaseRateMode: "fixed",
        releasePhase: "Gas / vapor",
        chemicalPhysicalState: "Gas",
        releaseRateKgPerSec: 0.1,
        durationSec: 600,
        releaseHeightM: 0,
        windSpeedMps: 3,
        windDirDeg: 270,
        stabilityClass: "D",
        surfaceRoughness: "rural",
        tempC: 20,
        rh: 50,
        lat: 33.52,
        lng: -86.81,
        endpointDurationMinutes: 60,
        weatherSource: "Synthetic regression weather",
        weatherSourceMode: "synthetic",
        weatherObservationTime: new Date().toISOString(),
      }),
    });
    const body = await response.json() as Record<string, unknown>;
    const zones = Array.isArray(body.threatZones)
      ? body.threatZones as Array<{ polygon?: unknown }>
      : [];
    const endpoint = body.endpoint as Record<string, unknown> | undefined;

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      mode: "aegl-plume",
      modelMode: "HAZMATIQ_PLANNING_ESTIMATE",
      validation: { validationStatus: "Not independently validated" },
    });
    expect(endpoint?.casNumber).toBe("7664-41-7");
    expect(zones).toEqual(expect.arrayContaining([
      expect.objectContaining({ thresholdKind: "AEGL", polygon: expect.arrayContaining([expect.any(Array)]) }),
    ]));
    expect(zones.every((zone) => Array.isArray(zone.polygon) && zone.polygon.length >= 4)).toBe(true);
    expect(body.mapOverlay).toBeNull();
  });
});

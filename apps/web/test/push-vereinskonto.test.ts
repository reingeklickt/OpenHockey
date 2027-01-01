import { afterEach, describe, expect, it, vi } from "vitest";
import { dropForeignPush } from "../lib/push";

/** M26: Auf einem gemeinsamen Gerät dürfen Meldungen der vorigen Person nicht bei der ankommen, die sich mit dem Vereinskonto anmeldet. */
describe("dropForeignPush", () => {
  const unsubscribe = vi.fn(async () => true);
  function browser(owner: string | null) {
    unsubscribe.mockClear();
    vi.stubGlobal("window", { PushManager: {}, Notification: {} });
    vi.stubGlobal("navigator", { serviceWorker: { getRegistration: async () => ({ pushManager: { getSubscription: async () => ({ unsubscribe }) } }) } });
    vi.stubGlobal("localStorage", { getItem: () => owner });
  }
  afterEach(() => vi.unstubAllGlobals());

  it("beendet das Abo einer anderen oder unbekannten Person", async () => {
    for (const owner of ["person-a", null]) {
      browser(owner);
      await dropForeignPush("person-b");
      expect(unsubscribe).toHaveBeenCalledTimes(1);
    }
  });
  it("lässt das eigene Abo bestehen", async () => {
    browser("person-b");
    await dropForeignPush("person-b");
    expect(unsubscribe).not.toHaveBeenCalled();
  });
});

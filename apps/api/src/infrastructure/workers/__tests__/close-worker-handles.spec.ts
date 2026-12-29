import { closeWorkerHandles } from "../close-worker-handles";

describe("closeWorkerHandles", () => {
  it("continues closing later workers after an earlier close rejects", async () => {
    const calls: string[] = [];
    const failures: Array<{ name: string; error: unknown }> = [];
    const handles = [
      ["first", { close: async () => { calls.push("first"); throw new Error("close failed"); } }],
      ["second", { close: async () => { calls.push("second"); } }],
      ["third", null],
      ["fourth", { close: async () => { calls.push("fourth"); } }],
    ] as const;

    await closeWorkerHandles(handles, (name, error) => failures.push({ name, error }));

    expect(calls).toEqual(["first", "second", "fourth"]);
    expect(failures).toHaveLength(1);
    expect(failures[0]?.name).toBe("first");
    expect(failures[0]?.error).toBeInstanceOf(Error);
    expect((failures[0]?.error as Error).message).toBe("close failed");
  });

  it("resolves when every handle is absent", async () => {
    await expect(closeWorkerHandles([["worker", null]] as const, jest.fn())).resolves.toBeUndefined();
  });
});

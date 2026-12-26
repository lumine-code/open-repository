const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const RepositoryFile = require("../../lib/repository-file");

describe("RepositoryFile config loading", () => {
  it("awaits asynchronous repository resolution before loading Git data", async (t) => {
    let resolveRepository;
    const repositoryPromise = new Promise((resolve) => {
      resolveRepository = resolve;
    });
    const mockResult = { head: null, remotes: [] };
    const ensureRefsSnapshot = t.mock.fn(async () => mockResult);
    const repo = {
      ensureRefsSnapshot,
      getConfigValuesAsync: () => Promise.resolve({}),
    };
    const resolveForPath = t.mock.method(
      lumine.repositories,
      "resolveForPath",
      () => repositoryPromise,
    );

    const filePromise = RepositoryFile.fromPath("/repo/file.txt");

    assert.equal(ensureRefsSnapshot.mock.callCount(), 0);
    resolveRepository(repo);

    const file = await filePromise;
    assert.ok(
      resolveForPath.mock.calls.some((call) =>
        isDeepStrictEqual(call.arguments, ["/repo/file.txt"]),
      ),
    );
    assert.equal(ensureRefsSnapshot.mock.callCount(), 1);
    assert.equal(file.repo, repo);
  });

  it("does not discover a repository in the constructor", () => {
    const file = new RepositoryFile("/repo/file.txt");

    assert.equal(file.repo, null);
  });

  it("loads related Git config values in batches", async (t) => {
    const file = new RepositoryFile("/repo/file.txt");
    const getConfigValuesAsync = t.mock.fn((keys) =>
      Promise.resolve(
        Object.fromEntries(
          keys.map((key) => {
            const values = {
              "lumine.open-repository.remote": "upstream",
              "branch.main.remote": "origin",
              "branch.main.merge": "refs/heads/main",
            };
            return [key, values[key] ?? null];
          }),
        ),
      ),
    );
    const repo = {
      ensureRefsSnapshot: () =>
        Promise.resolve({
          head: { name: "main", oid: "a".repeat(40), detached: false },
          remotes: [
            {
              name: "upstream",
              fetchUrl: "https://github.com/owner/repo.git",
              pushUrl: "https://github.com/owner/repo.git",
            },
          ],
        }),
      getConfigValuesAsync,
    };
    t.mock.method(lumine.repositories, "resolveForPath", async () => repo);

    await file.load();

    assert.equal(getConfigValuesAsync.mock.callCount(), 1);
    assert.deepEqual(getConfigValuesAsync.mock.calls[0].arguments, [
      [
        "lumine.open-repository.provider",
        "lumine.open-repository.remote",
        "lumine.open-repository.branch",
        "branch.main.remote",
        "branch.main.merge",
      ],
      { signal: undefined },
    ]);
    assert.equal(file.gitURL(), "https://github.com/owner/repo.git");
  });
});

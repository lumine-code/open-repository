const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const fs = require("@lumine-code/fs-plus");
const path = require("path");
const temp = require("@lumine-code/fs-temp");
const RepositoryFile = require("../../lib/repository-file");

describe("RepositoryFile", function () {
  let repositoryFile;
  let editor;

  it("cancels pending URL reads and suppresses browser actions after deactivation", async (testContext) => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    const pack = await lumine.packages.activatePackage("open-repository");
    await lumine.workspace.open(__filename);
    let finishRefs;
    const snapshot = new Promise((resolve) => {
      finishRefs = resolve;
    });
    const refs = testContext.mock.fn(() => snapshot);
    const repository = {
      ensureRefsSnapshot: refs,
      getConfigValuesAsync: async () => ({}),
      getWorkingDirectory: () => path.dirname(__filename),
    };
    const originalGetForPath = lumine.repositories.getForPath;
    testContext.mock.method(lumine.repositories, "getForPath", () => repository);
    testContext.mock.method(lumine.repositories, "resolveForPath", async () => repository);
    const openExternal = testContext.mock.method(lumine.shell, "openExternal", async () => {});
    lumine.commands.dispatch(lumine.workspace.getElement(), "open-repository:repository");
    await conditionPromise(() => refs.mock.callCount() > 0);
    const signal = refs.mock.calls.at(-1).arguments[0].signal;
    await lumine.packages.deactivatePackage("open-repository");
    assert.equal(signal.aborted, true);
    finishRefs({
      head: { name: "master", oid: "123" },
      remotes: [{ name: "origin", fetchUrl: "https://github.com/team/repo" }],
    });
    await flushMicrotasks();
    assert.equal(pack.mainModule.pendingRequests.size, 0);
    assert.equal(openExternal.mock.callCount(), 0);
    lumine.repositories.getForPath.mock.mockImplementation(originalGetForPath);
  });

  describe("commands", () => {
    let workingDirPath;

    function assertOpened(url) {
      const calls = repositoryFile.openURLInBrowser.mock.calls;
      assert.deepEqual(
        calls.map((call) => call.arguments),
        [[url]],
      );
    }

    function assertWarning(...args) {
      const calls = lumine.notifications.addWarning.mock.calls;
      assert.ok(
        calls.some((call) => isDeepStrictEqual(call.arguments, args)),
        args[0],
      );
    }

    function fixturePath(fixtureName) {
      return path.join(__dirname, "../../spec/fixtures", `${fixtureName}.git`);
    }

    // The renderer owns this private profile and removes it before quitting.
    // Process exit hooks may never run when Electron closes the test window.
    function createWorkingDir() {
      return temp.mkdirSync({ dir: lumine.getConfigDirPath(), prefix: "repository-" });
    }

    function setupWorkingDir(fixtureName) {
      workingDirPath = createWorkingDir();
      fs.copySync(fixturePath(fixtureName), path.join(workingDirPath, ".git"));

      let subdirectoryPath = path.join(workingDirPath, "some-dir");
      fs.makeTreeSync(subdirectoryPath);

      let filePath = path.join(subdirectoryPath, "some-file.md");
      fs.writeFileSync(filePath, "some file content");
    }

    async function setupRepositoryFile(filePath = "some-dir/some-file.md") {
      lumine.project.setPaths([workingDirPath]);
      editor = await lumine.workspace.open(filePath);
      repositoryFile = await RepositoryFile.fromPath(editor.getPath());
      return repositoryFile;
    }

    describe("open", () => {
      describe("when the file is openable on GitHub.com", () => {
        let fixtureName = "github-remote";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("opens the GitHub.com blob URL for the file", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.open();
          assertOpened("https://github.com/some-user/some-repo/blob/master/some-dir/some-file.md");
        });

        describe("when text is selected", () => {
          it("opens the GitHub.com blob URL for the file with the selection range in the hash", (testContext) => {
            lumine.config.set("open-repository.includeLineNumbersInUrls", true);
            testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
            repositoryFile.open([
              [0, 0],
              [1, 1],
            ]);
            assertOpened(
              "https://github.com/some-user/some-repo/blob/master/some-dir/some-file.md#L1-L2",
            );
          });
        });

        describe("when the file has a '#' in its name", () => {
          it("opens the GitHub.com blob URL for the file", async (testContext) => {
            editor = await lumine.workspace.open("a/b#/test#hash.md");
            repositoryFile = await RepositoryFile.fromPath(editor.getPath());
            testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
            repositoryFile.open();
            assertOpened(
              "https://github.com/some-user/some-repo/blob/master/a/b%23/test%23hash.md",
            );
          });
        });
      });

      describe("when the file is part of a GitHub wiki", () => {
        let fixtureName = "github-remote-wiki";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("opens the GitHub.com wiki URL for the file", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.open();
          assertOpened("https://github.com/some-user/some-repo/wiki/some-file");
        });
      });

      describe("when the file is part of a GitHub gist", () => {
        let fixtureName = "github-remote-gist";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile("some-file.md");
        });

        it("opens the gist.github.com URL for the file", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.open();
          assertOpened("https://gist.github.com/s0m3ha5h#file-some-file-md");
        });
      });

      describe("when the branch has a '/' in its name", () => {
        let fixtureName = "branch-with-slash-in-name";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("opens the GitHub.com blob URL for the file", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.open();
          assertOpened("https://github.com/some-user/some-repo/blob/foo/bar/some-dir/some-file.md");
        });
      });

      describe("when the branch has a '#' in its name", () => {
        let fixtureName = "branch-with-hash-in-name";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("opens the GitHub.com blob URL for the file", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.open();
          assertOpened(
            "https://github.com/some-user/some-repo/blob/a%23b%23c/some-dir/some-file.md",
          );
        });
      });

      describe("when the remote has a '/' in its name", () => {
        let fixtureName = "remote-with-slash-in-name";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("opens the GitHub.com blob URL for the file", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.open();
          assertOpened("https://github.com/some-user/some-repo/blob/baz/some-dir/some-file.md");
        });
      });

      describe("when the local branch is not tracked", () => {
        let fixtureName = "non-tracked-branch";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("opens the GitHub.com blob URL for the file on the master branch", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.open();
          assertOpened("https://github.com/some-user/some-repo/blob/master/some-dir/some-file.md");
        });
      });

      describe("when there is no remote", () => {
        let fixtureName = "no-remote";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("shows a warning", (testContext) => {
          testContext.mock.method(lumine.notifications, "addWarning", () => {});
          repositoryFile.open();
          assertWarning("No URL is defined for this remote", { detail: "Remote: null" });
        });
      });

      describe("when the root directory doesn't have a git repo", () => {
        beforeEach(async () => {
          workingDirPath = createWorkingDir();
          await setupRepositoryFile();
        });

        it("does nothing", (testContext) => {
          testContext.mock.method(lumine.notifications, "addWarning", () => {});
          repositoryFile.open();
          assert.ok(lumine.notifications.addWarning.mock.callCount() > 0);
          assert.ok(
            lumine.notifications.addWarning.mock.calls
              .at(-1)
              .arguments[0].includes("No repository found"),
          );
        });
      });

      describe("when the remote repo is not hosted on github.com", () => {
        let fixtureName = "github-enterprise-remote";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          repositoryFile = await setupRepositoryFile();
        });

        it("opens a GitHub enterprise style blob URL for the file", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.open();
          assertOpened(
            "https://git.enterprize.me/some-user/some-repo/blob/master/some-dir/some-file.md",
          );
        });
      });

      describe("when the git config is set", () => {
        let fixtureName = "git-config";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          repositoryFile = await setupRepositoryFile();
        });

        it("opens a URL that is specified by the git config", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.open();
          assertOpened("https://github.com/foo/bar/blob/some-branch/some-dir/some-file.md");
        });
      });
    });

    describe("openOnMaster", () => {
      describe("when the file is openable on GitHub.com", () => {
        let fixtureName = "non-tracked-branch";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("opens the GitHub.com blob URL for the file", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.openOnMaster();
          assertOpened("https://github.com/some-user/some-repo/blob/master/some-dir/some-file.md");
        });
      });

      describe("when the file is part of a GitHub wiki", () => {
        let fixtureName = "github-remote-wiki";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("opens the GitHub.com wiki URL for the file and behaves exactly like open", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.openOnMaster();
          assertOpened("https://github.com/some-user/some-repo/wiki/some-file");
        });
      });

      describe("when the file is part of a GitHub gist", () => {
        let fixtureName = "github-remote-gist";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile("some-file.md");
        });

        it("opens the gist.github.com URL for the file and behaves exactly like open", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.openOnMaster();
          assertOpened("https://gist.github.com/s0m3ha5h#file-some-file-md");
        });
      });
    });

    describe("blame", () => {
      describe("when the file is openable on GitHub.com", () => {
        let fixtureName = "github-remote";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("opens the GitHub.com blame URL for the file", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.blame();
          assertOpened("https://github.com/some-user/some-repo/blame/master/some-dir/some-file.md");
        });

        describe("when text is selected", () => {
          it("opens the GitHub.com blame URL for the file with the selection range in the hash", (testContext) => {
            lumine.config.set("open-repository.includeLineNumbersInUrls", true);
            testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
            repositoryFile.blame([
              [0, 0],
              [1, 1],
            ]);
            assertOpened(
              "https://github.com/some-user/some-repo/blame/master/some-dir/some-file.md#L1-L2",
            );
          });
        });
      });

      describe("when the local branch is not tracked", () => {
        let fixtureName = "non-tracked-branch";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("opens the GitHub.com blame URL for the file on the master branch", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.blame();
          assertOpened("https://github.com/some-user/some-repo/blame/master/some-dir/some-file.md");
        });
      });

      describe("when the file is part of a GitHub wiki", () => {
        let fixtureName = "github-remote-wiki";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("shows a warning and does not attempt to open a URL", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          testContext.mock.method(lumine.notifications, "addWarning", () => {});
          repositoryFile.blame();
          assertWarning("Blames do not exist for wikis");
          assert.equal(repositoryFile.openURLInBrowser.mock.callCount(), 0);
        });
      });

      describe("when the file is part of a GitHub gist", () => {
        let fixtureName = "github-remote-gist";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("shows a warning and does not attempt to open a URL", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          testContext.mock.method(lumine.notifications, "addWarning", () => {});
          repositoryFile.blame();
          assertWarning("Blames do not exist for gists");
          assert.equal(repositoryFile.openURLInBrowser.mock.callCount(), 0);
        });
      });
    });

    describe("branchCompare", () => {
      describe("when the file is openable on GitHub.com", () => {
        let fixtureName = "github-remote";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("opens the GitHub.com branch compare URL for the file", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.openBranchCompare();
          assertOpened("https://github.com/some-user/some-repo/compare/master");
        });
      });

      describe("when the file is part of a GitHub wiki", () => {
        let fixtureName = "github-remote-wiki";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("shows a warning and does not attempt to open a URL", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          testContext.mock.method(lumine.notifications, "addWarning", () => {});
          repositoryFile.openBranchCompare();
          assertWarning("Branches do not exist for wikis");
          assert.equal(repositoryFile.openURLInBrowser.mock.callCount(), 0);
        });
      });

      describe("when the file is part of a GitHub gist", () => {
        let fixtureName = "github-remote-gist";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("shows a warning and does not attempt to open a URL", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          testContext.mock.method(lumine.notifications, "addWarning", () => {});
          repositoryFile.openBranchCompare();
          assertWarning("Branches do not exist for gists");
          assert.equal(repositoryFile.openURLInBrowser.mock.callCount(), 0);
        });
      });
    });

    describe("history", () => {
      describe("when the file is openable on GitHub.com", () => {
        let fixtureName = "github-remote";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("opens the GitHub.com history URL for the file", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.history();
          assertOpened(
            "https://github.com/some-user/some-repo/commits/master/some-dir/some-file.md",
          );
        });
      });

      describe("when the local branch is not tracked", () => {
        let fixtureName = "non-tracked-branch";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("opens the GitHub.com history URL for the file on the master branch", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.history();
          assertOpened(
            "https://github.com/some-user/some-repo/commits/master/some-dir/some-file.md",
          );
        });
      });

      describe("when the file is part of a GitHub wiki", () => {
        let fixtureName = "github-remote-wiki";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("opens the GitHub.com wiki history URL for the file", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.history();
          assertOpened("https://github.com/some-user/some-repo/wiki/some-file/_history");
        });
      });

      describe("when the file is part of a GitHub gist", () => {
        let fixtureName = "github-remote-gist";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile("some-file.md");
        });

        it("opens the gist.github.com history URL for the gist", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.history();
          assertOpened("https://gist.github.com/s0m3ha5h/revisions");
        });
      });
    });

    describe("copyURL", () => {
      describe("when the file is openable on GitHub.com", () => {
        let fixtureName = "github-remote";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          lumine.config.set("open-repository.includeLineNumbersInUrls", true);
          await setupRepositoryFile();
        });

        describe("when text is selected", () => {
          it("copies the URL to the clipboard with the selection range in the hash", () => {
            repositoryFile.copyURL([
              [0, 0],
              [1, 1],
            ]);
            assert.equal(
              lumine.clipboard.read(),
              "https://github.com/some-user/some-repo/blob/80b7897ceb6bd7531708509b50afeab36a4b73fd/some-dir/some-file.md#L1-L2",
            );
          });
        });

        describe("when no text is selected", () => {
          it("copies the URL to the clipboard with the cursor location in the hash", () => {
            repositoryFile.copyURL([
              [2, 1],
              [2, 1],
            ]);
            assert.equal(
              lumine.clipboard.read(),
              "https://github.com/some-user/some-repo/blob/80b7897ceb6bd7531708509b50afeab36a4b73fd/some-dir/some-file.md#L3",
            );
          });
        });
      });

      describe("when the file is part of a GitHub wiki", () => {
        let fixtureName = "github-remote-wiki";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          lumine.config.set("open-repository.includeLineNumbersInUrls", true);
          await setupRepositoryFile();
        });

        it("copies the GitHub.com wiki URL to the clipboard and ignores any selection ranges", () => {
          repositoryFile.copyURL([
            [0, 0],
            [1, 1],
          ]);
          assert.equal(
            lumine.clipboard.read(),
            "https://github.com/some-user/some-repo/wiki/some-file/80b7897ceb6bd7531708509b50afeab36a4b73fd",
          );
        });
      });

      describe("when the file is part of a GitHub gist", () => {
        let fixtureName = "github-remote-gist";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          lumine.config.set("open-repository.includeLineNumbersInUrls", true);
          await setupRepositoryFile("some-file.md");
        });

        describe("when text is selected", () => {
          it("copies the gist.github.com URL with the selection range with the selection range appended", () => {
            repositoryFile.copyURL([
              [0, 0],
              [1, 1],
            ]);
            assert.equal(
              lumine.clipboard.read(),
              "https://gist.github.com/s0m3ha5h/80b7897ceb6bd7531708509b50afeab36a4b73fd#file-some-file-md-L1-L2",
            );
          });
        });

        describe("when no text is selected", () => {
          it("copies the gist.github.com URL with the selection range with the cursor location appended", () => {
            repositoryFile.copyURL([
              [2, 1],
              [2, 1],
            ]);
            assert.equal(
              lumine.clipboard.read(),
              "https://gist.github.com/s0m3ha5h/80b7897ceb6bd7531708509b50afeab36a4b73fd#file-some-file-md-L3",
            );
          });
        });
      });
    });

    describe("openRepository", () => {
      describe("when the file is openable on GitHub.com", () => {
        let fixtureName = "github-remote";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("opens the GitHub.com repository URL", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.openRepository();
          assertOpened("https://github.com/some-user/some-repo");
        });
      });

      describe("when the file is part of a GitHub wiki", () => {
        let fixtureName = "github-remote-wiki";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("opens the GitHub.com wiki history URL for the file", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.openRepository();
          assertOpened("https://github.com/some-user/some-repo/wiki");
        });
      });

      describe("when the file is part of a GitHub gist", () => {
        let fixtureName = "github-remote-gist";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile("some-file.md");
        });

        it("opens the gist.github.com repository URL", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.openRepository();
          assertOpened("https://gist.github.com/s0m3ha5h");
        });
      });
    });

    describe("openIssues", () => {
      describe("when the file is openable on GitHub.com", () => {
        let fixtureName = "github-remote";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("opens the GitHub.com issues URL", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.openIssues();
          assertOpened("https://github.com/some-user/some-repo/issues");
        });
      });

      describe("when the file is part of a GitHub wiki", () => {
        let fixtureName = "github-remote-wiki";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("shows a warning and does not attempt to open a URL", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          testContext.mock.method(lumine.notifications, "addWarning", () => {});
          repositoryFile.openIssues();
          assertWarning("Issues do not exist for wikis");
          assert.equal(repositoryFile.openURLInBrowser.mock.callCount(), 0);
        });
      });

      describe("when the file is part of a GitHub gist", () => {
        let fixtureName = "github-remote-gist";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("shows a warning and does not attempt to open a URL", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          testContext.mock.method(lumine.notifications, "addWarning", () => {});
          repositoryFile.openIssues();
          assertWarning("Issues do not exist for gists");
          assert.equal(repositoryFile.openURLInBrowser.mock.callCount(), 0);
        });
      });
    });

    describe("openPullRequests", () => {
      describe("when the file is openable on GitHub.com", () => {
        let fixtureName = "github-remote";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("opens the GitHub.com pull requests URL", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          repositoryFile.openPullRequests();
          assertOpened("https://github.com/some-user/some-repo/pulls");
        });
      });

      describe("when the file is part of a GitHub wiki", () => {
        let fixtureName = "github-remote-wiki";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("shows a warning and does not attempt to open a URL", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          testContext.mock.method(lumine.notifications, "addWarning", () => {});
          repositoryFile.openPullRequests();
          assertWarning("Pull requests do not exist for wikis");
          assert.equal(repositoryFile.openURLInBrowser.mock.callCount(), 0);
        });
      });

      describe("when the file is part of a GitHub gist", () => {
        let fixtureName = "github-remote-gist";

        beforeEach(async () => {
          setupWorkingDir(fixtureName);
          await setupRepositoryFile();
        });

        it("shows a warning and does not attempt to open a URL", (testContext) => {
          testContext.mock.method(repositoryFile, "openURLInBrowser", () => {});
          testContext.mock.method(lumine.notifications, "addWarning", () => {});
          repositoryFile.openPullRequests();
          assertWarning("Pull requests do not exist for gists");
          assert.equal(repositoryFile.openURLInBrowser.mock.callCount(), 0);
        });
      });
    });
  });

  describe("repoWebURL", () => {
    beforeEach(() => {
      repositoryFile = new RepositoryFile();
    });

    it("returns the GitHub.com URL for an HTTPS remote URL", () => {
      repositoryFile.gitURL = () => "https://github.com/foo/bar.git";
      assert.equal(repositoryFile.repoWebURL(), "https://github.com/foo/bar");
    });

    it("will only strip a single .git suffix", () => {
      repositoryFile.gitURL = () => "https://github.com/foo/bar.git.git";
      assert.equal(repositoryFile.repoWebURL(), "https://github.com/foo/bar.git");

      repositoryFile.gitURL = () => "https://github.com/foo/bar.git.other.git";
      assert.equal(repositoryFile.repoWebURL(), "https://github.com/foo/bar.git.other");
    });

    it("returns the GitHub.com URL for an HTTP remote URL", () => {
      repositoryFile.gitURL = () => "http://github.com/foo/bar.git";
      assert.equal(repositoryFile.repoWebURL(), "http://github.com/foo/bar");
    });

    it("returns the GitHub.com URL for an SSH remote URL", () => {
      repositoryFile.gitURL = () => "git@github.com:foo/bar.git";
      assert.equal(repositoryFile.repoWebURL(), "https://github.com/foo/bar");
    });

    it("returns a GitHub enterprise URL for a non-Github.com remote URL", () => {
      repositoryFile.gitURL = () => "https://git.enterprize.me/foo/bar.git";
      assert.equal(repositoryFile.repoWebURL(), "https://git.enterprize.me/foo/bar");

      repositoryFile.gitURL = () => "git@git.enterprize.me:foo/bar.git";
      assert.equal(repositoryFile.repoWebURL(), "https://git.enterprize.me/foo/bar");
    });

    it("returns the GitHub.com URL for a git:// URL", () => {
      repositoryFile.gitURL = () => "git://github.com/foo/bar.git";
      assert.equal(repositoryFile.repoWebURL(), "https://github.com/foo/bar");
    });

    it("returns the GitHub.com URL for a user@github.com URL", () => {
      repositoryFile.gitURL = () => "https://user@github.com/foo/bar.git";
      assert.equal(repositoryFile.repoWebURL(), "https://github.com/foo/bar");
    });

    it("returns the GitHub.com URL for a ssh:// URL", () => {
      repositoryFile.gitURL = () => "ssh://git@github.com/foo/bar.git";
      assert.equal(repositoryFile.repoWebURL(), "https://github.com/foo/bar");
    });

    it("normalizes arbitrary SSH users and removes transport ports from browser links", () => {
      repositoryFile.gitURL = () => "ssh://alice@gitlab.example:2222/team/subgroup/repo.git/";
      assert.equal(repositoryFile.repoWebURL(), "https://gitlab.example/team/subgroup/repo");
    });

    it("removes HTTP credentials while preserving the forge's port", () => {
      repositoryFile.gitURL = () => "https://alice:secret@gitlab.example:8443/team/repo.git/";
      assert.equal(repositoryFile.repoWebURL(), "https://gitlab.example:8443/team/repo");
    });

    it("returns the Bitbucket URL for Bitbucket remotes", () => {
      repositoryFile.gitURL = () => "https://bitbucket.org/somebody/repo.git";
      assert.equal(repositoryFile.repoWebURL(), "https://bitbucket.org/somebody/repo");

      repositoryFile.gitURL = () => "https://bitbucket.org/somebody/repo";
      assert.equal(repositoryFile.repoWebURL(), "https://bitbucket.org/somebody/repo");

      repositoryFile.gitURL = () => "git@bitbucket.org:somebody/repo.git";
      assert.equal(repositoryFile.repoWebURL(), "https://bitbucket.org/somebody/repo");

      repositoryFile.gitURL = () => "git@bitbucket.org:somebody/repo";
      assert.equal(repositoryFile.repoWebURL(), "https://bitbucket.org/somebody/repo");
    });

    it("returns the GitLab URL for a GitLab remote", () => {
      repositoryFile.gitURL = () => "git@gitlab.com:foo/bar.git";
      assert.equal(repositoryFile.repoWebURL(), "https://gitlab.com/foo/bar");
    });

    it("removes leading and trailing slashes", () => {
      repositoryFile.gitURL = () => "https://github.com/foo/bar/";
      assert.equal(repositoryFile.repoWebURL(), "https://github.com/foo/bar");

      repositoryFile.gitURL = () => "https://github.com/foo/bar//////";
      assert.equal(repositoryFile.repoWebURL(), "https://github.com/foo/bar");

      repositoryFile.gitURL = () => "git@github.com:/foo/bar.git";
      assert.equal(repositoryFile.repoWebURL(), "https://github.com/foo/bar");
    });
  });

  describe("when determining whether a repository is a Gist repository or not", () => {
    it("does not throw when the repository URL is a Bitbucket URL (regression)", () => {
      repositoryFile.gitURL = () => "https://bitbucket.org/somebody/repo.git";
      assert.equal(repositoryFile.isGistURL(), false);
    });
  });

  describe("provider URL schemes", () => {
    const bases = {
      github: "https://github.com/owner/repo",
      gitlab: "https://gitlab.com/owner/repo",
      bitbucket: "https://bitbucket.org/owner/repo",
    };

    function repoFileFor(providerKey) {
      const file = new RepositoryFile();
      file.type = "repo";
      file.providerKey = providerKey;
      file.repoWebURL = () => bases[providerKey];
      file.repoRelativePath = () => "some-dir/some-file.md";
      file.remoteBranchName = () => "main";
      file.branchName = () => "feature";
      file.sha = () => "abc123";
      return file;
    }

    const expected = {
      github: {
        blob: "https://github.com/owner/repo/blob/main/some-dir/some-file.md",
        blame: "https://github.com/owner/repo/blame/main/some-dir/some-file.md",
        history: "https://github.com/owner/repo/commits/main/some-dir/some-file.md",
        issues: "https://github.com/owner/repo/issues",
        pulls: "https://github.com/owner/repo/pulls",
        compare: "https://github.com/owner/repo/compare/feature",
        lineMulti: "#L1-L2",
        lineSingle: "#L3",
      },
      gitlab: {
        blob: "https://gitlab.com/owner/repo/-/blob/main/some-dir/some-file.md",
        blame: "https://gitlab.com/owner/repo/-/blame/main/some-dir/some-file.md",
        history: "https://gitlab.com/owner/repo/-/commits/main/some-dir/some-file.md",
        issues: "https://gitlab.com/owner/repo/-/issues",
        pulls: "https://gitlab.com/owner/repo/-/merge_requests",
        compare:
          "https://gitlab.com/owner/repo/-/merge_requests/new?merge_request[source_branch]=feature",
        lineMulti: "#L1-2",
        lineSingle: "#L3",
      },
      bitbucket: {
        blob: "https://bitbucket.org/owner/repo/src/main/some-dir/some-file.md",
        blame: "https://bitbucket.org/owner/repo/annotate/main/some-dir/some-file.md",
        history: "https://bitbucket.org/owner/repo/history-node/main/some-dir/some-file.md",
        issues: "https://bitbucket.org/owner/repo/issues",
        pulls: "https://bitbucket.org/owner/repo/pull-requests",
        compare: "https://bitbucket.org/owner/repo/pull-requests/new?source=feature",
        lineMulti: "#lines-1:2",
        lineSingle: "#lines-3",
      },
    };

    for (const providerKey of ["github", "gitlab", "bitbucket"]) {
      describe(`for a ${providerKey} remote`, () => {
        let file;
        const want = expected[providerKey];

        beforeEach(() => {
          file = repoFileFor(providerKey);
          lumine.config.set("open-repository.includeLineNumbersInUrls", true);
        });

        it("builds the blob, blame and history URLs", () => {
          assert.equal(file.blobURL(), want.blob);
          assert.equal(file.blameURL(), want.blame);
          assert.equal(file.historyURL(), want.history);
        });

        it("builds the issues, pull-request and compare URLs", () => {
          assert.equal(file.issuesURL(), want.issues);
          assert.equal(file.pullRequestsURL(), want.pulls);
          assert.equal(file.branchCompareURL(), want.compare);
        });

        it("builds the correct line-range suffix", () => {
          assert.equal(
            file.getLineRangeSuffix([
              [0, 0],
              [1, 1],
            ]),
            want.lineMulti,
          );
          assert.equal(
            file.getLineRangeSuffix([
              [2, 1],
              [2, 1],
            ]),
            want.lineSingle,
          );
        });
      });
    }
  });

  describe("detectProvider", () => {
    function repoFileWithConfig(configValues = {}) {
      const file = new RepositoryFile();
      file.configCache = configValues;
      return file;
    }

    it("detects GitLab and Bitbucket from the host and defaults to GitHub", () => {
      const file = repoFileWithConfig();
      assert.equal(file.detectProvider("https://gitlab.com/foo/bar"), "gitlab");
      assert.equal(file.detectProvider("https://gitlab.example.com/foo/bar"), "gitlab");
      assert.equal(file.detectProvider("https://bitbucket.org/foo/bar"), "bitbucket");
      assert.equal(file.detectProvider("https://github.com/foo/bar"), "github");
      assert.equal(file.detectProvider("https://git.enterprize.me/foo/bar"), "github");
    });

    it("lets an explicit git config override the detected provider", () => {
      const file = repoFileWithConfig({ "lumine.open-repository.provider": "gitlab" });
      assert.equal(file.detectProvider("https://git.enterprize.me/foo/bar"), "gitlab");
    });

    it("ignores an unknown git config override", () => {
      const file = repoFileWithConfig({ "lumine.open-repository.provider": "nope" });
      assert.equal(file.detectProvider("https://bitbucket.org/foo/bar"), "bitbucket");
    });
  });

  it("activates when a command is triggered", async () => {
    const activationPromise = lumine.packages.activatePackage("open-repository");

    await lumine.workspace.open();
    // The workspace, not the pane: the commands are registered there so the
    // application menu can reach them; the package registers them eagerly in
    // JavaScript.
    lumine.commands.dispatch(lumine.workspace.getElement(), "open-repository:file");
    await activationPromise;
  });
});

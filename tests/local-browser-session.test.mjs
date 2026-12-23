import test from "node:test";
import assert from "node:assert/strict";
import { LocalToolsServer } from "../desktop/services/local-tools-server.mjs";

test("paired tabs can read and process only their own file grants and jobs", async t => {
  const source = { sourceId: "chosen-source", name: "Selected", fileCount: 1 };
  const server = new LocalToolsServer({
    port: 0,
    assets: {
      async invoke(method) {
        if (method === "grant_sources" || method === "list_sources") return { sources: [source] };
        return { jobId: "own-job" };
      },
      async readBrowserFile(sourceId, relativePath) {
        assert.equal(sourceId, source.sourceId);
        assert.equal(relativePath, "test.png");
        return Buffer.from([1, 2, 3]);
      },
    },
  });
  t.after(() => server.dispose());
  await server.setEnabled("web", true);
  const origin = new URL(server.status().webUrl).origin;
  const post = (route, body, cookie = "") => fetch(origin + route, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin, Cookie: cookie },
    body: JSON.stringify(body),
  });
  async function pair() {
    const ticket = new URL(server.browserLink()).hash.slice(8);
    const res = await post("/api/pair", { ticket });
    assert.equal(res.status, 200);
    return res.headers.get("set-cookie").split(";")[0];
  }
  const first = await pair();
  const second = await pair();
  const invoke = (cookie, method, args) => post("/api/assets", { method, args }, cookie);
  await invoke(first, "grant_sources", { kind: "files" });
  assert.deepEqual(await (await invoke(second, "list_sources", {})).json(), { result: { sources: [] } });
  assert.equal((await invoke(second, "list_sources", { sourceId: source.sourceId })).status, 403);
  assert.equal((await invoke(second, "start_naming", { sourceId: source.sourceId })).status, 403);
  assert.equal((await invoke(first, "start_naming", { sourceId: source.sourceId })).status, 200);
  assert.equal((await invoke(second, "get_asset_job", { jobId: "own-job" })).status, 403);
  assert.equal((await invoke(first, "get_asset_job", { jobId: "own-job" })).status, 200);
  const file = origin + "/api/assets/file?sourceId=chosen-source&relativePath=test.png";
  assert.equal((await fetch(file)).status, 401);
  assert.equal((await fetch(file, { headers: { Cookie: second } })).status, 403);
  const read = await fetch(file, { headers: { Cookie: first } });
  assert.equal(read.headers.get("content-disposition"), "attachment");
  assert.deepEqual([...new Uint8Array(await read.arrayBuffer())], [1, 2, 3]);
});

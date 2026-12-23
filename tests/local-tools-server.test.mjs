import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { LocalToolsServer } from "../desktop/services/local-tools-server.mjs";

async function fixture(t, port = 0) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ngr-local-tools-"));
  await fs.writeFile(path.join(root, "index.html"), "<title>Local tools</title>");
  const server = new LocalToolsServer({
    port,
    webRoot: root,
    assets: {
      tools: [{
        name: "start_slice_check",
        description: "Check slices",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        run: async () => ({ state: "queued" }),
      }],
      invoke: async method => ({ method }),
    },
    getFinder: async () => null,
  });
  t.after(async () => {
    await server.dispose();
    await fs.rm(root, { recursive: true, force: true });
  });
  return server;
}

test("a second desktop can start MCP on loopback while the preferred port is occupied", async t => {
  const first = await fixture(t);
  await first.setEnabled("mcp", true);
  const firstUrl = new URL(first.status().mcpUrl);
  const second = await fixture(t, Number(firstUrl.port));
  const secondUrl = new URL((await second.setEnabled("mcp", true)).mcpUrl);
  assert.equal(secondUrl.hostname, "127.0.0.1");
  assert.notEqual(secondUrl.port, firstUrl.port);
  assert.ok((await second.mcpGuide()).includes(secondUrl.href));
  assert.equal((await fetch(secondUrl)).status, 401);
  assert.notEqual(second.sessionCookieName(), first.sessionCookieName());
});

test("an occupied saved port updates the copied URL and replaces that port's token", async t => {
  const blocker = await fixture(t);
  await blocker.setEnabled("web", true);
  const oldUrl = new URL(blocker.status().mcpUrl);
  const oldToken = "a".repeat(43);
  let saved = { enabled: true, token: oldToken, port: Number(oldUrl.port) };
  const server = new LocalToolsServer({ mcpSettingsStore: {
    get: async () => saved,
    set: async settings => { saved = settings; },
  } });
  t.after(() => server.dispose());
  await server.restoreMcpSettings();
  const { mcpUrl, addressChanged } = server.status();
  assert.equal(addressChanged, true);
  assert.notEqual(mcpUrl, oldUrl.href);
  assert.equal(saved.port, Number(new URL(mcpUrl).port));
  assert.notEqual(saved.token, oldToken);
  assert.equal(JSON.parse(server.mcpConfig()).mcpServers["ngr-assetpilot"].url, mcpUrl);
  const rejected = await fetch(mcpUrl, { headers: { Authorization: "Bearer " + oldToken } });
  assert.equal(rejected.status, 401);
});

test("browser uses single-use pairing, same-origin POST, and revocable sessions", async t => {
  const server = await fixture(t);
  assert.equal(server.status().webEnabled, false);
  await server.setEnabled("web", true);
  const open = new URL(server.browserLink());
  const ticket = new URLSearchParams(open.hash.slice(1)).get("ticket");
  const post = (url, body, headers = {}) => fetch(new URL(url, open.origin), {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: open.origin, ...headers },
    body: JSON.stringify(body),
  });
  assert.equal((await fetch(open.origin)).status, 200);
  assert.equal((await post("/api/assets", { method: "list_sources" })).status, 401);
  const pair = await post("/api/pair", { ticket });
  assert.equal(pair.status, 200);
  const cookie = pair.headers.get("Set-Cookie").split(";")[0];
  assert.match(pair.headers.get("Set-Cookie"), /HttpOnly; SameSite=Strict/);
  assert.equal((await post("/api/pair", { ticket })).status, 401);
  assert.equal((await post("/api/assets", {}, { Cookie: cookie, Origin: "http://other.test" })).status, 403);
  assert.deepEqual(await (await post("/api/assets", { method: "list_sources" }, { Cookie: cookie })).json(),
    { result: { method: "list_sources" } });
  await server.setEnabled("mcp", true);
  await server.setEnabled("web", false);
  assert.equal((await post("/api/assets", { method: "list_sources" }, { Cookie: cookie })).status, 404);
  assert.equal(server.status().mcpEnabled, true);
});

test("standard MCP client lists and calls authenticated tools and old tokens are rejected", async t => {
  const server = await fixture(t);
  await server.setEnabled("mcp", true);
  const url = new URL(server.status().mcpUrl);
  const token = server.getToken();
  const connect = async bearer => {
    const client = new Client({ name: "ngr-smoke", version: "1" });
    try {
      await client.connect(new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { Authorization: `Bearer ${bearer}` } },
      }));
      return client;
    } catch (error) {
      await client.close();
      throw error;
    }
  };
  await assert.rejects(connect("bad"));
  const client = await connect(token);
  try {
    const [tool] = (await client.listTools()).tools;
    assert.equal(tool.name, "start_slice_check");
    const guide = await server.mcpGuide();
    assert.ok(guide.includes(url.href));
    assert.ok(guide.includes(tool.name));
    assert.ok(guide.includes(JSON.stringify(tool.inputSchema)));
    assert.ok(!guide.includes(token));
    assert.ok(!guide.includes("finder_search"));
    assert.deepEqual((await client.callTool({ name: "start_slice_check", arguments: {} })).structuredContent,
      { state: "queued" });
    assert.equal((await client.callTool({ name: "start_slice_check", arguments: { unknown: true } })).isError, true);
  } finally {
    await client.close();
  }
  await server.rotateToken();
  await assert.rejects(connect(token));
});


test("restores the MCP URL, token, and switch while leaving browser startup independent", async t => {
  let saved = {};
  const mcpSettingsStore = {
    get: async () => saved,
    set: async settings => { saved = settings; },
  };
  const server = new LocalToolsServer({ port: 0, mcpSettingsStore });
  t.after(() => server.dispose());
  await server.restoreMcpSettings();
  const before = server.status();
  const token = server.getToken();
  assert.deepEqual(saved, { enabled: true, token, port: Number(new URL(before.mcpUrl).port) });
  assert.ok(!server.mcpConfig().includes(token));
  await server.dispose();

  const after = new LocalToolsServer({ mcpSettingsStore });
  t.after(() => after.dispose());
  await after.restoreMcpSettings();
  assert.deepEqual(after.status(), before);
  assert.equal(after.getToken(), token);
  await after.setEnabled("web", true);
  const link = after.browserLink();
  await after.setEnabled("mcp", false);
  assert.equal(after.status().webEnabled, true);
  assert.equal(new URL(link).origin, new URL(after.browserLink()).origin);
  assert.equal((await fetch(before.mcpUrl, { headers: { Authorization: "Bearer " + token } })).status, 404);
  await after.dispose();

  const disabled = new LocalToolsServer({ mcpSettingsStore });
  t.after(() => disabled.dispose());
  await disabled.restoreMcpSettings();
  assert.deepEqual(disabled.status(), { ...before, mcpEnabled: false });
  await disabled.setEnabled("mcp", true);
  assert.equal(disabled.getToken(), token);
  await disabled.rotateToken();
  assert.notEqual(saved.token, token);
  assert.equal(disabled.getToken(), saved.token);
});

test("rejected settings writes keep the prior MCP switch and token", async t => {
  let failWrite = false;
  const mcpSettingsStore = {
    get: async () => ({}),
    set: async () => { if (failWrite) throw Error("unavailable"); },
  };
  const server = new LocalToolsServer({ port: 0, mcpSettingsStore });
  t.after(() => server.dispose());
  await server.restoreMcpSettings();
  const token = server.getToken();
  failWrite = true;
  await assert.rejects(server.rotateToken(), /unavailable/);
  await assert.rejects(server.setEnabled("mcp", false), /unavailable/);
  assert.equal(server.status().mcpEnabled, true);
  assert.equal(server.getToken(), token);
});

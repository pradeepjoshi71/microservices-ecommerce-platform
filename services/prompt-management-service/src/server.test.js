import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./server.js";
import { issueJwt } from "@msep/shared";
import { config } from "./config.js";

// ─── In-Memory Mock Database ──────────────────────────────────────────────────
function makeMockDb(initialTemplates = [], initialVersions = []) {
  const templates = JSON.parse(JSON.stringify(initialTemplates));
  const versions = JSON.parse(JSON.stringify(initialVersions));

  return {
    _templates: templates,
    _versions: versions,
    async query(q, params = []) {
      const sql = q.trim().replace(/\s+/g, " ");

      // SELECT id FROM prompt_templates WHERE tenant_id = $1 AND name = $2
      if (sql.startsWith("SELECT id FROM prompt_templates WHERE tenant_id = $1 AND name = $2")) {
        const rows = templates.filter(t => t.tenant_id === params[0] && t.name === params[1]);
        return { rows, rowCount: rows.length };
      }

      // SELECT * FROM prompt_templates WHERE tenant_id = $1 AND name = $2
      if (sql.startsWith("SELECT * FROM prompt_templates WHERE tenant_id = $1 AND name = $2")) {
        const rows = templates.filter(t => t.tenant_id === params[0] && t.name === params[1]);
        return { rows, rowCount: rows.length };
      }

      // INSERT INTO prompt_templates
      if (sql.startsWith("INSERT INTO prompt_templates")) {
        const tenantId = params[0];
        const name = params[1];
        const description = params[2];
        const newTemplate = {
          id: `tmpl-${templates.length + 1}`,
          tenant_id: tenantId,
          name,
          description: description || null,
          active_version_id: null,
          version: 1,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        };
        templates.push(newTemplate);
        return { rows: [newTemplate], rowCount: 1 };
      }

      // INSERT INTO prompt_versions
      if (sql.startsWith("INSERT INTO prompt_versions")) {
        const tenantId = params[0];
        const templateId = params[1];

        let versionNumber, content, inputVarsStr, metadataStr, is_active, created_by;

        if (sql.includes("VALUES ($1, $2, 1,")) {
          // Version 1 auto insertion
          versionNumber = 1;
          content = params[2];
          inputVarsStr = params[3];
          metadataStr = params[4];
          is_active = true;
          created_by = params[5];
        } else {
          // Explicit version insertion
          versionNumber = params[2];
          content = params[3];
          inputVarsStr = params[4];
          metadataStr = params[5];
          is_active = false;
          created_by = params[6];
        }

        const newVersion = {
          id: `ver-${versions.length + 1}`,
          tenant_id: tenantId,
          template_id: templateId,
          version_number: versionNumber,
          content,
          input_variables: typeof inputVarsStr === "string" ? JSON.parse(inputVarsStr) : inputVarsStr,
          metadata: typeof metadataStr === "string" ? JSON.parse(metadataStr) : metadataStr,
          is_active,
          created_by,
          created_at: new Date().toISOString()
        };
        versions.push(newVersion);
        return { rows: [newVersion], rowCount: 1 };
      }

      // UPDATE prompt_templates SET active_version_id = $1 WHERE id = $2 AND tenant_id = $3
      if (sql.startsWith("UPDATE prompt_templates SET active_version_id = $1 WHERE id = $2 AND tenant_id = $3")) {
        const tmpl = templates.find(t => t.id === params[1] && t.tenant_id === params[2]);
        if (tmpl) {
          tmpl.active_version_id = params[0];
          return { rows: [tmpl], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      // SELECT COUNT(*) as total FROM prompt_templates WHERE tenant_id = $1 ...
      if (sql.startsWith("SELECT COUNT(*) as total FROM prompt_templates")) {
        let matched = templates.filter(t => t.tenant_id === params[0]);
        if (params[1]) {
          const searchStr = params[1].replace(/%/g, "").toLowerCase();
          matched = matched.filter(t => t.name.toLowerCase().includes(searchStr) || (t.description && t.description.toLowerCase().includes(searchStr)));
        }
        return { rows: [{ total: matched.length.toString() }], rowCount: 1 };
      }

      // SELECT * FROM prompt_templates WHERE tenant_id = $1 ...
      if (sql.startsWith("SELECT * FROM prompt_templates WHERE tenant_id = $1")) {
        let matched = templates.filter(t => t.tenant_id === params[0]);
        if (params.length >= 3 && typeof params[1] === "string" && params[1].startsWith("%")) {
          const searchStr = params[1].replace(/%/g, "").toLowerCase();
          matched = matched.filter(t => t.name.toLowerCase().includes(searchStr) || (t.description && t.description.toLowerCase().includes(searchStr)));
        }
        return { rows: matched, rowCount: matched.length };
      }

      // SELECT * FROM prompt_templates WHERE id = $1 AND tenant_id = $2
      if (sql.startsWith("SELECT * FROM prompt_templates WHERE id = $1 AND tenant_id = $2")) {
        const tmpl = templates.find(t => t.id === params[0] && t.tenant_id === params[1]);
        return tmpl ? { rows: [tmpl], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      // SELECT active_version_id FROM prompt_templates WHERE id = $1 AND tenant_id = $2
      if (sql.startsWith("SELECT active_version_id FROM prompt_templates WHERE id = $1 AND tenant_id = $2")) {
        const tmpl = templates.find(t => t.id === params[0] && t.tenant_id === params[1]);
        return tmpl ? { rows: [{ active_version_id: tmpl.active_version_id }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      // UPDATE prompt_templates SET name = $1, description = $2, version = version + 1...
      if (sql.startsWith("UPDATE prompt_templates SET name = $1, description = $2, version = version + 1")) {
        const name = params[0];
        const description = params[1];
        const id = params[2];
        const tenantId = params[3];
        const expectedVersion = params[4];

        const tmpl = templates.find(t => t.id === id && t.tenant_id === tenantId);
        if (tmpl && tmpl.version === expectedVersion) {
          tmpl.name = name;
          tmpl.description = description;
          tmpl.version += 1;
          tmpl.updated_at = new Date().toISOString();
          return { rows: [tmpl], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      // DELETE FROM prompt_templates WHERE id = $1 AND tenant_id = $2
      if (sql.startsWith("DELETE FROM prompt_templates WHERE id = $1 AND tenant_id = $2")) {
        const idx = templates.findIndex(t => t.id === params[0] && t.tenant_id === params[1]);
        if (idx !== -1) {
          const removed = templates.splice(idx, 1);
          return { rows: removed, rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      // SELECT * FROM prompt_versions WHERE id = $1 AND tenant_id = $2
      if (sql.startsWith("SELECT * FROM prompt_versions WHERE id = $1 AND tenant_id = $2")) {
        const ver = versions.find(v => v.id === params[0] && v.tenant_id === params[1]);
        return ver ? { rows: [ver], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      // SELECT id FROM prompt_templates WHERE id = $1 AND tenant_id = $2
      if (sql.startsWith("SELECT id FROM prompt_templates WHERE id = $1 AND tenant_id = $2")) {
        const tmpl = templates.find(t => t.id === params[0] && t.tenant_id === params[1]);
        return tmpl ? { rows: [{ id: tmpl.id }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      // SELECT COALESCE(MAX(version_number), 0) as max_ver FROM prompt_versions WHERE template_id = $1 AND tenant_id = $2
      if (sql.startsWith("SELECT COALESCE(MAX(version_number), 0) as max_ver FROM prompt_versions")) {
        const matched = versions.filter(v => v.template_id === params[0] && v.tenant_id === params[1]);
        const maxVer = matched.reduce((max, v) => Math.max(max, v.version_number), 0);
        return { rows: [{ max_ver: maxVer }], rowCount: 1 };
      }

      // SELECT * FROM prompt_versions WHERE template_id = $1 AND tenant_id = $2 ORDER BY version_number DESC
      if (sql.startsWith("SELECT * FROM prompt_versions WHERE template_id = $1 AND tenant_id = $2")) {
        const matched = versions
          .filter(v => v.template_id === params[0] && v.tenant_id === params[1])
          .sort((a, b) => b.version_number - a.version_number);
        return { rows: matched, rowCount: matched.length };
      }

      // SELECT * FROM prompt_versions WHERE id = $1 AND template_id = $2 AND tenant_id = $3
      if (sql.startsWith("SELECT * FROM prompt_versions WHERE id = $1 AND template_id = $2 AND tenant_id = $3")) {
        const ver = versions.find(v => v.id === params[0] && v.template_id === params[1] && v.tenant_id === params[2]);
        return ver ? { rows: [ver], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      // UPDATE prompt_versions SET is_active = false WHERE template_id = $1 AND tenant_id = $2
      if (sql.startsWith("UPDATE prompt_versions SET is_active = false WHERE template_id = $1 AND tenant_id = $2")) {
        versions.forEach(v => {
          if (v.template_id === params[0] && v.tenant_id === params[1]) {
            v.is_active = false;
          }
        });
        return { rows: [], rowCount: 1 };
      }

      // UPDATE prompt_versions SET is_active = true WHERE id = $1 AND tenant_id = $2
      if (sql.startsWith("UPDATE prompt_versions SET is_active = true WHERE id = $1 AND tenant_id = $2")) {
        const ver = versions.find(v => v.id === params[0] && v.tenant_id === params[1]);
        if (ver) {
          ver.is_active = true;
          return { rows: [ver], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      // UPDATE prompt_templates SET active_version_id = $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3
      if (sql.startsWith("UPDATE prompt_templates SET active_version_id = $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3")) {
        const tmpl = templates.find(t => t.id === params[1] && t.tenant_id === params[2]);
        if (tmpl) {
          tmpl.active_version_id = params[0];
          return { rows: [tmpl], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      // UPDATE prompt_versions SET is_active = false WHERE id = $1 AND tenant_id = $2 RETURNING *
      if (sql.startsWith("UPDATE prompt_versions SET is_active = false WHERE id = $1 AND tenant_id = $2")) {
        const ver = versions.find(v => v.id === params[0] && v.tenant_id === params[1]);
        if (ver) {
          ver.is_active = false;
          return { rows: [ver], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      // UPDATE prompt_templates SET active_version_id = NULL, updated_at = NOW() WHERE id = $1 AND tenant_id = $2
      if (sql.startsWith("UPDATE prompt_templates SET active_version_id = NULL, updated_at = NOW() WHERE id = $1 AND tenant_id = $2")) {
        const tmpl = templates.find(t => t.id === params[0] && t.tenant_id === params[1]);
        if (tmpl) {
          tmpl.active_version_id = null;
          return { rows: [tmpl], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      return { rows: [], rowCount: 0 };
    }
  };
}

// Helper to make test HTTP request
async function makeRequest(app, method, url, { body, headers } = {}) {
  const req = new Request(`http://localhost${url}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...headers
    },
    body: body ? JSON.stringify(body) : undefined
  });

  // Handle express server simulation via mock req/res wrapper
  return new Promise((resolve) => {
    const reqMock = {
      method,
      url,
      headers: {
        "content-type": "application/json",
        ...Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), v]))
      },
      query: {},
      params: {},
      body
    };

    // Extract query string if any
    if (url.includes("?")) {
      const queryString = url.split("?")[1];
      reqMock.url = url.split("?")[0];
      const searchParams = new URLSearchParams(queryString);
      for (const [k, v] of searchParams.entries()) {
        reqMock.query[k] = v;
      }
    }

    const headersMap = {};
    const resMock = {
      statusCode: 200,
      headers: headersMap,
      setHeader(name, val) {
        headersMap[name.toLowerCase()] = val;
      },
      getHeader(name) {
        return headersMap[name.toLowerCase()];
      },
      removeHeader(name) {
        delete headersMap[name.toLowerCase()];
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(data) {
        resolve({ status: this.statusCode, headers: headersMap, body: data });
      },
      send(data) {
        resolve({ status: this.statusCode, headers: headersMap, body: data });
      },
      end(data) {
        resolve({ status: this.statusCode, headers: headersMap, body: data });
      }
    };

    app(reqMock, resMock, (err) => {
      if (err) {
        resolve({ status: 500, body: { error: { message: err.message } } });
      }
    });
  });
}

const adminToken = issueJwt({ sub: "user-admin-1", email: "admin@example.com", role: "admin", tenant_id: "tenant-1" }, config.jwtSecret);
const editorToken = issueJwt({ sub: "user-editor-1", email: "editor@example.com", role: "editor", tenant_id: "tenant-1" }, config.jwtSecret);
const viewerToken = issueJwt({ sub: "user-viewer-1", email: "viewer@example.com", role: "viewer", tenant_id: "tenant-1" }, config.jwtSecret);
const tenant2AdminToken = issueJwt({ sub: "user-tenant2-1", email: "t2@example.com", role: "admin", tenant_id: "tenant-2" }, config.jwtSecret);

// ─── Tests ───────────────────────────────────────────────────────────────────

test("Prompt Service — Creates template with auto-extracted input variables and version 1", async () => {
  const db = makeMockDb();
  const app = createApp(db);

  const res = await makeRequest(app, "POST", "/api/v1/prompts", {
    headers: {
      authorization: `Bearer ${adminToken}`,
      "x-tenant-id": "tenant-1"
    },
    body: {
      name: "welcome_email",
      description: "Welcome email template for new user",
      content: "Hello {{user_name}}, welcome to {{company_name}}!",
      metadata: { category: "onboarding" }
    }
  });

  assert.equal(res.status, 201);
  assert.equal(res.body.name, "welcome_email");
  assert.equal(res.body.version, 1);
  assert.ok(res.body.active_version);
  assert.equal(res.body.active_version.version_number, 1);
  assert.deepEqual(res.body.active_version.input_variables, ["user_name", "company_name"]);
});

test("Prompt Service — Validation error on missing name", async () => {
  const db = makeMockDb();
  const app = createApp(db);

  const res = await makeRequest(app, "POST", "/api/v1/prompts", {
    headers: {
      authorization: `Bearer ${adminToken}`,
      "x-tenant-id": "tenant-1"
    },
    body: {
      description: "Missing name prompt"
    }
  });

  assert.equal(res.status, 400);
  assert.equal(res.body.error.message, "Validation Error");
});

test("Prompt Service — RBAC blocks viewer role from creating prompt templates", async () => {
  const db = makeMockDb();
  const app = createApp(db);

  const res = await makeRequest(app, "POST", "/api/v1/prompts", {
    headers: {
      authorization: `Bearer ${viewerToken}`,
      "x-tenant-id": "tenant-1"
    },
    body: {
      name: "test_prompt",
      content: "Hello"
    }
  });

  assert.equal(res.status, 403);
  assert.match(res.body.error.message, /not authorized/);
});

test("Prompt Service — Optimistic locking: updates template when version matches", async () => {
  const db = makeMockDb([
    { id: "tmpl-1", tenant_id: "tenant-1", name: "order_confirm", description: "Old desc", active_version_id: null, version: 1 }
  ]);
  const app = createApp(db);

  const res = await makeRequest(app, "PUT", "/api/v1/prompts/tmpl-1", {
    headers: {
      authorization: `Bearer ${editorToken}`,
      "x-tenant-id": "tenant-1"
    },
    body: {
      name: "order_confirm_v2",
      description: "New desc",
      version: 1
    }
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.name, "order_confirm_v2");
  assert.equal(res.body.description, "New desc");
  assert.equal(res.body.version, 2);
});

test("Prompt Service — Optimistic locking: returns 409 Conflict when version is outdated", async () => {
  const db = makeMockDb([
    { id: "tmpl-1", tenant_id: "tenant-1", name: "order_confirm", description: "Old desc", active_version_id: null, version: 2 }
  ]);
  const app = createApp(db);

  const res = await makeRequest(app, "PUT", "/api/v1/prompts/tmpl-1", {
    headers: {
      authorization: `Bearer ${editorToken}`,
      "x-tenant-id": "tenant-1"
    },
    body: {
      name: "order_confirm_v2",
      version: 1 // Outdated version!
    }
  });

  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, "VERSION_CONFLICT");
});

test("Prompt Service — Versioning: adds new version and manages activation", async () => {
  const db = makeMockDb(
    [{ id: "tmpl-1", tenant_id: "tenant-1", name: "prompt_a", active_version_id: "ver-1", version: 1 }],
    [{ id: "ver-1", tenant_id: "tenant-1", template_id: "tmpl-1", version_number: 1, content: "v1", is_active: true }]
  );
  const app = createApp(db);

  // 1. Create Version 2
  const createVerRes = await makeRequest(app, "POST", "/api/v1/prompts/tmpl-1/versions", {
    headers: {
      authorization: `Bearer ${adminToken}`,
      "x-tenant-id": "tenant-1"
    },
    body: {
      content: "Hello {{customer}}, version 2 content!"
    }
  });

  assert.equal(createVerRes.status, 201);
  assert.equal(createVerRes.body.version_number, 2);
  assert.equal(createVerRes.body.is_active, false);
  assert.deepEqual(createVerRes.body.input_variables, ["customer"]);

  const version2Id = createVerRes.body.id;

  // 2. Activate Version 2
  const activateRes = await makeRequest(app, "POST", `/api/v1/prompts/tmpl-1/versions/${version2Id}/activate`, {
    headers: {
      authorization: `Bearer ${adminToken}`,
      "x-tenant-id": "tenant-1"
    }
  });

  assert.equal(activateRes.status, 200);
  assert.equal(activateRes.body.version.is_active, true);
  assert.equal(db._templates[0].active_version_id, version2Id);

  // 3. Get Active Version
  const activeRes = await makeRequest(app, "GET", "/api/v1/prompts/tmpl-1/active", {
    headers: {
      authorization: `Bearer ${viewerToken}`,
      "x-tenant-id": "tenant-1"
    }
  });

  assert.equal(activeRes.status, 200);
  assert.equal(activeRes.body.id, version2Id);
  assert.equal(activeRes.body.version_number, 2);

  // 4. Deactivate Version 2
  const deactivateRes = await makeRequest(app, "POST", `/api/v1/prompts/tmpl-1/versions/${version2Id}/deactivate`, {
    headers: {
      authorization: `Bearer ${adminToken}`,
      "x-tenant-id": "tenant-1"
    }
  });

  assert.equal(deactivateRes.status, 200);
  assert.equal(db._templates[0].active_version_id, null);
});

test("Prompt Service — Tenant Isolation: prevents Tenant 2 from accessing Tenant 1 template", async () => {
  const db = makeMockDb([
    { id: "tmpl-t1", tenant_id: "tenant-1", name: "t1_secret_prompt", active_version_id: null, version: 1 }
  ]);
  const app = createApp(db);

  // Tenant 2 tries to GET tenant 1 template
  const getRes = await makeRequest(app, "GET", "/api/v1/prompts/tmpl-t1", {
    headers: {
      authorization: `Bearer ${tenant2AdminToken}`,
      "x-tenant-id": "tenant-2"
    }
  });
  assert.equal(getRes.status, 404);

  // Tenant 2 tries to DELETE tenant 1 template
  const delRes = await makeRequest(app, "DELETE", "/api/v1/prompts/tmpl-t1", {
    headers: {
      authorization: `Bearer ${tenant2AdminToken}`,
      "x-tenant-id": "tenant-2"
    }
  });
  assert.equal(delRes.status, 404);
});

test("Prompt Service — Resolution API: resolves active version by template key", async () => {
  const db = makeMockDb(
    [{ id: "tmpl-search", tenant_id: "tenant-1", name: "search_assistant", active_version_id: "ver-100", version: 1 }],
    [{ id: "ver-100", tenant_id: "tenant-1", template_id: "tmpl-search", version_number: 1, content: "Search for {{query}}", input_variables: ["query"], is_active: true }]
  );
  const app = createApp(db);

  // 1. Resolve active version via /api/v1/prompts/resolve/:key
  const res1 = await makeRequest(app, "GET", "/api/v1/prompts/resolve/search_assistant", {
    headers: {
      authorization: `Bearer ${viewerToken}`,
      "x-tenant-id": "tenant-1"
    }
  });

  assert.equal(res1.status, 200);
  assert.equal(res1.body.template.name, "search_assistant");
  assert.equal(res1.body.active_version.id, "ver-100");
  assert.equal(res1.body.active_version.content, "Search for {{query}}");

  // 2. Resolve active version via /api/v1/prompts/key/:key/active alias
  const res2 = await makeRequest(app, "GET", "/api/v1/prompts/key/search_assistant/active", {
    headers: {
      authorization: `Bearer ${viewerToken}`,
      "x-tenant-id": "tenant-1"
    }
  });

  assert.equal(res2.status, 200);
  assert.equal(res2.body.active_version.id, "ver-100");

  // 3. Return 404 for non-existent key
  const res3 = await makeRequest(app, "GET", "/api/v1/prompts/resolve/non_existent_key", {
    headers: {
      authorization: `Bearer ${viewerToken}`,
      "x-tenant-id": "tenant-1"
    }
  });

  assert.equal(res3.status, 404);
  assert.match(res3.body.error.message, /not found/);

  // 4. Enforce tenant isolation: Tenant 2 resolving Tenant 1's key gets 404
  const res4 = await makeRequest(app, "GET", "/api/v1/prompts/resolve/search_assistant", {
    headers: {
      authorization: `Bearer ${tenant2AdminToken}`,
      "x-tenant-id": "tenant-2"
    }
  });

  assert.equal(res4.status, 404);
});


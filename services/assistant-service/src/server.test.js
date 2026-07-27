import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./server.js";
import { config } from "./config.js";
import { retrieveGroundingProducts } from "./services/rag-retriever.js";
import { resolveActivePrompt, interpolatePrompt } from "./services/prompt-resolver.js";

// ─── In-Memory Mock Database ──────────────────────────────────────────────────
function makeMockDb(initialSessions = [], initialMessages = []) {
  const sessions = JSON.parse(JSON.stringify(initialSessions));
  const messages = JSON.parse(JSON.stringify(initialMessages));

  return {
    _sessions: sessions,
    _messages: messages,
    async query(q, params = []) {
      const sql = q.trim().replace(/\s+/g, " ");

      // INSERT INTO assistant_sessions
      if (sql.startsWith("INSERT INTO assistant_sessions")) {
        const tenantId = params[0];
        const userId = params[1];
        const title = params[2];
        const metadataStr = params[3];
        const newSession = {
          id: `sess-${sessions.length + 1}`,
          tenant_id: tenantId,
          user_id: userId,
          title: title || null,
          metadata: typeof metadataStr === "string" ? JSON.parse(metadataStr || "{}") : metadataStr || {},
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        };
        sessions.push(newSession);
        return { rows: [newSession], rowCount: 1 };
      }

      // SELECT * FROM assistant_sessions WHERE tenant_id = $1 ...
      if (sql.startsWith("SELECT * FROM assistant_sessions WHERE tenant_id = $1")) {
        let matched = sessions.filter(s => s.tenant_id === params[0]);
        if (params.length >= 2 && sql.includes("AND user_id = $2")) {
          matched = matched.filter(s => s.user_id === params[1]);
        }
        return { rows: matched, rowCount: matched.length };
      }

      // SELECT * FROM assistant_sessions WHERE id = $1 AND tenant_id = $2
      if (sql.startsWith("SELECT * FROM assistant_sessions WHERE id = $1 AND tenant_id = $2")) {
        const s = sessions.find(x => x.id === params[0] && x.tenant_id === params[1]);
        return s ? { rows: [s], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      // SELECT id FROM assistant_sessions WHERE id = $1 AND tenant_id = $2
      if (sql.startsWith("SELECT id FROM assistant_sessions WHERE id = $1 AND tenant_id = $2")) {
        const s = sessions.find(x => x.id === params[0] && x.tenant_id === params[1]);
        return s ? { rows: [{ id: s.id }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      // INSERT INTO assistant_messages
      if (sql.startsWith("INSERT INTO assistant_messages")) {
        const tenantId = params[0];
        const sessionId = params[1];
        const role = params[2];
        const content = params[3];
        const metadataStr = params[4];
        const newMsg = {
          id: `msg-${messages.length + 1}`,
          tenant_id: tenantId,
          session_id: sessionId,
          role,
          content,
          metadata: typeof metadataStr === "string" ? JSON.parse(metadataStr || "{}") : metadataStr || {},
          created_at: new Date().toISOString()
        };
        messages.push(newMsg);
        return { rows: [newMsg], rowCount: 1 };
      }

      // UPDATE assistant_sessions SET updated_at = NOW() WHERE id = $1 AND tenant_id = $2
      if (sql.startsWith("UPDATE assistant_sessions SET updated_at = NOW()")) {
        const s = sessions.find(x => x.id === params[0] && x.tenant_id === params[1]);
        if (s) {
          s.updated_at = new Date().toISOString();
          return { rows: [s], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      // SELECT * FROM assistant_messages WHERE session_id = $1 AND tenant_id = $2 ORDER BY created_at ASC
      if (sql.startsWith("SELECT * FROM assistant_messages WHERE session_id = $1 AND tenant_id = $2")) {
        const matched = messages
          .filter(m => m.session_id === params[0] && m.tenant_id === params[1])
          .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
        return { rows: matched, rowCount: matched.length };
      }

      // DELETE FROM assistant_sessions WHERE id = $1 AND tenant_id = $2
      if (sql.startsWith("DELETE FROM assistant_sessions WHERE id = $1 AND tenant_id = $2")) {
        const idx = sessions.findIndex(s => s.id === params[0] && s.tenant_id === params[1]);
        if (idx !== -1) {
          const removed = sessions.splice(idx, 1);
          for (let i = messages.length - 1; i >= 0; i--) {
            if (messages[i].session_id === params[0] && messages[i].tenant_id === params[1]) {
              messages.splice(i, 1);
            }
          }
          return { rows: removed, rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      return { rows: [], rowCount: 0 };
    }
  };
}

function makeRequest(app, method, url, { body, headers, query } = {}) {
  return new Promise((resolve) => {
    let fullUrl = url;
    const queryObj = { ...query };

    if (fullUrl.includes("?")) {
      const [path, queryString] = fullUrl.split("?");
      fullUrl = path;
      const searchParams = new URLSearchParams(queryString);
      for (const [k, v] of searchParams.entries()) {
        queryObj[k] = v;
      }
    }

    const headersMap = {};
    const reqMock = {
      method,
      url: fullUrl,
      originalUrl: fullUrl,
      headers: {
        "content-type": "application/json",
        ...Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), v]))
      },
      query: queryObj,
      params: {},
      body
    };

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

// ─── Tests ───────────────────────────────────────────────────────────────────

test("Assistant Service Scaffold — Public Health Check Endpoints", async () => {
  const db = makeMockDb();
  const app = createApp(db);

  const res = await makeRequest(app, "GET", "/health");
  assert.equal(res.status, 200);
  assert.equal(res.body.status, "UP");
  assert.equal(res.body.service, "assistant-service");
  assert.ok(res.body.timestamp);
});

test("Assistant Service Scaffold — Gateway-Only Access Enforcement", async () => {
  const db = makeMockDb();
  const app = createApp(db);

  const resDirect = await makeRequest(app, "GET", "/api/v1/assistant/status", {
    headers: { "x-tenant-id": "tenant-direct" }
  });
  assert.equal(resDirect.status, 403);

  const resGateway = await makeRequest(app, "GET", "/api/v1/assistant/status", {
    headers: {
      "x-tenant-id": "tenant-gateway",
      "x-internal-token": config.INTERNAL_SERVICE_TOKEN
    }
  });

  assert.equal(resGateway.status, 200);
  assert.equal(resGateway.body.tenantId, "tenant-gateway");
});

test("Assistant Service Sessions — Create, append messages, fetch history", async () => {
  const db = makeMockDb();
  const app = createApp(db);

  const createRes = await makeRequest(app, "POST", "/api/v1/assistant/sessions", {
    headers: {
      "x-tenant-id": "tenant-1",
      "x-internal-token": config.INTERNAL_SERVICE_TOKEN
    },
    body: {
      user_id: "usr-100",
      title: "Order Inquiry Session",
      metadata: { channel: "chat" }
    }
  });

  assert.equal(createRes.status, 201);
  assert.equal(createRes.body.user_id, "usr-100");

  const sessionId = createRes.body.id;

  const msg1Res = await makeRequest(app, "POST", `/api/v1/assistant/sessions/${sessionId}/messages`, {
    headers: {
      "x-tenant-id": "tenant-1",
      "x-internal-token": config.INTERNAL_SERVICE_TOKEN
    },
    body: {
      role: "user",
      content: "Where is my package #7712?"
    }
  });

  assert.equal(msg1Res.status, 201);

  const historyRes = await makeRequest(app, "GET", `/api/v1/assistant/sessions/${sessionId}`, {
    headers: {
      "x-tenant-id": "tenant-1",
      "x-internal-token": config.INTERNAL_SERVICE_TOKEN
    }
  });

  assert.equal(historyRes.status, 200);
  assert.equal(historyRes.body.messages.length, 1);
});

test("Assistant Service Sessions — Tenant Isolation", async () => {
  const db = makeMockDb([
    { id: "sess-t1", tenant_id: "tenant-1", user_id: "usr-1", title: "Secret Session" }
  ]);
  const app = createApp(db);

  const getRes = await makeRequest(app, "GET", "/api/v1/assistant/sessions/sess-t1", {
    headers: {
      "x-tenant-id": "tenant-2",
      "x-internal-token": config.INTERNAL_SERVICE_TOKEN
    }
  });
  assert.equal(getRes.status, 404);
});

test("RAG Retriever — retrieves relevant products via vector search & formats grounding context", async () => {
  const mockVectorSearch = (query, tenantId, limit) => {
    return [
      { productId: "prod-101", score: 0.92 },
      { productId: "prod-102", score: 0.84 }
    ];
  };

  const mockProductFetch = (id, tenantId) => {
    if (id === "prod-101") {
      return { id: "prod-101", name: "Noise Cancelling Headphones", description: "Over-ear wireless headphones with ANC", price: 199.99, category: "Audio", tenant_id: tenantId };
    }
    if (id === "prod-102") {
      return { id: "prod-102", name: "Wireless Earbuds", description: "In-ear bluetooth earbuds", price: 79.99, category: "Audio", tenant_id: tenantId };
    }
    return null;
  };

  const result = await retrieveGroundingProducts("best headphones for travel", "tenant-retail", {
    mockVectorSearch,
    mockProductFetch
  });

  assert.equal(result.query, "best headphones for travel");
  assert.equal(result.tenantId, "tenant-retail");
  assert.equal(result.products.length, 2);
  assert.equal(result.products[0].name, "Noise Cancelling Headphones");
  assert.equal(result.products[0].price, 199.99);
  assert.ok(result.groundingText.includes("Noise Cancelling Headphones"));
  assert.ok(result.groundingText.includes("Wireless Earbuds"));
});

test("Assistant Service API — POST /api/v1/assistant/retrieve retrieves grounded products for tenant", async () => {
  const db = makeMockDb();
  const app = createApp(db);

  app.locals.ragOptions = {
    mockVectorSearch: (query, tenantId) => [
      { productId: "prod-201", score: 0.88 }
    ],
    mockProductFetch: (id, tenantId) => ({
      id: "prod-201",
      name: "Ergonomic Mechanical Keyboard",
      description: "RGB mechanical gaming keyboard",
      price: 129.99,
      category: "Peripherals",
      tenant_id: tenantId
    })
  };

  const res = await makeRequest(app, "POST", "/api/v1/assistant/retrieve", {
    headers: {
      "x-tenant-id": "tenant-tech",
      "x-internal-token": config.INTERNAL_SERVICE_TOKEN
    },
    body: {
      query: "gaming keyboard"
    }
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.tenantId, "tenant-tech");
  assert.equal(res.body.products.length, 1);
  assert.equal(res.body.products[0].name, "Ergonomic Mechanical Keyboard");
  assert.ok(res.body.groundingText.includes("Ergonomic Mechanical Keyboard"));
});

// ─── Unit & Integration Tests: LLM Orchestration via Prompt Management (Task 4.5.4.4) 

test("Prompt Resolver — interpolates prompt template variables accurately", () => {
  const template = "Welcome to {{store_name}}! Products:\n{{grounding_context}}\nQuery: {{user_message}}";
  const interpolated = interpolatePrompt(template, {
    store_name: "TechMart",
    grounding_context: "1. Keyboard ($99)",
    user_message: "Need mechanical keyboard"
  });

  assert.equal(interpolated, "Welcome to TechMart! Products:\n1. Keyboard ($99)\nQuery: Need mechanical keyboard");
});

test("Assistant Service API — End-to-end chat orchestration uses versioned prompt template and RAG grounding", async () => {
  const db = makeMockDb();
  const app = createApp(db);

  app.locals.promptOptions = {
    mockPromptResolver: (key, tenantId) => ({
      template: { name: "shopping_assistant_custom", version: 3 },
      active_version: {
        id: "v3-active-id",
        version_number: 3,
        content: "System Rule: You are a specialized assistant for {{store_name}}.\n{{grounding_context}}\nUser question: {{user_message}}",
        input_variables: ["store_name", "grounding_context", "user_message"]
      }
    })
  };

  app.locals.ragOptions = {
    mockVectorSearch: (query, tenantId) => [
      { productId: "prod-301", score: 0.95 }
    ],
    mockProductFetch: (id, tenantId) => ({
      id: "prod-301",
      name: "Ultra HD Smart Monitor",
      description: "4K 144Hz Monitor",
      price: 499.99,
      category: "Displays",
      tenant_id: tenantId
    })
  };

  const res = await makeRequest(app, "POST", "/api/v1/assistant/chat", {
    headers: {
      "x-tenant-id": "tenant-display-co",
      "x-internal-token": config.INTERNAL_SERVICE_TOKEN
    },
    body: {
      promptKey: "shopping_assistant",
      user_id: "user-buyer-1",
      message: "Do you have 4K monitors for gaming?"
    }
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.promptKey, "shopping_assistant");
  assert.equal(res.body.promptVersion, 3);
  assert.equal(res.body.grounding.count, 1);
  assert.equal(res.body.grounding.products[0].name, "Ultra HD Smart Monitor");
  assert.ok(res.body.systemPromptUsed.includes("Ultra HD Smart Monitor"));
  assert.ok(res.body.systemPromptUsed.includes("tenant-display-co"));
  assert.ok(res.body.response);
  assert.ok(res.body.sessionId, "A new conversation session should be automatically created");

  // Verify message history persisted in db
  assert.equal(db._messages.length, 2);
  assert.equal(db._messages[0].role, "user");
  assert.equal(db._messages[0].content, "Do you have 4K monitors for gaming?");
  assert.equal(db._messages[1].role, "assistant");
  assert.ok(db._messages[1].content.includes("Mock response to"));
});

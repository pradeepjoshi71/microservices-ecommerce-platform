import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./server.js";
import { config } from "./config.js";
import { handlePaymentAuthorizedEvent } from "./consumers/payment-consumer.js";

function makeMockDb() {
  const assessments = [];
  return {
    _assessments: assessments,
    async query(q, params = []) {
      const sql = q.trim().replace(/\s+/g, " ");
      if (sql.startsWith("INSERT INTO fraud_assessments")) {
        const item = {
          id: `fraud-${assessments.length + 1}`,
          tenant_id: params[0],
          user_id: params[1],
          order_id: params[2],
          risk_score: params[3],
          decision: params[4],
          risk_factors: params[5]
        };
        assessments.push(item);
        return { rows: [item], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }
  };
}

function makeRequest(app, method, url, { body, headers } = {}) {
  return new Promise((resolve) => {
    const headersMap = {};
    const reqMock = {
      method,
      url,
      originalUrl: url,
      headers: {
        "content-type": "application/json",
        ...Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), v]))
      },
      query: {},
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
      }
    };

    app(reqMock, resMock, (err) => {
      if (err) {
        resolve({ status: 500, body: { error: { message: err.message } } });
      }
    });
  });
}

test("Fraud Detection Service Scaffold — Health Endpoint", async () => {
  const db = makeMockDb();
  const app = createApp(db);

  const res1 = await makeRequest(app, "GET", "/health");
  assert.equal(res1.status, 200);
  assert.equal(res1.body.status, "UP");
  assert.equal(res1.body.service, "fraud-detection-service");

  const res2 = await makeRequest(app, "GET", "/healthz");
  assert.equal(res2.status, 200);
  assert.equal(res2.body.status, "ok");
});

test("Fraud Detection Service Scaffold — Security & Multitenancy", async () => {
  const db = makeMockDb();
  const app = createApp(db);

  // Missing internal token -> 403 Forbidden
  const resUnauth = await makeRequest(app, "GET", "/api/v1/fraud/status", {
    headers: { "x-tenant-id": "tenant-1" }
  });
  assert.equal(resUnauth.status, 403);

  // Valid internal token + tenant -> 200 OK
  const resAuth = await makeRequest(app, "GET", "/api/v1/fraud/status", {
    headers: {
      "x-tenant-id": "tenant-fraud-1",
      "x-internal-token": config.INTERNAL_SERVICE_TOKEN
    }
  });
  assert.equal(resAuth.status, 200);
  assert.equal(resAuth.body.service, "fraud-detection-service");
  assert.equal(resAuth.body.tenantId, "tenant-fraud-1");
});

test("Fraud Detection Service Scaffold — Risk Assessment API", async () => {
  const db = makeMockDb();
  const app = createApp(db);

  const res = await makeRequest(app, "POST", "/api/v1/fraud/assess", {
    headers: {
      "x-tenant-id": "tenant-fraud-1",
      "x-internal-token": config.INTERNAL_SERVICE_TOKEN
    },
    body: {
      user_id: "usr-999",
      order_id: "ord-888",
      amount: 6500.00,
      currency: "USD"
    }
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.tenantId, "tenant-fraud-1");
  assert.equal(res.body.userId, "usr-999");
  assert.equal(res.body.decision, "REVIEW");
  assert.ok(res.body.riskScore >= 0.50);
  assert.ok(res.body.riskFactors.includes("HIGH_TRANSACTION_AMOUNT"));
});

// ─── Task 5.1.3: Fraud Event Subscription Tests ──────────────────────────────

test("Payment Authorized Consumer — auto-invokes risk assessment async on 'payment.authorized' event and stores result", async () => {
  const db = makeMockDb();

  const eventPayload = {
    specversion: "1.0",
    type: "payment.authorized",
    source: "payment-service",
    data: {
      tenantId: "tenant-enterprise-fraud",
      userId: "cust-high-risk-101",
      orderId: "ord-flagged-999",
      amount: 15000.00,
      currency: "USD",
      isVelocitySpike: true
    }
  };

  const assessment = await handlePaymentAuthorizedEvent(db, eventPayload);

  assert.equal(assessment.tenantId, "tenant-enterprise-fraud");
  assert.equal(assessment.userId, "cust-high-risk-101");
  assert.equal(assessment.orderId, "ord-flagged-999");
  assert.equal(assessment.decision, "BLOCK");
  assert.ok(assessment.riskScore >= 0.80);
  assert.ok(assessment.riskFactors.includes("EXTREME_TRANSACTION_AMOUNT"));
  assert.ok(assessment.riskFactors.includes("RAPID_TRANSACTION_VELOCITY"));

  assert.equal(db._assessments.length, 1);
  assert.equal(db._assessments[0].tenant_id, "tenant-enterprise-fraud");
  assert.equal(db._assessments[0].user_id, "cust-high-risk-101");
  assert.equal(db._assessments[0].decision, "BLOCK");
});

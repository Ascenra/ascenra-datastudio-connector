const assert = require("node:assert/strict");
const test = require("node:test");
const connector = require("../connector-core.js");

test("rejects missing, non-HTTPS, and local URLs", () => {
  assert.throws(() => connector.assertHttpsUrl(""), /Sample Ascenra data/);
  assert.throws(() => connector.assertHttpsUrl("http://example.com/data"), /HTTPS/);
  assert.throws(() => connector.assertHttpsUrl("https://127.0.0.1/data"), /public HTTPS/);
  assert.equal(connector.assertHttpsUrl("https://api.example.com/rows"), "https://api.example.com/rows");
});

test("reads a nested row path and infers field types", () => {
  const rows = connector.extractRows({ data: { rows: [
    { date: "2026-12-01", store: "North", orders: 4, paid: true },
    { date: "2026-12-02", store: "South", orders: 1, paid: false }
  ] } }, "data.rows");
  const schema = connector.inferSchema(rows);
  assert.deepEqual(schema.map((field) => [field.name, field.dataType]), [
    ["date", "YEAR_MONTH_DAY"],
    ["store", "STRING"],
    ["orders", "NUMBER"],
    ["paid", "BOOLEAN"]
  ]);
});

test("flattens nested objects and infers timestamps", () => {
  const rows = connector.normalizeRows([
    { created_at: "2026-12-01T08:15:00Z", customer: { email: "a@example.com" }, tags: ["vip", "es"] }
  ], true);
  assert.equal(rows[0].customer_email, "a@example.com");
  assert.equal(rows[0].tags, "vip, es");
  const schema = connector.inferSchema(rows);
  assert.equal(schema.find((field) => field.name === "created_at").dataType, "YEAR_MONTH_DAY_SECOND");
});

test("returns only requested fields and applies filters", () => {
  const rows = [
    { store: "North", orders: 4 },
    { store: "South", orders: 1 }
  ];
  const schema = connector.inferSchema(rows);
  const filtered = connector.applyFilters(rows, schema, [[{ fieldName: "store", operator: "EQUALS", values: ["North"] }]]);
  const response = connector.buildResponse(filtered.rows, schema, ["store", "orders"]);
  assert.equal(filtered.rows.length, 1);
  assert.deepEqual(response.rows[0].values, ["North", 4]);
  assert.equal(response.schema[1].dataType, "NUMBER");
});

test("returns requested fields in request order", () => {
  const rows = connector.sampleRows();
  const schema = connector.inferSchema(rows);
  const response = connector.buildResponse(rows, schema, ["market", "sessions", "revenue", "orders", "spend"]);
  assert.deepEqual(response.schema.map((field) => field.name), ["market", "sessions", "revenue", "orders", "spend"]);
  assert.deepEqual(response.rows[0].values, [
    rows[0].market,
    rows[0].sessions,
    rows[0].revenue,
    rows[0].orders,
    rows[0].spend
  ]);
});

test("sample rows cover brands, dates, and metrics", () => {
  const rows = connector.sampleRows();
  const schema = connector.inferSchema(rows);
  assert.ok(rows.length >= 100);
  assert.deepEqual(schema.map((field) => field.name), [
    "date", "brand", "channel", "market", "sessions", "orders", "revenue", "spend", "conversion_rate"
  ]);
  const ranged = connector.applyDateRange(rows, schema, { startDate: "2026-12-01", endDate: "2026-12-02" });
  assert.equal(ranged.length, 10);
});

test("fails when the payload has no rows", () => {
  assert.throws(() => connector.extractRows({ ok: true }, ""), /array of rows/);
});

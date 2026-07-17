import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import {
  EditorialApprovalDecision as PrismaEditorialApprovalDecision,
  EditorialContentFamily as PrismaEditorialContentFamily,
  EditorialPublicationAction as PrismaEditorialPublicationAction,
  EditorialRevisionSourceType as PrismaEditorialRevisionSourceType,
  EditorialWorkflowStatus as PrismaEditorialWorkflowStatus
} from "@prisma/client";
import { editorialContentFamilies } from "../lib/editorial/content-family-registry";
import {
  parseEditorialApprovalDecision,
  parseEditorialContentFamily,
  parseEditorialPublicationAction,
  parseEditorialRevisionSource,
  parseEditorialWorkflowStatus,
  toPrismaEditorialApprovalDecision,
  toPrismaEditorialContentFamily,
  toPrismaEditorialPublicationAction,
  toPrismaEditorialRevisionSource,
  toPrismaEditorialWorkflowStatus
} from "../lib/editorial/persistence-mapping";
import {
  editorialApprovalDecisions,
  editorialPublicationActions,
  editorialRevisionSourceTypes,
  editorialWorkflowStatuses
} from "../lib/editorial/workflow-contract";

const sqliteSchemaPath = "prisma/schema.prisma";
const postgresSchemaPath = "prisma/postgresql/schema.prisma";
const sqliteSchema = readFileSync(sqliteSchemaPath, "utf8");
const postgresSchema = readFileSync(postgresSchemaPath, "utf8");

const enumContracts = [
  ["EditorialWorkflowStatus", editorialWorkflowStatuses],
  ["EditorialContentFamily", editorialContentFamilies],
  ["EditorialRevisionSourceType", editorialRevisionSourceTypes],
  ["EditorialApprovalDecision", editorialApprovalDecisions],
  ["EditorialPublicationAction", editorialPublicationActions]
] as const;

const modelNames = [
  "EditorialItem",
  "EditorialRevision",
  "EditorialApproval",
  "EditorialPublication",
  "EditorialTargetLink"
] as const;

runPrismaValidate(sqliteSchemaPath, "file:./editorial-schema-parity.db");
runPrismaValidate(postgresSchemaPath, "postgresql://editorial:editorial@127.0.0.1:59999/editorial?schema=public");

for (const [enumName, expectedValues] of enumContracts) {
  const sqliteValues = extractEnumValues(sqliteSchema, enumName);
  const postgresValues = extractEnumValues(postgresSchema, enumName);
  assert.deepEqual(sqliteValues, [...expectedValues], `${enumName} must match the TypeScript contract in SQLite.`);
  assert.deepEqual(postgresValues, [...expectedValues], `${enumName} must match the TypeScript contract in PostgreSQL.`);
}

for (const modelName of modelNames) {
  const sqliteModel = normalizeBlock(extractBlock(sqliteSchema, "model", modelName));
  const postgresModel = normalizeBlock(extractBlock(postgresSchema, "model", modelName));
  assert.equal(sqliteModel, postgresModel, `${modelName} must have provider parity.`);
}

for (const targetModel of ["CityServiceLanding", "ServiceArea", "Article", "FAQ", "GlossaryTerm", "KnowledgeDocument"] as const) {
  const sqliteTarget = extractBlock(sqliteSchema, "model", targetModel);
  const postgresTarget = extractBlock(postgresSchema, "model", targetModel);
  assert.match(sqliteTarget, /editorialTargetLink\s+EditorialTargetLink\?/, `${targetModel} must expose its SQLite editorial target relation.`);
  assert.match(postgresTarget, /editorialTargetLink\s+EditorialTargetLink\?/, `${targetModel} must expose its PostgreSQL editorial target relation.`);
}

assert.deepEqual(Object.values(PrismaEditorialWorkflowStatus), [...editorialWorkflowStatuses]);
assert.deepEqual(Object.values(PrismaEditorialContentFamily), [...editorialContentFamilies]);
assert.deepEqual(Object.values(PrismaEditorialRevisionSourceType), [...editorialRevisionSourceTypes]);
assert.deepEqual(Object.values(PrismaEditorialApprovalDecision), [...editorialApprovalDecisions]);
assert.deepEqual(Object.values(PrismaEditorialPublicationAction), [...editorialPublicationActions]);

for (const value of editorialWorkflowStatuses) assert.equal(toPrismaEditorialWorkflowStatus(value), value);
for (const value of editorialContentFamilies) assert.equal(toPrismaEditorialContentFamily(value), value);
for (const value of editorialRevisionSourceTypes) assert.equal(toPrismaEditorialRevisionSource(value), value);
for (const value of editorialApprovalDecisions) assert.equal(toPrismaEditorialApprovalDecision(value), value);
for (const value of editorialPublicationActions) assert.equal(toPrismaEditorialPublicationAction(value), value);

assert.throws(() => parseEditorialWorkflowStatus("UNKNOWN"), /Unknown editorial workflow status/);
assert.throws(() => parseEditorialContentFamily("UNKNOWN"), /Unknown editorial content family/);
assert.throws(() => parseEditorialRevisionSource("UNKNOWN"), /Unknown editorial revision source/);
assert.throws(() => parseEditorialApprovalDecision("UNKNOWN"), /Unknown editorial approval decision/);
assert.throws(() => parseEditorialPublicationAction("UNKNOWN"), /Unknown editorial publication action/);

assert.equal(parseEditorialWorkflowStatus("APPROVED"), "APPROVED");
assert.equal(parseEditorialContentFamily("ARTICLE"), "ARTICLE");
assert.equal(parseEditorialRevisionSource("HUMAN"), "HUMAN");
assert.equal(parseEditorialApprovalDecision("REJECTED"), "REJECTED");
assert.equal(parseEditorialPublicationAction("PUBLISHED"), "PUBLISHED");

console.log("Editorial schema parity: PASS");
console.log(`Models checked: ${modelNames.length}`);
console.log(`Enums checked: ${enumContracts.length}`);
console.log("Unknown enum values: fail closed");

function runPrismaValidate(schemaPath: string, databaseUrl: string) {
  const command = process.platform === "win32" ? "npx.cmd" : "npx";
  const result = spawnSync(command, ["prisma", "validate", "--schema", schemaPath], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: databaseUrl, DIRECT_URL: databaseUrl },
    encoding: "utf8",
    shell: process.platform === "win32"
  });
  assert.equal(result.status, 0, `${schemaPath} validation failed.\n${result.stdout}\n${result.stderr}`);
}

function extractEnumValues(schema: string, name: string) {
  return extractBlock(schema, "enum", name)
    .split(/\r?\n/)
    .slice(1, -1)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.split(/\s+/)[0]);
}

function extractBlock(schema: string, kind: "enum" | "model", name: string) {
  const marker = `${kind} ${name} {`;
  const start = schema.indexOf(marker);
  assert.notEqual(start, -1, `${marker} must exist.`);
  const end = schema.indexOf("\n}", start);
  assert.notEqual(end, -1, `${marker} must close.`);
  return schema.slice(start, end + 2);
}

function normalizeBlock(block: string) {
  return block
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\s+/g, " "))
    .filter(Boolean)
    .join("\n");
}

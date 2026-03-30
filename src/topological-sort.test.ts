/**
 * Test Suite for Topological Sort of $defs
 * =========================================
 *
 * Tests cover: linear chains, diamond dependencies, circular references,
 * isolated definitions, self-references, and empty input.
 *
 * Run: npx tsx src/topological-sort.test.ts
 */

import { topologicalSortDefs, type SimpleAST } from "./topological-sort.js";

// ============================================================================
// Test Utilities
// ============================================================================

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string): void {
    if (condition) {
        console.log(`  PASS: ${message}`);
        passed++;
    } else {
        console.error(`  FAIL: ${message}`);
        failed++;
    }
}

// Extract definition name from URI (last path segment)
// e.g. "#/$defs/address" → "address"
const extractName = (uri: string): string => uri.split("/").pop() ?? uri;

function assertOrder(result: string[], expected: string[], message: string): void {
    const resultNames = result.map(extractName);
    const match = expected.every((name, i) => resultNames[i] === name);
    assert(match, `${message} — expected [${expected}], got [${resultNames}]`);
}

function assertBefore(result: string[], before: string, after: string, message: string): void {
    const names = result.map(extractName);
    const beforeIdx = names.indexOf(before);
    const afterIdx = names.indexOf(after);
    assert(beforeIdx < afterIdx, `${message} — ${before} (idx ${beforeIdx}) should come before ${after} (idx ${afterIdx})`);
}

// ============================================================================
// Helper: Build a simple AST for testing
// ============================================================================

/**
 * Creates a mock AST where each definition can reference other definitions.
 *
 * Mirrors the actual Hyperjump AST format: each definition URI maps to an
 * array of [handlerName, keyPath, value] keyword tuples.
 *
 * Returns `uris` as a plain `string[]` — matching the real `$defs` keyword
 * value format in processAST.ts (`const value = keywordValue as string[]`).
 *
 * @param defs - Map of definition name to array of referenced definition names
 * @returns { uris, ast } for use with topologicalSortDefs
 */
function buildTestAST(
    defs: Record<string, string[]>
): { uris: string[]; ast: SimpleAST } {
    const REF_HANDLER = "https://json-schema.org/keyword/$ref";
    const ast: SimpleAST = {};
    const uris: string[] = [];

    // Create URIs for each definition (mirrors real Hyperjump URI format)
    for (const name of Object.keys(defs)) {
        const uri = `#/$defs/${name}`;
        uris.push(uri);
    }

    // Build AST nodes with $ref tuples for each inter-definition reference
    for (const [name, refs] of Object.entries(defs)) {
        const uri = `#/$defs/${name}`;
        const keywords: [string, string, unknown][] = [];

        for (const ref of refs) {
            const refUri = `#/$defs/${ref}`;
            keywords.push([REF_HANDLER, `${uri}/$ref`, refUri]);
        }

        // Add a type keyword so nodes aren't empty
        if (keywords.length === 0) {
            keywords.push(["https://json-schema.org/keyword/type", `${uri}/type`, "object"]);
        }

        ast[uri] = keywords;
    }

    return { uris, ast };
}

// ============================================================================
// Tests
// ============================================================================

console.log("\n=== Topological Sort Tests ===\n");

// Test 1: Linear chain (A -> B -> C)
console.log("Test 1: Linear chain (A -> B -> C)");
{
    const { uris, ast } = buildTestAST({
        A: ["B"],
        B: ["C"],
        C: [],
    });
    const result = topologicalSortDefs(uris, ast);
    assertBefore(result, "C", "B", "C before B");
    assertBefore(result, "B", "A", "B before A");
}

// Test 2: Diamond dependency (A -> B, A -> C, B -> D, C -> D)
console.log("\nTest 2: Diamond dependency");
{
    const { uris, ast } = buildTestAST({
        A: ["B", "C"],
        B: ["D"],
        C: ["D"],
        D: [],
    });
    const result = topologicalSortDefs(uris, ast);
    assertBefore(result, "D", "B", "D before B");
    assertBefore(result, "D", "C", "D before C");
    assertBefore(result, "B", "A", "B before A");
    assertBefore(result, "C", "A", "C before A");
}

// Test 3: Circular reference (A -> B -> A)
console.log("\nTest 3: Circular reference (A -> B -> A)");
{
    const { uris, ast } = buildTestAST({
        A: ["B"],
        B: ["A"],
    });
    const result = topologicalSortDefs(uris, ast);
    // Both should be present (cycle handling appends remaining in original order)
    const names = result.map(extractName);
    assert(names.includes("A"), "A is present");
    assert(names.includes("B"), "B is present");
    assert(names.length === 2, "No duplicates");
}

// Test 4: Isolated definitions (no inter-references)
console.log("\nTest 4: Isolated definitions");
{
    const { uris, ast } = buildTestAST({
        alpha: [],
        beta: [],
        gamma: [],
    });
    const result = topologicalSortDefs(uris, ast);
    // Alphabetical order (deterministic via name-sorted queue)
    assertOrder(result, ["alpha", "beta", "gamma"], "Alphabetical order");
}

// Test 5: Self-reference (A -> A)
console.log("\nTest 5: Self-reference (A -> A)");
{
    const { uris, ast } = buildTestAST({
        A: ["A"],
        B: [],
    });
    const result = topologicalSortDefs(uris, ast);
    const names = result.map(extractName);
    assert(names.includes("A"), "A is present");
    assert(names.includes("B"), "B is present");
    assert(names.length === 2, "No duplicates");
    // Self-reference is correctly ignored (refUri !== uri check in graph construction)
    // Both have in-degree 0, so alphabetical order: A, B
    assertOrder(result, ["A", "B"], "Alphabetical order (self-ref ignored)");
}

// Test 6: Empty input
console.log("\nTest 6: Empty input");
{
    const result = topologicalSortDefs([], {});
    assert(result.length === 0, "Empty result for empty input");
}

// Test 7: Single definition
console.log("\nTest 7: Single definition");
{
    const { uris, ast } = buildTestAST({ only: [] });
    const result = topologicalSortDefs(uris, ast);
    assertOrder(result, ["only"], "Single element preserved");
}

// Test 8: Complex graph with partial cycles
// D -> E -> F -> D (cycle), A -> D, B -> E, C (isolated)
console.log("\nTest 8: Complex graph with partial cycles");
{
    const { uris, ast } = buildTestAST({
        A: ["D"],
        B: ["E"],
        C: [],
        D: ["E"],
        E: ["F"],
        F: ["D"],  // Creates cycle D -> E -> F -> D
    });
    const result = topologicalSortDefs(uris, ast);
    const names = result.map(extractName);
    assert(names.length === 6, "All 6 definitions present");
    assert(new Set(names).size === 6, "No duplicates");
    // C is isolated with no dependencies — appears early
    // A and B depend on the cycle, so they follow C
}

// Test 9: Reverse alphabetical to test determinism
console.log("\nTest 9: Deterministic ordering");
{
    const { uris, ast } = buildTestAST({
        zebra: [],
        apple: [],
        mango: [],
    });
    const result = topologicalSortDefs(uris, ast);
    assertOrder(result, ["apple", "mango", "zebra"], "Alphabetical despite insertion order");
}

// ============================================================================
// Summary
// ============================================================================

console.log(`\n=== Results: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) {
    process.exit(1);
}

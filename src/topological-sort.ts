/**
 * Topological Sort for $defs Rendering in JSON Schema Studio
 * ===========================================================
 *
 * This module implements Kahn's algorithm (BFS-based topological sort) to
 * determine the optimal rendering order for `$defs` entries in the AST.
 *
 * ## Problem
 *
 * When `$defs` contains definitions that reference each other via `$ref`,
 * the rendering order affects graph layout quality. If definition A references
 * definition B, rendering B first produces a cleaner left-to-right layout
 * because B's node already exists when A is processed.
 *
 * The current `sortAST.ts` only moves `$defs` keywords to the front of each
 * node's keyword array — it does NOT reorder definitions relative to each other.
 * There is also a bug: `sortAST.ts` only handles the legacy `DEF_KEY`
 * ("https://json-schema.org/keyword/definitions"), leaving modern `$defs`
 * ("https://json-schema.org/keyword/$defs") completely unsorted.
 *
 * ## Input Format — Why `string[]`?
 *
 * Tracing `processAST.ts` (the `$defs` keyword handler) reveals that
 * Hyperjump compiles the `$defs` value as a plain `string[]` of schema URIs.
 * The handler casts `keywordValue as string[]` and passes each `item` directly
 * as `schemaUri` to the recursive `processAST` call. This means the topological
 * sort function operates on a `string[]` (not `[name, uri][]` tuples).
 * Definition names are recoverable from URIs — the last path segment of a URI
 * like `"http://example.com/schema#/$defs/address"` is `"address"`.
 *
 * ## Why Kahn's Algorithm?
 *
 * 1. Naturally detects cycles (remaining nodes after completion)
 * 2. Deterministic output when combined with a name-sorted queue
 * 3. O(V + E) time complexity
 * 4. Easier to debug than recursive DFS with coloring
 *
 * ## Integration Point
 *
 * This function would be called from `sortAST.ts` to reorder the `$defs`
 * keyword's value array (`keyword[2]`) before it is passed to `processAST`
 * via `GraphView.tsx`.
 */

// ============================================================================
// Types
// ============================================================================

/**
 * Simplified AST representation for testing purposes.
 * In the real codebase, this is `AST` from @hyperjump/json-schema/experimental.
 *
 * Each key is a schema URI. Each value is either a boolean (boolean schema)
 * or an array of [handlerName, keyPath, value] keyword tuples.
 */
export type SimpleAST = Record<string, boolean | [string, string, unknown][]>;

// ============================================================================
// Ref Scanning Helper
// ============================================================================

/**
 * Finds all $ref URIs in a definition's AST subtree that point to sibling $defs.
 *
 * In the real AST, each node is keyed by its URI and contains an array of
 * keyword handler tuples: [handlerName, keyPath, value].
 * A $ref keyword has handlerName = "https://json-schema.org/keyword/$ref"
 * and value = the target URI string.
 *
 * This function recursively walks the AST from the given URI, collecting
 * all $ref values that match known sibling definition URIs.
 *
 * @param ast - The full AST object
 * @param uri - The URI of the current definition to scan
 * @param siblingUris - Set of URIs belonging to sibling $defs
 * @param visited - Set of already-visited URIs (prevents infinite loops)
 * @returns Array of sibling $def URIs referenced by this definition
 */
export function findAllRefs(
    ast: SimpleAST,
    uri: string,
    siblingUris: Set<string>,
    visited: Set<string> = new Set()
): string[] {
    if (visited.has(uri)) return [];
    visited.add(uri);

    const refs: string[] = [];
    const node = ast[uri];

    if (!node || typeof node === "boolean") return refs;

    for (const [handlerName, , value] of node) {
        // Check if this is a $ref keyword pointing to a sibling definition
        if (handlerName === "https://json-schema.org/keyword/$ref" && typeof value === "string") {
            if (siblingUris.has(value)) {
                refs.push(value);
            }
        }

        // Recursively scan sub-schemas referenced by applicator keywords.
        // These keywords produce child schema URIs that may contain $refs.
        if (typeof value === "string" && ast[value] && !siblingUris.has(value)) {
            refs.push(...findAllRefs(ast, value, siblingUris, visited));
        } else if (Array.isArray(value)) {
            for (const item of value) {
                if (typeof item === "string" && ast[item]) {
                    refs.push(...findAllRefs(ast, item, siblingUris, visited));
                } else if (Array.isArray(item) && typeof item[1] === "string" && ast[item[1]]) {
                    refs.push(...findAllRefs(ast, item[1], siblingUris, visited));
                }
            }
        }
    }

    return refs;
}

// ============================================================================
// Core Algorithm
// ============================================================================

/**
 * Topologically sorts `$defs` URI entries using Kahn's algorithm.
 *
 * Accepts the raw `string[]` value from the `$defs` keyword in the compiled
 * Hyperjump AST (as seen in the `$defs` handler in processAST.ts, which casts
 * `keywordValue as string[]` and uses each item directly as a `schemaUri`).
 *
 * Definition names are extracted from URIs (last path segment), which is
 * sufficient for graph construction and deterministic ordering.
 *
 * @param uris - The `$defs` keyword's value: array of definition schema URIs
 * @param ast - The full AST object for scanning inter-definition references
 * @returns Sorted array of URIs: dependencies first, dependents last
 *
 * Time complexity:  O(V + E) where V = definitions, E = inter-def $ref edges
 * Space complexity: O(V + E) for the adjacency list and in-degree map
 */
export function topologicalSortDefs(
    uris: string[],
    ast: SimpleAST
): string[] {
    if (uris.length <= 1) return uris;

    // Extract a short name from a URI for deterministic ordering.
    // e.g. "http://example.com/schema#/$defs/address" → "address"
    const extractName = (uri: string): string => uri.split("/").pop() ?? uri;

    // Step 1: Build the set of sibling URIs for reference matching
    const siblingUris = new Set(uris);

    // Step 2: Build adjacency list and compute in-degrees
    // graph[uriA] = [uriB, uriC] means "uriA must be rendered before uriB and uriC"
    // (because uriB and uriC reference uriA)
    const graph = new Map<string, string[]>();
    const inDegree = new Map<string, number>();

    for (const uri of uris) {
        graph.set(uri, []);
        inDegree.set(uri, 0);
    }

    for (const uri of uris) {
        const refs = findAllRefs(ast, uri, siblingUris);
        for (const refUri of refs) {
            if (refUri !== uri) {
                // refUri must come before uri (uri depends on refUri)
                graph.get(refUri)!.push(uri);
                inDegree.set(uri, (inDegree.get(uri) || 0) + 1);
            }
        }
    }

    // Step 3: Kahn's algorithm
    // Seed with all zero-in-degree URIs, sorted by extracted name for determinism
    const queue: string[] = [];
    for (const [uri, degree] of inDegree) {
        if (degree === 0) queue.push(uri);
    }
    queue.sort((a, b) => extractName(a).localeCompare(extractName(b)));

    const sorted: string[] = [];

    while (queue.length > 0) {
        const current = queue.shift()!;
        sorted.push(current);

        for (const dependent of graph.get(current) || []) {
            const newDegree = (inDegree.get(dependent) || 0) - 1;
            inDegree.set(dependent, newDegree);
            if (newDegree === 0) {
                // Insert in name-sorted position for determinism
                const depName = extractName(dependent);
                const insertIdx = queue.findIndex(q => extractName(q) > depName);
                if (insertIdx === -1) {
                    queue.push(dependent);
                } else {
                    queue.splice(insertIdx, 0, dependent);
                }
            }
        }
    }

    // Step 4: Handle cycles
    // Any URIs not in `sorted` are part of cycles.
    // Append them in their original declaration order — processAST already
    // handles back-edges gracefully via the `renderedNodes` Map
    // (see lines 98-118 of processAST.ts: when renderedNodes.has(schemaUri),
    // a back-edge is created instead of duplicating the node).
    const sortedSet = new Set(sorted);
    for (const uri of uris) {
        if (!sortedSet.has(uri)) {
            sorted.push(uri);
        }
    }

    return sorted;
}

// ============================================================================
// Integration Example (how this would be used in sortAST.ts)
// ============================================================================

/*
 * In sortAST.ts, after the existing sort that moves $defs to front:
 *
 * import { topologicalSortDefs } from "./topologicalSortDefs";
 *
 * export const sortAST = (ast: AST) => {
 *     // Bug in current code: only DEF_KEY is defined, DEFS_KEY is missing.
 *     // Modern schemas using $defs get no sorting benefit at all.
 *     const DEF_KEY  = "https://json-schema.org/keyword/definitions"; // legacy
 *     const DEFS_KEY = "https://json-schema.org/keyword/$defs";       // ← add this
 *
 *     const sortedAst: AST = {} as AST;
 *
 *     for (const key of Object.keys(ast)) {
 *         const value = ast[key];
 *
 *         if (Array.isArray(value)) {
 *             // Existing logic: move definitions keyword to front
 *             sortedAst[key] = [...value].sort((a, b) => {
 *                 const aIsDefs = a[0] === DEF_KEY || a[0] === DEFS_KEY;
 *                 const bIsDefs = b[0] === DEF_KEY || b[0] === DEFS_KEY;
 *                 if (aIsDefs && !bIsDefs) return -1;
 *                 if (!aIsDefs && bIsDefs) return 1;
 *                 return 0;
 *             });
 *
 *             // NEW: Topologically sort the entries within the $defs value.
 *             // The $defs keyword's value (keyword[2]) is a string[] of schema URIs,
 *             // as confirmed by processAST.ts: `const value = keywordValue as string[]`
 *             for (const keyword of sortedAst[key]) {
 *                 if (keyword[0] === DEFS_KEY && Array.isArray(keyword[2])) {
 *                     keyword[2] = topologicalSortDefs(keyword[2] as string[], ast);
 *                 }
 *             }
 *         } else {
 *             sortedAst[key] = value;
 *         }
 *     }
 *     return sortedAst;
 * };
 */

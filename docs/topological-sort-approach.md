# Task 2: Topological Sort for `$defs` Rendering

## 1. Problem Statement

JSON Schema Studio converts schemas into interactive node graphs. When a schema contains `$defs` (reusable definitions), the rendering order of those definitions affects the visual layout quality.

### Current Behavior

The existing `sortAST.ts` performs a simple sort: it moves the `definitions` keyword to the front of each node's keyword array, ensuring definitions are processed before other keywords. However, it does **NOT** reorder the definitions themselves.

```typescript
// Current sortAST.ts — only moves $defs keyword to front
sortedAst[key] = [...value].sort((a, b) => {
    const aIsDefs = a[0] === DEF_KEY;
    const bIsDefs = b[0] === DEF_KEY;
    if (aIsDefs && !bIsDefs) return -1;
    if (!aIsDefs && bIsDefs) return 1;
    return 0;
});
```

### The Problem

Consider this schema:

```json
{
  "$defs": {
    "person": { "properties": { "address": { "$ref": "#/$defs/address" } } },
    "address": { "properties": { "country": { "$ref": "#/$defs/country" } } },
    "country": { "type": "object", "properties": { "name": { "type": "string" } } }
  }
}
```

If rendered in declaration order (`person` → `address` → `country`), the graph layout is suboptimal because `person`'s node is created before its dependency `address` exists as a rendered node.

**Optimal order:** `country` → `address` → `person` (dependencies rendered first)

This produces a cleaner left-to-right layout because each definition's dependencies already have positioned nodes when it is processed.

---

## 2. Algorithm Choice: Kahn's Algorithm (BFS-based)

### Why Kahn's Over DFS?

| Criterion | Kahn's (BFS) | DFS-based |
|-----------|-------------|-----------|
| Cycle detection | Natural — remaining nodes after completion | Requires extra coloring (white/gray/black) |
| Determinism | Easy with sorted queue | Requires sorted adjacency lists + post-order reversal |
| Debugging | Queue state is inspectable | Recursion stack is harder to trace |
| Time complexity | O(V + E) | O(V + E) |
| Implementation complexity | Straightforward | Moderate (recursion + state management) |

Kahn's algorithm is preferred because it naturally identifies cycles (nodes remaining after the algorithm completes) without extra bookkeeping.

---

## 3. Algorithm Design

### Step 1: Build Dependency Graph

Scan each definition's AST subtree for `$ref` keywords pointing to sibling definitions.

```
Input: $defs entries = [("person", uri_person), ("address", uri_address), ("country", uri_country)]

Scan results:
  person  → references: [uri_address]
  address → references: [uri_country]
  country → references: []

Dependency graph (A → B means "A depends on B"):
  person  → address
  address → country
  country → (none)

Adjacency list (A → B means "A must come before B"):
  country → [address]
  address → [person]
  person  → []

In-degrees:
  country: 0
  address: 1
  person:  1
```

### Step 2: Kahn's Algorithm

```
Initialize:
  queue = [country]    (in-degree 0, sorted alphabetically)
  sorted = []

Iteration 1:
  Dequeue: country
  sorted = [country]
  Reduce dependents: address (1→0) → add to queue
  queue = [address]

Iteration 2:
  Dequeue: address
  sorted = [country, address]
  Reduce dependents: person (1→0) → add to queue
  queue = [person]

Iteration 3:
  Dequeue: person
  sorted = [country, address, person]
  No dependents to reduce
  queue = []

Result: [country, address, person] ✓
```

### Step 3: Handle Cycles

After Kahn's algorithm completes, any nodes NOT in `sorted` are part of cycles. These are appended in their original declaration order.

This is safe because `processAST` already handles circular references gracefully:
- The `renderedNodes` Map (line 98 of processAST.ts) tracks which nodes have been rendered
- When a node is encountered that's already in `renderedNodes`, a back-edge is created instead of duplicating the node
- This prevents infinite recursion and produces correct graph connections

---

## 4. Pseudocode

```
function topologicalSortDefs(defsEntries, ast):
    if defsEntries.length <= 1:
        return defsEntries

    // Build set of sibling URIs for matching
    siblingUris = Set(entry.uri for entry in defsEntries)

    // Build adjacency list and in-degrees
    graph = {}      // graph[A] = [B, C] means A must be rendered before B and C
    inDegree = {}   // inDegree[A] = number of definitions A depends on

    for each (name, uri) in defsEntries:
        graph[name] = []
        inDegree[name] = 0

    for each (name, uri) in defsEntries:
        refs = findAllRefs(ast, uri, siblingUris)
        for each refUri in refs:
            refName = uriToName(refUri)
            if refName exists and refName != name:
                graph[refName].push(name)
                inDegree[name]++

    // Kahn's algorithm with alphabetical queue
    queue = sorted([name for name where inDegree[name] == 0])
    sorted = []

    while queue is not empty:
        current = queue.shift()
        sorted.push(current)
        for each dependent in graph[current]:
            inDegree[dependent]--
            if inDegree[dependent] == 0:
                insertSorted(queue, dependent)

    // Cycle handling: append remaining in original order
    for each (name, _) in defsEntries:
        if name not in sorted:
            sorted.push(name)

    return reorder(defsEntries, sorted)
```

### `findAllRefs` Helper

Recursively walks the AST from a given URI, collecting `$ref` values:

```
function findAllRefs(ast, uri, siblingUris, visited = Set()):
    if uri in visited: return []
    visited.add(uri)

    refs = []
    node = ast[uri]
    if node is boolean or null: return refs

    for each [handlerName, _, value] in node:
        if handlerName == "$ref" and value in siblingUris:
            refs.push(value)
        // Recurse into child schemas
        if value is string and value in ast and value not in siblingUris:
            refs.push(...findAllRefs(ast, value, siblingUris, visited))
        if value is array:
            for each item in value:
                // Handle both string URIs and [key, uri] tuples
                recurse into child URIs

    return refs
```

---

## 5. Edge Cases

### Case 1: Circular References (A → B → A)

```
In-degrees: A=1, B=1
Queue starts empty → no nodes dequeued
Both remain → appended in original order: [A, B]
processAST handles back-edges via renderedNodes Map
```

### Case 2: Self-Reference (A → A)

```
In-degrees: A=1 (references itself)
Queue starts empty for A
A remains → appended in original order
The self-reference $ref creates a back-edge to the same node
```

### Case 3: Diamond Dependencies

```
       A
      / \
     B   C
      \ /
       D

In-degrees: A=0, B=1, C=1, D=2
Queue: [A] → process A, reduce B(0), C(0)
Queue: [B, C] → process B, reduce D(1); process C, reduce D(0)
Queue: [D] → process D
Result: [A, B, C, D] — but we want [D, C, B, A]

Wait — the dependency direction is inverted:
A depends on B and C, B depends on D, C depends on D

Corrected graph[D] = [B, C], graph[B] = [A], graph[C] = [A]
In-degrees: D=0, B=1, C=1, A=2

Queue: [D] → process D, reduce B(0), C(0)
Queue: [B, C] → process B, reduce A(1); process C, reduce A(0)
Queue: [A] → process A
Result: [D, B, C, A] ✓
```

### Case 4: External References

```json
{ "$ref": "https://example.com/schemas/base" }
```

`findAllRefs` only collects refs whose URI matches `siblingUris`. External URIs are ignored — they don't affect the ordering of local `$defs`.

### Case 5: No Inter-Definition References

```
All in-degrees = 0
Queue = all entries (sorted alphabetically)
Result = alphabetical order (deterministic)
```

---

## 6. Complexity Analysis

| Metric | Value |
|--------|-------|
| Time | O(V + E) — V = number of definitions, E = number of inter-def references |
| Space | O(V + E) — adjacency list + in-degree map + visited set |
| `findAllRefs` per def | O(N) where N = AST nodes reachable from that definition |
| Total `findAllRefs` | O(V * N) worst case, but N is typically small for individual definitions |

For realistic schemas, V is typically < 50 and E < 100, so performance is not a concern.

---

## 7. Integration Plan

### Where to Add

Modify `src/utils/sortAST.ts`:

```typescript
import { topologicalSortDefs } from "./topologicalSortDefs";

export const sortAST = (ast: AST) => {
    const DEF_KEY = "https://json-schema.org/keyword/definitions";
    const DEFS_KEY = "https://json-schema.org/keyword/$defs";

    const sortedAst: AST = {} as AST;

    for (const key of Object.keys(ast)) {
        const value = ast[key];

        if (Array.isArray(value)) {
            // Existing: move definitions keyword to front
            sortedAst[key] = [...value].sort((a, b) => {
                const aIsDefs = a[0] === DEF_KEY;
                const bIsDefs = b[0] === DEF_KEY;
                if (aIsDefs && !bIsDefs) return -1;
                if (!aIsDefs && bIsDefs) return 1;
                return 0;
            });

            // NEW: Topologically sort $defs entries
            for (const keyword of sortedAst[key]) {
                if (keyword[0] === DEFS_KEY && Array.isArray(keyword[2])) {
                    keyword[2] = topologicalSortDefs(keyword[2], ast);
                }
            }
        } else {
            sortedAst[key] = value;
        }
    }
    return sortedAst;
};
```

### No Changes Needed To

- **`processAST.ts`** — Already handles any ordering; topological sort just improves layout
- **`GraphView.tsx`** — Already calls `sortAST(ast)` before `processAST`
- **`resolveCollisions.ts`** — Still runs after Dagre layout regardless of definition order

---

## 8. Testing Strategy

1. **Unit tests** for `topologicalSortDefs()` with test cases in `src/topological-sort.test.ts`
2. **Visual tests** using schemas in `docs/test-schemas/`:
   - `defs-linear-chain.json` — verify country → address → person order
   - `defs-diamond.json` — verify contactInfo → personalInfo/employmentInfo → fullRecord
   - `defs-circular.json` — verify circular refs render without errors
3. **Regression tests** — existing schemas should produce the same graph structure (just better layout)

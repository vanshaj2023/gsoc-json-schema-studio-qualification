# Task 1: `dependentSchemas` Keyword Handler — Detailed Explanation

## 1. Understanding the Keyword

The `dependentSchemas` keyword (JSON Schema draft 2020-12) declares that when a specific property is present in an object instance, the entire object must also validate against an additional subschema.

```json
{
  "dependentSchemas": {
    "credit_card": {
      "properties": { "billing_address": { "type": "string" } },
      "required": ["billing_address"]
    }
  }
}
```

**Semantics:** If `credit_card` is present → the object must also satisfy the subschema (i.e., have a `billing_address` of type string).

This differs from `dependentRequired` (which only requires other property *names* to exist, without validating against a subschema).

---

## 2. Investigating the AST Format

### The Critical Question

Before writing the handler, I needed to determine: **how does Hyperjump compile `dependentSchemas` into the AST?**

The handler pattern depends entirely on the data structure of `keywordValue` — and different keywords compile to different structures.

### Source Code Analysis

File: `node_modules/@hyperjump/json-schema/lib/keywords/dependentSchemas.js`

```javascript
import { pipe, asyncMap, asyncCollectArray } from "@hyperjump/pact";

const compile = (schema, ast) => pipe(
  Browser.entries(schema),
  asyncMap(async ([key, dependentSchema]) =>
    [key, await Validation.compile(dependentSchema, ast)]
  ),
  asyncCollectArray   // ← Array of tuples
);
```

### Comparison with Similar Keywords

| Keyword | Collector Function | Resulting AST Type | Iteration Method |
|---------|-------------------|-------------------|-----------------|
| `properties` | `asyncCollectObject` | `Record<string, string>` | `Object.entries()` |
| `patternProperties` | `asyncCollectArray` | `[RegExp, string][]` | `for...of` |
| `dependentSchemas` | `asyncCollectArray` | `[string, string][]` | `for...of` |

**Key Finding:** `dependentSchemas` uses `asyncCollectArray` (like `patternProperties`), producing an array of `[propertyName, schemaUri]` tuples — NOT an object (like `properties`).

This is why the original commented-out code `createBasicKeywordHandler("dependentSchemas")` was wrong — it would display the raw array as a leaf value instead of recursively creating child nodes.

---

## 3. Handler Implementation

```typescript
"https://json-schema.org/keyword/dependentSchemas": (
    ast, keywordValue, nodes, edges, parentId, nodeDepth, renderedNodes
) => {
    const propertyNames: string[] = [];

    for (const [key, schemaUri] of keywordValue as [string, string][]) {
        propertyNames.push(key);
        processAST({
            ast,
            schemaUri,
            nodes,
            edges,
            parentId,
            renderedNodes,
            childId: key,
            nodeTitle: `dependentSchemas["${key}"]`,
            nodeDepth
        });
    }

    return { key: "dependentSchemas", data: { value: propertyNames } };
},
```

---

## 4. Line-by-Line Logic

### `const propertyNames: string[] = [];`
Collects property names that have dependent schemas. These will be displayed as rows in the parent node, each with a source handle connecting to its child node.

### `for (const [key, schemaUri] of keywordValue as [string, string][])`
Destructures each tuple from the compiled AST:
- `key` = the property name (e.g., `"credit_card"`)
- `schemaUri` = the URI of the compiled subschema in the AST

Type assertion `[string, string][]` matches the `asyncCollectArray` output format.

### `propertyNames.push(key);`
Adds the property name to the display array. After the loop, this array is returned as `data.value`, which `generateSourceHandles()` uses to create one source handle per property name.

### `processAST({ ... childId: key, nodeTitle: \`dependentSchemas["${key}"]\` ... })`
Recursively creates a child node for the dependent subschema:

- **`childId: key`** — Uses the property name as the child identifier. This produces a unique source handle ID: `${parentId}-${key}`. This is the same approach as the `properties` handler.

- **`nodeTitle: dependentSchemas["${key}"]`** — The child node's label. Follows the `properties["key"]` naming convention used throughout the codebase.

- **`nodeDepth`** — Passed through for Dagre layout depth calculation.

### `return { key: "dependentSchemas", data: { value: propertyNames } };`
Returns metadata for the parent node:
- `key: "dependentSchemas"` — Displayed as the keyword label
- `data.value: propertyNames` — Array triggers `generateSourceHandles()` to create one handle per element
- `leafNode` is NOT set (defaults to `false`) — this keyword creates child nodes
- `defs` is NOT set — this is not a definitions container

---

## 5. Graph Visualization Result

For the basic test schema:

```
┌─────────────────────────┐
│ Payment Form            │
│ ─────────────────────── │
│ type: "object"          │
│ properties: [name, ...] ├──→ [properties["name"]]
│ dependentSchemas:       │
│   credit_card           ├──→ [dependentSchemas["credit_card"]]
└─────────────────────────┘          │
                                     ▼
                          ┌──────────────────────┐
                          │ dependentSchemas      │
                          │   ["credit_card"]     │
                          │ ──────────────────── │
                          │ properties:           │
                          │   billing_address    ├──→ [billing_address node]
                          │ required:             │
                          │   ["billing_address"] │
                          └──────────────────────┘
```

---

## 6. No Changes Needed Elsewhere

- **`inferSchemaType.ts`**: `dependentSchemas` is already in the `objectKeywords` Set (line 12), so nodes containing this keyword are correctly colored cyan (object type).
- **`CustomReactFlowNode.tsx`**: The rendering component handles arrays in `nodeData` generically — no keyword-specific rendering needed.
- **`generateSourceHandles()`**: Already handles array values by creating one handle per element.

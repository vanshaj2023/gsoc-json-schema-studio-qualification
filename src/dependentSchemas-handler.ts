/**
 * dependentSchemas Keyword Handler for JSON Schema Studio
 * =======================================================
 *
 * This handler visualizes the `dependentSchemas` JSON Schema keyword as
 * interactive graph nodes in JSON Schema Studio.
 *
 * ## What is `dependentSchemas`?
 *
 * From the JSON Schema specification (draft 2020-12):
 * If a property listed in `dependentSchemas` is present in the object instance,
 * then the object must ALSO validate against the corresponding subschema.
 *
 * Example:
 *   {
 *     "dependentSchemas": {
 *       "credit_card": {
 *         "properties": { "billing_address": { "type": "string" } },
 *         "required": ["billing_address"]
 *       }
 *     }
 *   }
 *
 * Meaning: if `credit_card` property is present, the object must also have
 * a `billing_address` property of type string.
 *
 * ## How Hyperjump Compiles This Keyword
 *
 * The Hyperjump JSON Schema library compiles `dependentSchemas` in:
 *   node_modules/@hyperjump/json-schema/lib/keywords/dependentSchemas.js
 *
 * Key code:
 *   const compile = (schema, ast) => pipe(
 *     Browser.entries(schema),
 *     asyncMap(async ([key, dependentSchema]) =>
 *       [key, await Validation.compile(dependentSchema, ast)]
 *     ),
 *     asyncCollectArray   // <-- THIS is the critical detail
 *   );
 *
 * The `asyncCollectArray` function means the compiled AST value is:
 *   [string, string][] — an array of [propertyName, schemaUri] tuples
 *
 * This is the SAME structure as `patternProperties` (also uses asyncCollectArray),
 * but DIFFERENT from `properties` (which uses asyncCollectObject, producing
 * a Record<string, string>).
 *
 * ## Handler Design Decisions
 *
 * 1. We iterate over tuples (not Object.entries) because the AST is an array
 * 2. We use the property name as `childId` for unique source handles (like `properties`)
 * 3. We use `dependentSchemas["key"]` as nodeTitle for consistency with `properties["key"]`
 * 4. We return property names as an array so `generateSourceHandles` creates
 *    one handle per dependent schema (one edge per property)
 * 5. No changes needed to `inferSchemaType.ts` — `dependentSchemas` is already
 *    listed in the `objectKeywords` Set (line 12), so nodes are correctly
 *    colored as object type (cyan)
 *
 * ## Why Not Use `patternProperties` Pattern Directly?
 *
 * The existing `patternProperties` handler uses `String(index)` as childId and
 * generic "patternProperties" as nodeTitle. For `dependentSchemas`, we use the
 * actual property name for both, because:
 * - Property names are meaningful identifiers (e.g., "credit_card"), not regex patterns
 * - Users can immediately see which property triggers which dependent schema
 * - This matches the UX of the `properties` handler
 */

// ============================================================================
// Handler Implementation (drop into processAST.ts keywordHandlerMap)
// ============================================================================

/*
 * Replace the commented-out line at processAST.ts:353:
 *   // "https://json-schema.org/keyword/dependentSchemas": createBasicKeywordHandler("dependentSchemas"),
 *
 * With:
 */

// "https://json-schema.org/keyword/dependentSchemas": (ast, keywordValue, nodes, edges, parentId, nodeDepth, renderedNodes) => {
//
//     // Step 1: Prepare array to collect property names for the node display.
//     // These will appear as rows in the parent node, each with a source handle
//     // connecting to the corresponding dependent schema child node.
//     const propertyNames: string[] = [];
//
//     // Step 2: Iterate over the compiled AST value.
//     // Hyperjump compiles dependentSchemas as [string, string][] (array of tuples).
//     // Each tuple is [propertyName, schemaUri]:
//     //   - propertyName: the property whose presence triggers the dependent schema
//     //   - schemaUri: the URI pointing to the compiled subschema in the AST
//     for (const [key, schemaUri] of keywordValue as [string, string][]) {
//         propertyNames.push(key);
//
//         // Step 3: Recursively process each dependent subschema.
//         // This creates a child node in the graph for each dependent schema,
//         // connected to the parent via an edge.
//         //
//         // - childId: key (property name) — creates unique source handle per property
//         // - nodeTitle: `dependentSchemas["key"]` — consistent with properties["key"] convention
//         // - nodeDepth: passed through for Dagre layout depth calculation
//         processAST({
//             ast,
//             schemaUri,
//             nodes,
//             edges,
//             parentId,
//             renderedNodes,
//             childId: key,
//             nodeTitle: `dependentSchemas["${key}"]`,
//             nodeDepth
//         });
//     }
//
//     // Step 4: Return metadata for the parent node.
//     // - key: "dependentSchemas" — displayed as the keyword label in the node
//     // - data.value: propertyNames array — generateSourceHandles() creates one
//     //   handle per array element, producing edges to each child node
//     // - leafNode is NOT set (defaults to false) — this keyword creates child nodes
//     // - defs is NOT set — this is not a definitions container
//     return { key: "dependentSchemas", data: { value: propertyNames } };
// },

// ============================================================================
// Comparison with Similar Handlers
// ============================================================================

/*
 * Handler Comparison Table:
 *
 * | Handler             | AST Format              | childId         | nodeTitle                    |
 * |---------------------|-------------------------|-----------------|------------------------------|
 * | properties          | Record<string, string>  | key (prop name) | properties["key"]            |
 * | patternProperties   | [RegExp, string][]      | String(index)   | "patternProperties"          |
 * | dependentSchemas    | [string, string][]      | key (prop name) | dependentSchemas["key"]      |
 * | allOf/anyOf/oneOf   | string[]                | String(index)   | allOf[index]                 |
 *
 * dependentSchemas is a hybrid: array-of-tuples structure (like patternProperties)
 * but with meaningful property-name keys (like properties).
 */

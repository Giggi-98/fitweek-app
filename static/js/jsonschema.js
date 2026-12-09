// Validatore del sottoinsieme di JSON Schema 2020-12 usato da `fitweek.program` (F4, D-068). Una parola chiave
// sconosciuta nello schema fa errore: lo schema consegnato alla chat non può dire più di quanto l'importatore
// controlla davvero.

const ANNOTATIONS = new Set(["$schema", "$id", "title", "description"]);
const KEYWORDS = new Set(["type", "const", "enum", "required", "properties", "additionalProperties", "items", "minItems", "maxItems", "minimum", "maximum", "minLength", "maxLength", "pattern", "oneOf"]);

const typeOf = (v) => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);
const isType = (v, t) => typeOf(v) === t || (t === "number" && typeof v === "number" && Number.isFinite(v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const at = (path, k) => (typeof k === "number" ? `${path}[${k}]` : path ? `${path}.${k}` : k);

/** @returns elenco di errori `{ path, message }`; vuoto = valido */
export function validate(schema, value, path = "") {
  for (const k of Object.keys(schema)) if (!KEYWORDS.has(k) && !ANNOTATIONS.has(k)) throw new Error(`Parola chiave dello schema non supportata: ${k}`);
  const errors = [];
  const fail = (message, p = path) => errors.push({ path: p, message });
  if (schema.type) {
    const types = [schema.type].flat();
    if (!types.some((t) => isType(value, t))) return [{ path, message: `atteso ${types.join(" o ")}` }];
  }
  if ("const" in schema && !same(value, schema.const)) fail(`deve essere ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.some((e) => same(e, value))) fail(`valori ammessi: ${schema.enum.join(", ")}`);
  if (typeof value === "number") {
    if (schema.minimum != null && value < schema.minimum) fail(`minimo ${schema.minimum}`);
    if (schema.maximum != null && value > schema.maximum) fail(`massimo ${schema.maximum}`);
  }
  if (typeof value === "string") {
    if (schema.minLength != null && value.length < schema.minLength) fail(schema.minLength === 1 ? "non può essere vuoto" : `almeno ${schema.minLength} caratteri`);
    if (schema.maxLength != null && value.length > schema.maxLength) fail(`al massimo ${schema.maxLength} caratteri`);
    if (schema.pattern && !new RegExp(schema.pattern, "u").test(value)) fail("formato non valido");
  }
  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems) fail(`almeno ${schema.minItems} elementi`);
    if (schema.maxItems != null && value.length > schema.maxItems) fail(`al massimo ${schema.maxItems} elementi`);
    if (schema.items) value.forEach((v, i) => errors.push(...validate(schema.items, v, at(path, i))));
  }
  if (typeOf(value) === "object") {
    for (const k of schema.required || []) if (!Object.hasOwn(value, k)) fail(`manca il campo ${k}`, at(path, k));
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties && Object.hasOwn(schema.properties, k)) errors.push(...validate(schema.properties[k], v, at(path, k)));
      else if (schema.additionalProperties === false) fail(`campo non previsto: ${k}`, at(path, k));
    }
  }
  if (schema.oneOf) {
    const results = schema.oneOf.map((s) => validate(s, value, path));
    const ok = results.filter((r) => !r.length).length;
    if (ok > 1) fail("corrisponde a più forme ammesse");
    else if (!ok) errors.push(...results.reduce((a, b) => (b.length < a.length ? b : a))); // gli errori della forma più vicina
  }
  return errors;
}

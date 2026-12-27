/**
 * Tiny test-only validator for the JSON Schema subset DSH enforces for tool
 * outputs. It mirrors the keyword and value rules needed by this plugin so
 * schema mistakes fail in plain Node tests without booting DSH.
 */

const ALLOWED_KEYS = new Set([
  'type', 'oneOf', 'properties', 'required', 'additionalProperties',
  'items', 'enum', 'const', 'description', 'title', 'default', 'examples',
])
const TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'])
const SIBLINGS_OF_ONE_OF = ['properties', 'required', 'additionalProperties', 'items', 'enum', 'const']

function isPlainRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function schemaViolations(schema, path = 'schema') {
  const violations = []
  const visit = (node, at) => {
    if (!isPlainRecord(node)) {
      violations.push(`${at} must be a schema object`)
      return
    }
    for (const key of Object.keys(node)) {
      if (!ALLOWED_KEYS.has(key)) violations.push(`${at}.${key} is not supported`)
    }
    if (Object.hasOwn(node, 'type') && Object.hasOwn(node, 'oneOf')) {
      violations.push(`${at} cannot declare both type and oneOf`)
    }
    if (Object.hasOwn(node, 'oneOf')) {
      if (!Array.isArray(node.oneOf) || node.oneOf.length < 2) {
        violations.push(`${at}.oneOf needs at least two branches`)
      } else {
        node.oneOf.forEach((branch, index) => visit(branch, `${at}.oneOf[${index}]`))
      }
      for (const key of SIBLINGS_OF_ONE_OF) {
        if (Object.hasOwn(node, key)) violations.push(`${at}.${key} is not supported beside oneOf`)
      }
    }
    if (Object.hasOwn(node, 'type')) {
      if (!TYPES.has(node.type)) violations.push(`${at}.type is invalid`)
      if (node.type === 'object') {
        if (!Object.hasOwn(node, 'additionalProperties') || typeof node.additionalProperties !== 'boolean') {
          violations.push(`${at}.additionalProperties must be boolean on object schemas`)
        }
        if (Object.hasOwn(node, 'properties')) {
          if (!isPlainRecord(node.properties)) {
            violations.push(`${at}.properties must be a map`)
          } else {
            for (const [key, child] of Object.entries(node.properties)) {
              visit(child, `${at}.properties.${key}`)
            }
          }
        }
        if (Object.hasOwn(node, 'required')) {
          if (!Array.isArray(node.required)) violations.push(`${at}.required must be an array`)
          else {
            for (const name of node.required) {
              if (!isPlainRecord(node.properties) || !Object.hasOwn(node.properties, name)) {
                violations.push(`${at}.required names unknown property ${name}`)
              }
            }
          }
        }
      } else {
        for (const key of ['properties', 'required', 'additionalProperties']) {
          if (Object.hasOwn(node, key)) violations.push(`${at}.${key} requires object type`)
        }
      }
      if (node.type === 'array') {
        if (Object.hasOwn(node, 'items')) visit(node.items, `${at}.items`)
      } else if (Object.hasOwn(node, 'items')) {
        violations.push(`${at}.items requires array type`)
      }
      if (Object.hasOwn(node, 'enum') && !Array.isArray(node.enum)) {
        violations.push(`${at}.enum must be an array`)
      }
    } else if (!Object.hasOwn(node, 'oneOf')) {
      for (const key of SIBLINGS_OF_ONE_OF) {
        if (Object.hasOwn(node, key)) violations.push(`${at}.${key} requires type or oneOf`)
      }
    }
  }
  visit(schema, path)
  return violations
}

function typeMatches(type, value) {
  switch (type) {
    case 'string': return typeof value === 'string'
    case 'number': return typeof value === 'number' && Number.isFinite(value)
    case 'integer': return Number.isInteger(value)
    case 'boolean': return typeof value === 'boolean'
    case 'null': return value === null
    case 'array': return Array.isArray(value)
    case 'object': return isPlainRecord(value)
    default: return false
  }
}

export function valueViolations(schema, value, path = '$') {
  if (!isPlainRecord(schema)) return [`${path}: invalid schema`]
  if (Object.hasOwn(schema, 'oneOf')) {
    const matches = schema.oneOf.filter(branch => valueViolations(branch, value, path).length === 0)
    return matches.length === 1 ? [] : [`${path}: expected exactly one oneOf branch to match, got ${matches.length}`]
  }
  const violations = []
  if (Object.hasOwn(schema, 'const') && value !== schema.const) {
    violations.push(`${path}: expected const ${JSON.stringify(schema.const)}`)
  }
  if (Object.hasOwn(schema, 'enum') && !schema.enum.some(candidate => Object.is(candidate, value))) {
    violations.push(`${path}: value is not in enum`)
  }
  if (!Object.hasOwn(schema, 'type')) return violations
  if (!typeMatches(schema.type, value)) {
    violations.push(`${path}: expected ${schema.type}, got ${value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value}`)
    return violations
  }
  if (schema.type === 'object') {
    for (const name of schema.required ?? []) {
      if (!Object.hasOwn(value, name)) violations.push(`${path}.${name}: required property missing`)
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!Object.hasOwn(schema.properties ?? {}, key)) violations.push(`${path}.${key}: additional property not allowed`)
      }
    }
    for (const [key, child] of Object.entries(schema.properties ?? {})) {
      if (Object.hasOwn(value, key)) violations.push(...valueViolations(child, value[key], `${path}.${key}`))
    }
  }
  if (schema.type === 'array' && Object.hasOwn(schema, 'items')) {
    value.forEach((entry, index) => {
      violations.push(...valueViolations(schema.items, entry, `${path}[${index}]`))
    })
  }
  return violations
}

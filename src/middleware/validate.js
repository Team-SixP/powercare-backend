// validate({ body, query, params }): parses each part with its Zod schema.
// Parsed values go on req.validated; a ZodError becomes a 400 VALIDATION_ERROR in the error handler.

/** @param {{ body?: import('zod').ZodType, query?: import('zod').ZodType, params?: import('zod').ZodType }} schemas */
export function validate(schemas) {
  return (req, _res, next) => {
    req.validated = {};
    for (const part of ['params', 'query', 'body']) {
      if (schemas[part]) req.validated[part] = schemas[part].parse(req[part] ?? {});
    }
    next();
  };
}
